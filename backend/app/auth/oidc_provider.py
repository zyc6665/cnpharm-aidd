# backend/app/auth/oidc_provider.py
"""统一门户 OIDC SSO 适配层（附件1 §2.1 / D-03）。

授权码流程：

1. ``create_oidc_state`` 生成一次性 state（防 CSRF）与 nonce，写入缓存并设 TTL；
2. ``build_oidc_authorize_url`` 拼接门户授权地址，浏览器跳转到统一门户；
3. 回调时 ``consume_oidc_state`` 校验并删除 state（一次性，防重放）；
4. ``exchange_oidc_code_and_fetch_profile`` 服务端用 code 换 token、拉取 userinfo；
5. ``sync_oidc_user`` 按 username 映射/创建平台用户（``auth_source=oidc``），
   role claim 命中管理员角色集合时映射为平台 admin，department 作为组织信息。

默认关闭（``AUTH_OIDC_ENABLED=False``）。client_secret 只在服务端换令牌时使用，
不出现在任何接口响应与日志中；所有错误原因均为脱敏文案。
"""

from __future__ import annotations

import logging
import re
import secrets
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urlencode

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.cache import get_cache
from app.common.time import utcnow
from app.config import settings
from app.models.users import User, UserRole, UserStatus

logger = logging.getLogger(__name__)

#: ``User.auth_source`` 取值（列为 String(16)，无需迁移）。
AUTH_SOURCE_OIDC = "oidc"

_STATE_KEY_PREFIX = "auth:oidc:state:"
_MAX_STATE_LENGTH = 256
_MAX_CODE_LENGTH = 4096
_USERNAME_INVALID_CHARS = re.compile(r"[^A-Za-z0-9._-]")
_REQUIRED_SETTINGS = (
    "AUTH_OIDC_AUTHORIZE_URL",
    "AUTH_OIDC_TOKEN_URL",
    "AUTH_OIDC_USERINFO_URL",
    "AUTH_OIDC_CLIENT_ID",
    "AUTH_OIDC_CLIENT_SECRET",
    "AUTH_OIDC_REDIRECT_URI",
)


class OidcError(Exception):
    """OIDC 流程失败；``reason`` 为可写入审计的脱敏原因，不含令牌/密钥。"""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class OidcUserProfile:
    """从门户 userinfo 归一化得到的用户画像。"""

    subject: str
    username: str
    email: Optional[str] = None
    display_name: Optional[str] = None
    roles: tuple[str, ...] = ()
    organization: Optional[str] = None
    is_admin: bool = False


# ---------------------------------------------------------------------------
# 配置
# ---------------------------------------------------------------------------

def oidc_enabled() -> bool:
    return bool(settings.AUTH_OIDC_ENABLED)


def missing_oidc_settings() -> list[str]:
    """返回缺失的必填配置名（只返回名字，不返回值）。"""
    return [
        name
        for name in _REQUIRED_SETTINGS
        if not str(getattr(settings, name, "") or "").strip()
    ]


def oidc_public_config() -> dict[str, Any]:
    """前端可见的 OIDC 配置：只含公开字段，绝不包含 client_secret。"""
    if not oidc_enabled():
        return {"enabled": False}
    return {
        "enabled": True,
        "configured": not missing_oidc_settings(),
        "client_id": settings.AUTH_OIDC_CLIENT_ID,
        "redirect_uri": settings.AUTH_OIDC_REDIRECT_URI,
        "scopes": settings.AUTH_OIDC_SCOPES,
    }


def _admin_roles() -> set[str]:
    return {
        role.strip().lower()
        for role in (settings.AUTH_OIDC_ADMIN_ROLES or "").split(",")
        if role.strip()
    }


# ---------------------------------------------------------------------------
# state / 授权地址
# ---------------------------------------------------------------------------

async def create_oidc_state() -> tuple[str, str]:
    """生成一次性 state 与 nonce，并以 TTL 写入缓存。"""
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(16)
    ttl = max(60, int(settings.AUTH_OIDC_STATE_TTL_SECONDS))
    stored = await get_cache().set(_STATE_KEY_PREFIX + state, nonce, nx=True, ex=ttl)
    if not stored:
        raise OidcError("state 写入缓存失败")
    return state, nonce


async def consume_oidc_state(state: Optional[str]) -> Optional[str]:
    """校验并删除 state；合法返回对应 nonce，否则返回 None（含重放）。"""
    if not state or len(state) > _MAX_STATE_LENGTH:
        return None
    cache = get_cache()
    key = _STATE_KEY_PREFIX + state
    nonce = await cache.get(key)
    if nonce is None:
        return None
    # delete 返回 False 说明已被并发请求消费，按重放处理。
    if not await cache.delete(key):
        return None
    return str(nonce)


def build_oidc_authorize_url(state: str, nonce: Optional[str] = None) -> str:
    """拼接统一门户授权地址（授权码模式）。"""
    params = {
        "response_type": "code",
        "client_id": settings.AUTH_OIDC_CLIENT_ID,
        "redirect_uri": settings.AUTH_OIDC_REDIRECT_URI,
        "scope": settings.AUTH_OIDC_SCOPES,
        "state": state,
    }
    if nonce:
        params["nonce"] = nonce
    base = settings.AUTH_OIDC_AUTHORIZE_URL
    separator = "&" if "?" in base else "?"
    return f"{base}{separator}{urlencode(params)}"


# ---------------------------------------------------------------------------
# claim 解析
# ---------------------------------------------------------------------------

def _claim(claims: dict[str, Any], path: str) -> Any:
    """按点号路径取 claim，例如 ``realm_access.roles``。"""
    current: Any = claims
    for part in (path or "").split("."):
        if not part:
            continue
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [item for item in re.split(r"[,\s]+", value) if item]
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    return [str(value)]


def _first_text(value: Any) -> Optional[str]:
    if isinstance(value, (list, tuple)):
        value = value[0] if value else None
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _normalize_username(raw: Any) -> str:
    text = str(raw).strip() if raw is not None else ""
    return _USERNAME_INVALID_CHARS.sub("_", text)[:64]


def profile_from_claims(claims: dict[str, Any]) -> OidcUserProfile:
    """把 userinfo claims 归一化为 :class:`OidcUserProfile`。"""
    subject = str(claims.get("sub") or "").strip()
    if not subject:
        raise OidcError("userinfo 缺少 sub")

    email = _first_text(claims.get("email"))
    candidates = (
        claims.get("preferred_username"),
        email.split("@", 1)[0] if email else None,
        subject,
    )
    username = ""
    for candidate in candidates:
        username = _normalize_username(candidate)
        if username.strip("_"):
            break
    if not username.strip("_"):
        raise OidcError("无法从 userinfo 推导用户名")

    display_name = _first_text(claims.get("name") or claims.get("nickname"))
    roles = tuple(_as_list(_claim(claims, settings.AUTH_OIDC_ROLE_CLAIM)))
    organization = _first_text(_claim(claims, settings.AUTH_OIDC_ORG_CLAIM))
    admin_roles = _admin_roles()
    return OidcUserProfile(
        subject=subject,
        username=username,
        email=email[:255] if email else None,
        display_name=display_name[:100] if display_name else None,
        roles=roles,
        organization=organization[:255] if organization else None,
        is_admin=any(role.lower() in admin_roles for role in roles),
    )


# ---------------------------------------------------------------------------
# 换令牌 / userinfo
# ---------------------------------------------------------------------------

def _build_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=settings.AUTH_OIDC_TIMEOUT_SECONDS)


def get_oidc_http_client() -> Optional[httpx.AsyncClient]:
    """FastAPI 依赖：默认 None（按请求新建客户端），测试可覆盖为 MockTransport 客户端。"""
    return None


def _json_object(response: httpx.Response, what: str) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        raise OidcError(f"{what}响应不是 JSON") from None
    if not isinstance(body, dict):
        raise OidcError(f"{what}响应格式错误")
    return body


async def exchange_oidc_code_and_fetch_profile(
    code: Optional[str], *, client: Optional[httpx.AsyncClient] = None
) -> OidcUserProfile:
    """用授权码换 access_token 并拉取 userinfo；任何失败抛 :class:`OidcError`。"""
    if not code or len(code) > _MAX_CODE_LENGTH:
        raise OidcError("缺少或非法的授权码")

    owns_client = client is None
    http = client or _build_http_client()
    try:
        try:
            token_resp = await http.post(
                settings.AUTH_OIDC_TOKEN_URL,
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": settings.AUTH_OIDC_REDIRECT_URI,
                    "client_id": settings.AUTH_OIDC_CLIENT_ID,
                    "client_secret": settings.AUTH_OIDC_CLIENT_SECRET,
                },
                headers={"Accept": "application/json"},
                timeout=settings.AUTH_OIDC_TIMEOUT_SECONDS,
            )
        except httpx.HTTPError as exc:
            raise OidcError(f"令牌端点不可达: {type(exc).__name__}") from None
        if token_resp.status_code != 200:
            raise OidcError(f"令牌端点返回 HTTP {token_resp.status_code}")
        access_token = _json_object(token_resp, "令牌端点").get("access_token")
        if not access_token or not isinstance(access_token, str):
            raise OidcError("令牌端点未返回 access_token")

        try:
            userinfo_resp = await http.get(
                settings.AUTH_OIDC_USERINFO_URL,
                headers={
                    "Accept": "application/json",
                    "Authorization": f"Bearer {access_token}",
                },
                timeout=settings.AUTH_OIDC_TIMEOUT_SECONDS,
            )
        except httpx.HTTPError as exc:
            raise OidcError(f"userinfo 端点不可达: {type(exc).__name__}") from None
        if userinfo_resp.status_code != 200:
            raise OidcError(f"userinfo 端点返回 HTTP {userinfo_resp.status_code}")
        return profile_from_claims(_json_object(userinfo_resp, "userinfo 端点"))
    finally:
        if owns_client:
            await http.aclose()


# ---------------------------------------------------------------------------
# 用户同步
# ---------------------------------------------------------------------------

async def _load_user_with_statistics(db: AsyncSession, user_id: Any) -> User:
    result = await db.execute(
        select(User)
        .options(joinedload(User.statistics))
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
    )
    return result.scalar_one()


async def sync_oidc_user(db: AsyncSession, profile: OidcUserProfile) -> User:
    """按 username（大小写不敏感）映射或创建 OIDC 用户，并同步角色/资料。

    安全约束：同名账号若认证源不是 oidc（本地/LDAP），拒绝登录，避免门户身份
    接管既有本地账号；被禁用的 OIDC 账号同样拒绝。
    """
    result = await db.execute(
        select(User).where(func.lower(User.username) == profile.username.lower())
    )
    user = result.scalar_one_or_none()
    role = UserRole.ADMIN.value if profile.is_admin else UserRole.USER.value
    now = utcnow()

    if user is None:
        user = User(
            username=profile.username,
            email=profile.email,
            display_name=profile.display_name,
            auth_source=AUTH_SOURCE_OIDC,
            role=role,
            status=UserStatus.ACTIVE.value,
            last_login_at=now,
        )
        db.add(user)
    else:
        if user.auth_source != AUTH_SOURCE_OIDC:
            raise OidcError("同名账号已存在且认证源不是 OIDC")
        if user.status != UserStatus.ACTIVE.value:
            raise OidcError("账户已被禁用")
        user.role = role
        if profile.email:
            user.email = profile.email
        if profile.display_name:
            user.display_name = profile.display_name
        user.last_login_at = now

    await db.commit()
    return await _load_user_with_statistics(db, user.id)
