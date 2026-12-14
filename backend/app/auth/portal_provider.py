# backend/app/auth/portal_provider.py
"""甲方统一认证门户适配层（UAA OAuth2 变体）。

协议来自甲方大项目中其它平台的既有实现（``OauthServiceImpl``），与标准 OIDC
不同，门户使用自有信封且不返回 ``id_token``：

1. 浏览器携带 ``appId`` / ``redirectUri`` / ``state`` 跳到门户登录页；
2. 门户回跳前端，前端把 ``code`` + ``state`` 以 JSON 提交给
   ``POST /api/v1/auth/portal/callback``；
3. 后端表单 POST ``{appId, clientSecret, code, grantType=authorization_code}``
   换取 ``data.accessToken``；
4. 可选的令牌校验接口：表单 POST ``{accessToken}``；
5. 表单 POST ``{appId, accessToken}`` 拉取 ``userInfo``，读取
   ``fullname`` / ``orgs[0].deptCode`` 与配置的外部身份字段
   （``AUTH_PORTAL_SUBJECT_FIELD``，默认 ``userName``）；
6. 按 ``portal:{sha256(issuer)[:16]}:{subject}`` 映射平台账号
   （``auth_source=portal``），签发与本地登录一致的会话 Cookie。

身份字段的红线：``userName`` 是门户可改、可回收的登录名。若门户把离职人员的
账号回收给新人，新人会用同一 ``userName`` 命中旧人的 ``ldap_dn``，直接继承
旧人的项目与资产。生产必须优先配置不可变字段（``userCode`` / ``userId`` /
``accountId`` 等），并由门户方书面确认该字段永不复用；只有确无不可变字段时才
保留默认 ``userName``，且需接受上述账号接管风险。

安全约定：
* ``appSecret`` 只在服务端换令牌时使用，不出现在任何接口响应与日志中；
* 失败日志只记 ``scheme://host/path`` 与异常类型/状态码，绝不记 code / token；
* state 一次性写入缓存，并通过 HttpOnly Cookie 与发起登录的浏览器绑定；
* 默认关闭（``AUTH_PORTAL_ENABLED=False``），关闭时端点返回 404。
"""

from __future__ import annotations

import hashlib
import logging
import re
import secrets
from typing import Any, Optional
from urllib.parse import quote, urlencode, urlsplit

import httpx

from app.cache import get_cache
from app.common.redact import quiet_http_client_loggers, redact_url
from app.config import settings
from app.auth.oidc_provider import OidcError, OidcUserProfile

logger = logging.getLogger(__name__)
quiet_http_client_loggers()

#: ``User.auth_source`` 取值（列为 String(16)，无需加列；迁移负责扩 CHECK）。
AUTH_SOURCE_PORTAL = "portal"

_STATE_KEY_PREFIX = "auth:portal:state:"
_MAX_STATE_LENGTH = 256
_MAX_CODE_LENGTH = 4096
_PORTAL_SUBJECT_PREFIX = "portal:"
_MAX_SUBJECT_LENGTH = 480
_USERNAME_INVALID_CHARS = re.compile(r"[^A-Za-z0-9._-]")

_REQUIRED_SETTINGS = (
    "AUTH_PORTAL_AUTHORIZE_URL",
    "AUTH_PORTAL_TOKEN_URL",
    "AUTH_PORTAL_USERINFO_URL",
    "AUTH_PORTAL_APP_ID",
    "AUTH_PORTAL_APP_SECRET",
    "AUTH_PORTAL_REDIRECT_URI",
)


# ---------------------------------------------------------------------------
# 配置
# ---------------------------------------------------------------------------

def portal_enabled() -> bool:
    return bool(settings.AUTH_PORTAL_ENABLED)


def missing_portal_settings() -> list[str]:
    """返回缺失的必填配置名（只返回名字，不返回值）。"""
    return [
        name
        for name in _REQUIRED_SETTINGS
        if not str(getattr(settings, name, "") or "").strip()
    ]


def portal_public_config() -> dict[str, Any]:
    """前端可见的门户配置：只含公开字段，绝不包含 app_secret。"""
    if not portal_enabled():
        return {"enabled": False}
    return {
        "enabled": True,
        "configured": not missing_portal_settings(),
    }


def _admin_roles() -> set[str]:
    return {
        role.strip().lower()
        for role in (settings.AUTH_PORTAL_ADMIN_ROLES or "").split(",")
        if role.strip()
    }


def _admin_users() -> set[str]:
    return {
        user.strip().lower()
        for user in (settings.AUTH_PORTAL_ADMIN_USERS or "").split(",")
        if user.strip()
    }


def _success_codes() -> set[str]:
    return {
        code.strip()
        for code in str(settings.AUTH_PORTAL_SUCCESS_CODE or "9001").split(",")
        if code.strip()
    }


def portal_state_ttl_seconds() -> int:
    return max(60, int(settings.AUTH_PORTAL_STATE_TTL_SECONDS))


# ---------------------------------------------------------------------------
# state / 授权地址
# ---------------------------------------------------------------------------

async def create_portal_state() -> str:
    """生成一次性 state 并以 TTL 写入缓存。"""
    state = secrets.token_urlsafe(32)
    ttl = portal_state_ttl_seconds()
    stored = await get_cache().set(_STATE_KEY_PREFIX + state, "1", nx=True, ex=ttl)
    if not stored:
        raise OidcError("state 写入缓存失败")
    return state


async def consume_portal_state(state: Optional[str]) -> bool:
    """校验并删除 state；合法返回 True，否则 False（含重放）。"""
    if not state or len(state) > _MAX_STATE_LENGTH:
        return False
    cache = get_cache()
    key = _STATE_KEY_PREFIX + state
    if await cache.get(key) is None:
        return False
    return bool(await cache.delete(key))


def portal_state_matches(cookie_state: Optional[str], body_state: Optional[str]) -> bool:
    """常量时间比对浏览器绑定 Cookie 与回调 body 中的 state。"""
    if not cookie_state or not body_state:
        return False
    if len(cookie_state) > _MAX_STATE_LENGTH or len(body_state) > _MAX_STATE_LENGTH:
        return False
    return secrets.compare_digest(
        cookie_state.encode("utf-8"), body_state.encode("utf-8")
    )


def build_portal_authorize_url(state: str) -> str:
    """拼接门户登录地址。

    ``AUTH_PORTAL_AUTHORIZE_URL`` 两种写法都支持：

    * 模板：``https://portal/...?...&appId={appId}&redirectUri={redirectUri}&state={state}``
      （也接受 ``{app_id}`` / ``{redirect_uri}``）；
    * 基地址：后端自动追加 ``appId`` / ``redirectUri`` / ``state``。

    门户真实参数名以接口规范为准；若为其它拼写，直接写成模板即可，无需改代码。
    """
    app_id = str(settings.AUTH_PORTAL_APP_ID or "")
    redirect_uri = str(settings.AUTH_PORTAL_REDIRECT_URI or "")
    base = str(settings.AUTH_PORTAL_AUTHORIZE_URL or "").strip()
    if "{" in base:
        try:
            return base.format(
                app_id=quote(app_id, safe=""),
                appId=quote(app_id, safe=""),
                redirect_uri=quote(redirect_uri, safe=""),
                redirectUri=quote(redirect_uri, safe=""),
                state=quote(state, safe=""),
            )
        except (KeyError, IndexError, ValueError):
            raise OidcError("门户授权地址模板非法") from None
    params = {
        "appId": app_id,
        "redirectUri": redirect_uri,
        "state": state,
    }
    separator = "&" if "?" in base else "?"
    return f"{base}{separator}{urlencode(params)}"


# ---------------------------------------------------------------------------
# 身份 / userinfo
# ---------------------------------------------------------------------------

def _issuer() -> str:
    configured = str(settings.AUTH_PORTAL_ISSUER or "").strip()
    if configured:
        return configured
    authorize_url = str(settings.AUTH_PORTAL_AUTHORIZE_URL or "").strip()
    parts = urlsplit(authorize_url)
    if parts.scheme and parts.netloc:
        return f"{parts.scheme}://{parts.netloc}"
    return "portal"


def portal_subject_key(subject: str) -> str:
    """门户身份在 ``User.ldap_dn`` 中的持久化形式：``portal:{sha256(issuer)[:16]}:{subject}``。"""
    namespace = hashlib.sha256(_issuer().encode("utf-8")).hexdigest()[:16]
    return f"{_PORTAL_SUBJECT_PREFIX}{namespace}:{subject}"


def _normalize_username(raw: Any) -> str:
    text = str(raw).strip() if raw is not None else ""
    return _USERNAME_INVALID_CHARS.sub("_", text)[:64]


def _first_text(value: Any) -> Optional[str]:
    if isinstance(value, (list, tuple)):
        value = value[0] if value else None
    if isinstance(value, dict):
        for key in ("deptCode", "deptName", "orgName", "name", "code"):
            if value.get(key):
                return str(value[key]).strip() or None
        return None
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [item for item in re.split(r"[,\s]+", value) if item]
    if isinstance(value, (list, tuple, set)):
        items: list[str] = []
        for item in value:
            if isinstance(item, dict):
                text = (
                    item.get("roleCode")
                    or item.get("code")
                    or item.get("name")
                    or item.get("authority")
                )
                if text:
                    items.append(str(text).strip())
            elif str(item).strip():
                items.append(str(item).strip())
        return items
    return [str(value)]


def _portal_org(value: Any) -> Optional[str]:
    """门户 ``orgs`` 通常是对象数组，取第一项的 ``deptCode``。"""
    if isinstance(value, (list, tuple)):
        if not value:
            return None
        return _first_text(value[0])
    return _first_text(value)


def profile_from_portal_userinfo(userinfo: dict[str, Any]) -> OidcUserProfile:
    """把门户 userInfo 归一化为 :class:`OidcUserProfile`。"""
    subject_field = str(settings.AUTH_PORTAL_SUBJECT_FIELD or "userName").strip()
    subject = str(userinfo.get(subject_field) or "").strip()
    if not subject:
        # 配置了专用字段就必须由门户返回，绝不静默回退到可变的 userName。
        raise OidcError(f"userInfo 缺少 {subject_field}")
    if len(subject) > _MAX_SUBJECT_LENGTH:
        raise OidcError(f"userInfo {subject_field} 过长")

    username = _normalize_username(subject)
    if not username.strip("_"):
        raise OidcError("无法从 userInfo 推导用户名")

    display_name = _first_text(
        userinfo.get("fullname") or userinfo.get("fullName") or userinfo.get("name")
    )
    email = _first_text(userinfo.get("email") or userinfo.get("mail"))
    organization = _portal_org(userinfo.get("orgs")) or _first_text(
        userinfo.get("deptCode")
        or userinfo.get("department")
        or userinfo.get("orgName")
    )
    role_claim = str(settings.AUTH_PORTAL_ROLE_CLAIM or "").strip()
    roles = tuple(_as_list(userinfo.get(role_claim))) if role_claim else ()
    # 只有默认 claim 才回退到常见别名；运维显式指定了专用 claim 时，
    # 该 claim 缺失就视为「无角色」，避免上游无关角色被误判为平台管理员。
    if not roles and role_claim in ("", "roles"):
        roles = tuple(
            _as_list(
                userinfo.get("roleCodes")
                or userinfo.get("roles")
                or userinfo.get("authorities")
            )
        )
    admin_roles = _admin_roles()
    return OidcUserProfile(
        subject=subject,
        username=username,
        email=email[:255] if email else None,
        display_name=display_name[:100] if display_name else None,
        roles=roles,
        organization=organization[:255] if organization else None,
        is_admin=(
            # 白名单按门户原始身份比对：归一化后的展示名可能被截断/替换而撞车。
            subject.strip().lower() in _admin_users()
            or any(role.lower() in admin_roles for role in roles)
        ),
    )


# ---------------------------------------------------------------------------
# 令牌 / userinfo 请求
# ---------------------------------------------------------------------------

def _build_http_client() -> httpx.AsyncClient:
    quiet_http_client_loggers()
    return httpx.AsyncClient(timeout=settings.AUTH_PORTAL_TIMEOUT_SECONDS)


def get_portal_http_client() -> Optional[httpx.AsyncClient]:
    """FastAPI 依赖：默认 None（按请求新建客户端），测试可覆盖为 MockTransport 客户端。"""
    return None


def _log_endpoint_failure(what: str, url: Any, detail: str) -> None:
    logger.warning(
        "统一认证门户%s失败: endpoint=%s detail=%s",
        what,
        redact_url(url),
        detail,
    )


def _json_object(response: httpx.Response, what: str) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        raise OidcError(f"{what}响应不是 JSON") from None
    if not isinstance(body, dict):
        raise OidcError(f"{what}响应格式错误")
    return body


async def _post_form(
    http: httpx.AsyncClient,
    url: str,
    data: dict[str, Any],
    what: str,
) -> dict[str, Any]:
    try:
        response = await http.post(
            url,
            data=data,
            headers={"Accept": "application/json"},
            timeout=settings.AUTH_PORTAL_TIMEOUT_SECONDS,
        )
    except httpx.HTTPError as exc:
        _log_endpoint_failure(what, url, type(exc).__name__)
        raise OidcError(f"{what}端点不可达: {type(exc).__name__}") from None
    if response.status_code != 200:
        _log_endpoint_failure(what, url, f"HTTP {response.status_code}")
        raise OidcError(f"{what}端点返回 HTTP {response.status_code}")
    return _json_object(response, what)


def _ensure_success(body: dict[str, Any], what: str) -> None:
    code = body.get("code")
    if str(code) in _success_codes():
        return
    # 上游 code 可能是对象/超长文本；审计日志会持久化 reason，只允许短业务码。
    text = str(code) if isinstance(code, (str, int)) else ""
    safe_code = text if re.fullmatch(r"[A-Za-z0-9_.-]{1,32}", text) else "<invalid>"
    raise OidcError(f"{what}返回失败码: {safe_code}")


def _extract_access_token(body: dict[str, Any]) -> str:
    data = body.get("data") if isinstance(body.get("data"), dict) else {}
    token = (
        data.get("accessToken")
        or data.get("access_token")
        or body.get("accessToken")
        or body.get("access_token")
    )
    if not token or not isinstance(token, str):
        raise OidcError("令牌端点未返回 accessToken")
    return token


def _extract_userinfo(body: dict[str, Any]) -> dict[str, Any]:
    """兼容 ``{userInfo:{...}}``、``{data:{...}}``、``{data:{userInfo:{...}}}`` 三种信封。"""
    candidates: list[Any] = [body.get("userInfo")]
    data = body.get("data")
    if isinstance(data, dict):
        candidates.append(data.get("userInfo"))
        candidates.append(data)
    candidates.append(body)
    for candidate in candidates:
        if isinstance(candidate, dict) and (
            candidate.get("userName")
            or candidate.get("username")
            or candidate.get("loginName")
            or candidate.get("account")
        ):
            return candidate
    for candidate in candidates:
        if isinstance(candidate, dict):
            return candidate
    raise OidcError("userinfo 响应格式错误")


async def exchange_portal_code_and_fetch_profile(
    code: Optional[str],
    *,
    client: Optional[httpx.AsyncClient] = None,
) -> OidcUserProfile:
    """用授权码换 accessToken 并拉取 userInfo；任何失败抛 :class:`OidcError`。"""
    if not code or len(code) > _MAX_CODE_LENGTH:
        raise OidcError("缺少或非法的授权码")

    owns_client = client is None
    http = client or _build_http_client()
    token_url = str(settings.AUTH_PORTAL_TOKEN_URL or "")
    userinfo_url = str(settings.AUTH_PORTAL_USERINFO_URL or "")
    app_id = str(settings.AUTH_PORTAL_APP_ID or "")
    try:
        token_body = await _post_form(
            http,
            token_url,
            {
                # 参数名与甲方参考实现保持一致（camelCase 表单）。
                "appId": app_id,
                "clientSecret": settings.AUTH_PORTAL_APP_SECRET,
                "code": code,
                "grantType": "authorization_code",
            },
            "令牌",
        )
        _ensure_success(token_body, "令牌端点")
        access_token = _extract_access_token(token_body)

        check_url = str(settings.AUTH_PORTAL_CHECK_TOKEN_URL or "").strip()
        if check_url:
            check_body = await _post_form(
                http, check_url, {"accessToken": access_token}, "令牌校验"
            )
            _ensure_success(check_body, "令牌校验端点")

        userinfo_body = await _post_form(
            http,
            userinfo_url,
            {"appId": app_id, "accessToken": access_token},
            "userinfo",
        )
        _ensure_success(userinfo_body, "userinfo 端点")
        return profile_from_portal_userinfo(_extract_userinfo(userinfo_body))
    finally:
        if owns_client:
            await http.aclose()
