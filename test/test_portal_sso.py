"""统一认证门户（甲方 UAA OAuth2 变体）适配层测试。

门户全部用 httpx.MockTransport 模拟，地址只用内网占位域名，不触网。
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import app.models as _models  # noqa: F401,E402  注册全部表
from app.auth import portal_provider  # noqa: E402
from app.auth.cookies import (  # noqa: E402
    PORTAL_STATE_COOKIE_NAME,
    PORTAL_STATE_COOKIE_PATH,
)
from app.auth.jwt_handler import jwt_handler  # noqa: E402
from app.auth.password import hash_password  # noqa: E402
from app.config import settings  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402

PORTAL = "http://portal.internal.local"
APP_ID = "meheco-ai"
APP_SECRET = "portal-app-secret-value"
AUTHORIZE = "/api/v1/auth/portal/authorize"
CALLBACK = "/api/v1/auth/portal/callback"

PORTAL_SETTINGS = {
    "AUTH_PORTAL_ENABLED": True,
    "AUTH_PORTAL_AUTHORIZE_URL": f"{PORTAL}/uaa/login",
    "AUTH_PORTAL_TOKEN_URL": f"{PORTAL}/uaa/token",
    "AUTH_PORTAL_CHECK_TOKEN_URL": f"{PORTAL}/uaa/check",
    "AUTH_PORTAL_USERINFO_URL": f"{PORTAL}/uaa/userinfo",
    "AUTH_PORTAL_APP_ID": APP_ID,
    "AUTH_PORTAL_APP_SECRET": APP_SECRET,
    "AUTH_PORTAL_REDIRECT_URI": "http://127.0.0.1:5173/auth/portal/callback",
    "AUTH_PORTAL_SUCCESS_CODE": "9001",
    "AUTH_PORTAL_ISSUER": PORTAL,
    "AUTH_PORTAL_ROLE_CLAIM": "roles",
    "AUTH_PORTAL_ADMIN_ROLES": "admin,aidd_admin",
    "AUTH_PORTAL_ADMIN_USERS": "",
    "AUTH_PASSWORD_LOGIN_ENABLED": True,
    "COOKIE_SECURE": False,
    "COOKIE_SAMESITE": "lax",
}


class RecordingLogger:
    def __init__(self) -> None:
        self.messages: list[str] = []

    def _record(self, msg, *args, **kwargs):
        self.messages.append(msg % args if args else str(msg))

    warning = _record
    info = _record
    debug = _record
    error = _record
    exception = _record


class FakePortal:
    """内存版统一认证门户：令牌 + 校验 + userinfo。"""

    def __init__(self) -> None:
        self.userinfo: dict[str, Any] = {
            "userName": "zhangsan",
            "fullname": "张三",
            "orgs": [{"deptCode": "D001", "deptName": "药物研发中心"}],
            "roles": ["admin"],
        }
        self.token_status = 200
        self.token_body: dict[str, Any] | None = None
        self.check_status = 200
        self.userinfo_status = 200
        self.userinfo_envelope = "userInfo"
        self.token_forms: list[dict] = []
        self.check_forms: list[dict] = []
        self.userinfo_forms: list[dict] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/uaa/token":
            self.token_forms.append(parse_qs(request.content.decode()))
            if self.token_status != 200:
                return httpx.Response(self.token_status, json={"code": "5000"})
            body = self.token_body or {
                "code": "9001",
                "data": {"accessToken": "portal-at"},
            }
            return httpx.Response(200, json=body)
        if request.url.path == "/uaa/check":
            self.check_forms.append(parse_qs(request.content.decode()))
            if self.check_status != 200:
                return httpx.Response(self.check_status, json={"code": "5000"})
            return httpx.Response(200, json={"code": "9001"})
        if request.url.path == "/uaa/userinfo":
            self.userinfo_forms.append(parse_qs(request.content.decode()))
            if self.userinfo_status != 200:
                return httpx.Response(self.userinfo_status, json={"code": "5000"})
            if self.userinfo_envelope == "data":
                return httpx.Response(
                    200, json={"code": "9001", "data": {"userInfo": self.userinfo}}
                )
            return httpx.Response(200, json={"code": "9001", "userInfo": self.userinfo})
        return httpx.Response(404)


@pytest.fixture
def portal_on(monkeypatch):
    for key, value in PORTAL_SETTINGS.items():
        monkeypatch.setattr(settings, key, value)


@pytest.fixture
def portal() -> FakePortal:
    return FakePortal()


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False, autoflush=False
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        session.add(
            User(
                username="localuser",
                email="local@portal.internal.local",
                auth_source="local",
                role=UserRole.USER.value,
                status=UserStatus.ACTIVE.value,
            )
        )
        await session.commit()
        yield session
    await engine.dispose()


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, portal: FakePortal):
    portal_client = httpx.AsyncClient(transport=httpx.MockTransport(portal.handler))

    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[portal_provider.get_portal_http_client] = (
        lambda: portal_client
    )
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client
    app.dependency_overrides.clear()
    await portal_client.aclose()


async def _authorize(client: httpx.AsyncClient) -> tuple[str, httpx.Response]:
    resp = await client.get(AUTHORIZE)
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["state"], resp


async def _callback(
    client: httpx.AsyncClient,
    *,
    code: str | None,
    state: str | None,
    cookie: str | None = None,
) -> httpx.Response:
    headers = (
        {"Cookie": f"{PORTAL_STATE_COOKIE_NAME}={cookie}"}
        if cookie is not None
        else None
    )
    return await client.post(CALLBACK, json={"code": code, "state": state}, headers=headers)


def _set_cookie_for(resp: httpx.Response, name: str) -> str:
    for header in resp.headers.get_list("set-cookie"):
        if header.startswith(f"{name}="):
            return header
    raise AssertionError(f"响应未设置 Cookie {name}")


async def _portal_user_count(db_session: AsyncSession) -> int:
    return (
        await db_session.execute(
            select(func.count()).select_from(User).where(User.auth_source == "portal")
        )
    ).scalar_one()


# --------------------------------------------------------------------------- #
# 开关关闭：零回归
# --------------------------------------------------------------------------- #


def test_portal_disabled_by_default():
    assert settings.AUTH_PORTAL_ENABLED is False
    assert portal_provider.portal_public_config() == {"enabled": False}


def test_disabling_password_login_requires_complete_sso_provider():
    from pydantic import ValidationError

    from app.config import Settings

    with pytest.raises(ValidationError):
        Settings(
            AUTH_PASSWORD_LOGIN_ENABLED=False,
            AUTH_PORTAL_ENABLED=True,
        )

    configured = Settings(
        **{**PORTAL_SETTINGS, "AUTH_PASSWORD_LOGIN_ENABLED": False}
    )
    assert configured.AUTH_PORTAL_ENABLED is True
    assert configured.AUTH_PASSWORD_LOGIN_ENABLED is False


@pytest.mark.asyncio
async def test_endpoints_return_404_when_disabled(api_client, portal):
    config = await api_client.get("/api/v1/auth/portal/config")
    assert config.status_code == 200
    assert config.json()["data"] == {"enabled": False}

    authorize = await api_client.get(AUTHORIZE)
    assert authorize.status_code == 404

    callback = await _callback(api_client, code="c", state="s", cookie="s")
    assert callback.status_code == 404
    assert portal.token_forms == []


# --------------------------------------------------------------------------- #
# config / authorize
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_config_never_leaks_app_secret(api_client, portal_on):
    resp = await api_client.get("/api/v1/auth/portal/config")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data == {"enabled": True, "configured": True}
    assert APP_SECRET not in resp.text
    assert "secret" not in resp.text.lower()


@pytest.mark.asyncio
async def test_auth_config_exposes_login_switches(api_client, portal_on):
    resp = await api_client.get("/api/v1/auth/config")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["password_login_enabled"] is True
    assert data["portal"] == {"enabled": True, "configured": True}
    assert data["oidc"] == {"enabled": False}


@pytest.mark.asyncio
async def test_authorize_url_and_browser_binding_cookie(api_client, portal_on):
    state, resp = await _authorize(api_client)
    parts = urlsplit(resp.json()["data"]["authorize_url"])
    assert f"{parts.scheme}://{parts.netloc}{parts.path}" == PORTAL_SETTINGS[
        "AUTH_PORTAL_AUTHORIZE_URL"
    ]
    query = parse_qs(parts.query)
    assert query["appId"] == [APP_ID]
    assert query["redirectUri"] == [PORTAL_SETTINGS["AUTH_PORTAL_REDIRECT_URI"]]
    assert query["state"] == [state]

    header = _set_cookie_for(resp, PORTAL_STATE_COOKIE_NAME)
    assert header.startswith(f"{PORTAL_STATE_COOKIE_NAME}={state}")
    lowered = header.lower()
    assert "httponly" in lowered
    assert f"path={PORTAL_STATE_COOKIE_PATH}" in lowered
    assert APP_SECRET not in resp.text


@pytest.mark.asyncio
async def test_authorize_supports_template(api_client, portal_on, monkeypatch):
    monkeypatch.setattr(
        settings,
        "AUTH_PORTAL_AUTHORIZE_URL",
        f"{PORTAL}/uaa/login?appId={{appId}}&callback={{redirectUri}}&sid={{state}}",
    )
    state, resp = await _authorize(api_client)
    query = parse_qs(urlsplit(resp.json()["data"]["authorize_url"]).query)
    assert query["appId"] == [APP_ID]
    assert query["callback"] == [PORTAL_SETTINGS["AUTH_PORTAL_REDIRECT_URI"]]
    assert query["sid"] == [state]


# --------------------------------------------------------------------------- #
# callback
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_callback_requires_browser_bound_state(api_client, portal_on, portal):
    state, _ = await _authorize(api_client)
    api_client.cookies.delete(PORTAL_STATE_COOKIE_NAME)
    missing = await _callback(api_client, code="c", state=state)
    assert missing.status_code == 400

    mismatch = await _callback(api_client, code="c", state=state, cookie="other")
    assert mismatch.status_code == 400
    assert portal.token_forms == []


@pytest.mark.asyncio
async def test_callback_rejects_replayed_state(api_client, portal_on):
    state, _ = await _authorize(api_client)
    first = await _callback(api_client, code="c1", state=state)
    assert first.status_code == 200, first.text
    replay = await _callback(api_client, code="c2", state=state)
    assert replay.status_code == 400


@pytest.mark.asyncio
async def test_callback_creates_user_and_issues_session(
    api_client, portal_on, portal, db_session
):
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="good-code", state=state)
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["user"]["username"] == "zhangsan"
    assert data["user"]["auth_source"] == "portal"
    assert data["user"]["role"] == UserRole.ADMIN.value
    assert data["user"]["display_name"] == "张三"

    claims = jwt_handler.verify_token(data["access_token"])
    assert claims["username"] == "zhangsan"
    assert claims["role"] == UserRole.ADMIN.value
    refresh = jwt_handler.verify_token(data["refresh_token"], token_type="refresh")
    assert refresh.get("jti")

    # 绑定 Cookie 随成功响应清除。
    cleared = _set_cookie_for(resp, PORTAL_STATE_COOKIE_NAME).lower()
    assert "max-age=0" in cleared
    assert f"path={PORTAL_STATE_COOKIE_PATH}" in cleared

    # 令牌 / 校验 / userinfo 三次表单请求的参数与 Java 参考实现一致。
    token_form = portal.token_forms[-1]
    assert token_form["appId"] == [APP_ID]
    assert token_form["clientSecret"] == [APP_SECRET]
    assert token_form["code"] == ["good-code"]
    assert token_form["grantType"] == ["authorization_code"]
    assert portal.check_forms[-1]["accessToken"] == ["portal-at"]
    assert portal.userinfo_forms[-1]["appId"] == [APP_ID]
    assert portal.userinfo_forms[-1]["accessToken"] == ["portal-at"]
    assert APP_SECRET not in resp.text
    assert "portal-at" not in resp.text.replace(data["access_token"], "")

    user = (
        await db_session.execute(select(User).where(User.username == "zhangsan"))
    ).scalar_one()
    assert user.password_hash is None
    assert user.last_login_at is not None
    assert re.fullmatch(r"portal:[0-9a-f]{16}:zhangsan", user.ldap_dn)
    assert user.ldap_dn == portal_provider.portal_subject_key("zhangsan")


@pytest.mark.asyncio
async def test_userinfo_data_envelope_is_supported(api_client, portal_on, portal):
    portal.userinfo_envelope = "data"
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="wrapped", state=state)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["user"]["username"] == "zhangsan"


@pytest.mark.asyncio
async def test_admin_allowlist_compares_raw_portal_identity(
    api_client, portal_on, portal, monkeypatch
):
    portal.userinfo = {
        "userName": "zhang/san",
        "fullname": "张三",
        "roles": [],
    }
    # 归一化后的展示名是 zhang_san，但白名单必须按原始身份匹配。
    monkeypatch.setattr(settings, "AUTH_PORTAL_ADMIN_USERS", "zhang_san")
    state, _ = await _authorize(api_client)
    first = await _callback(api_client, code="raw-1", state=state)
    assert first.status_code == 200, first.text
    assert first.json()["data"]["user"]["role"] == UserRole.USER.value

    monkeypatch.setattr(settings, "AUTH_PORTAL_ADMIN_USERS", "zhang/san")
    state, _ = await _authorize(api_client)
    second = await _callback(api_client, code="raw-2", state=state)
    assert second.status_code == 200, second.text
    assert second.json()["data"]["user"]["role"] == UserRole.ADMIN.value


@pytest.mark.asyncio
async def test_custom_role_claim_does_not_fall_back(
    api_client, portal_on, portal, monkeypatch
):
    portal.userinfo = {
        "userName": "lisi",
        "fullname": "李四",
        "roles": ["admin"],
    }
    monkeypatch.setattr(settings, "AUTH_PORTAL_ROLE_CLAIM", "aiddRoles")
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="custom-claim", state=state)
    assert resp.status_code == 200, resp.text
    # 显式指定专用 claim 后，缺失即无角色，不能拿上游通用 roles 顶上。
    assert resp.json()["data"]["user"]["role"] == UserRole.USER.value


@pytest.mark.asyncio
async def test_template_encodes_callback_query(
    api_client, portal_on, monkeypatch
):
    redirect = "http://127.0.0.1:5173/auth/portal/callback?tenant=cn&lang=zh"
    monkeypatch.setattr(settings, "AUTH_PORTAL_REDIRECT_URI", redirect)
    monkeypatch.setattr(
        settings,
        "AUTH_PORTAL_AUTHORIZE_URL",
        f"{PORTAL}/uaa/login?appId={{appId}}&redirectUri={{redirectUri}}&state={{state}}",
    )
    resp = await api_client.get(AUTHORIZE)
    assert resp.status_code == 200, resp.text
    authorize_url = resp.json()["data"]["authorize_url"]
    query = parse_qs(urlsplit(authorize_url).query)
    # redirect URI 自身的 ? & 必须被完整编码进 redirectUri 参数，而不是拆成外层参数。
    assert query["redirectUri"] == [redirect]
    assert query["appId"] == [APP_ID]
    assert "lang=zh" not in query


@pytest.mark.asyncio
async def test_role_named_admin_is_not_platform_admin_by_default(
    api_client, portal_on, portal, monkeypatch
):
    portal.userinfo = {
        "userName": "wangwu",
        "fullname": "王五",
        "roles": ["admin"],
    }
    # 默认不配置 ADMIN_ROLES：门户的通用业务角色不能直接变成平台管理员。
    monkeypatch.setattr(settings, "AUTH_PORTAL_ADMIN_ROLES", "")
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="role-admin", state=state)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["user"]["role"] == UserRole.USER.value


@pytest.mark.asyncio
async def test_subject_field_is_configurable(
    api_client, portal_on, portal, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "AUTH_PORTAL_SUBJECT_FIELD", "userCode")
    portal.userinfo = {
        "userCode": "U1001",
        "userName": "recycled-name",
        "fullname": "赵六",
    }
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="subject-field", state=state)
    assert resp.status_code == 200, resp.text
    user = resp.json()["data"]["user"]
    assert user["username"] == "U1001"
    row = (
        await db_session.execute(select(User).where(User.id == user["id"]))
    ).scalar_one()
    assert re.fullmatch(r"portal:[0-9a-f]{16}:U1001", row.ldap_dn or "")


@pytest.mark.asyncio
async def test_configured_subject_field_missing_is_rejected(
    api_client, portal_on, portal, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "AUTH_PORTAL_SUBJECT_FIELD", "userCode")
    portal.userinfo = {"userName": "zhangsan", "fullname": "张三"}
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="subject-missing", state=state)
    assert resp.status_code == 401
    # 对外只回统一信封，不泄露具体缺失字段。
    assert await _portal_user_count(db_session) == 0


@pytest.mark.asyncio
async def test_same_portal_user_logs_into_same_account(
    api_client, portal_on, db_session
):
    first_state, _ = await _authorize(api_client)
    first = await _callback(api_client, code="c1", state=first_state)
    assert first.status_code == 200, first.text
    second_state, _ = await _authorize(api_client)
    second = await _callback(api_client, code="c2", state=second_state)
    assert second.status_code == 200, second.text
    assert second.json()["data"]["user"]["id"] == first.json()["data"]["user"]["id"]
    assert await _portal_user_count(db_session) == 1


@pytest.mark.asyncio
async def test_callback_refuses_local_account_takeover(api_client, portal_on, portal):
    portal.userinfo["userName"] = "localuser"
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert resp.json()["code"] == 40101


@pytest.mark.asyncio
async def test_callback_token_failure_is_sanitized(api_client, portal_on, portal):
    portal.token_status = 500
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert resp.json()["code"] == 40101
    assert APP_SECRET not in resp.text


@pytest.mark.asyncio
async def test_check_token_failure_rejects_login(api_client, portal_on, portal):
    portal.check_status = 500
    state, _ = await _authorize(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert portal.userinfo_forms == []


def test_failure_logs_are_redacted(portal_on, portal, monkeypatch):
    log = RecordingLogger()
    monkeypatch.setattr(portal_provider, "logger", log)
    monkeypatch.setattr(
        settings,
        "AUTH_PORTAL_TOKEN_URL",
        "http://svc:pw-SHOULD-NOT-LOG@portal.internal.local/uaa/token?sig=sig-SHOULD-NOT-LOG",
    )
    portal.token_status = 500
    with pytest.raises(portal_provider.OidcError):
        import asyncio

        asyncio.run(
            portal_provider.exchange_portal_code_and_fetch_profile(
                "code-SHOULD-NOT-LOG",
                client=httpx.AsyncClient(transport=httpx.MockTransport(portal.handler)),
            )
        )
    joined = "\n".join(log.messages)
    assert "http://portal.internal.local/uaa/token" in joined
    assert "HTTP 500" in joined
    assert "SHOULD-NOT-LOG" not in joined
    assert "svc" not in joined
    assert APP_SECRET not in joined
    assert "portal-at" not in joined


@pytest.mark.asyncio
async def test_sso_user_cannot_fall_back_to_password_login(
    api_client, portal_on, db_session
):
    db_session.add(
        User(
            username="portaluser",
            email="portaluser@portal.internal.local",
            auth_source="portal",
            password_hash=hash_password("local-fallback"),
            role=UserRole.USER.value,
            status=UserStatus.ACTIVE.value,
        )
    )
    await db_session.commit()

    resp = await api_client.post(
        "/api/v1/auth/login",
        json={"username": "portaluser", "password": "local-fallback"},
    )
    assert resp.status_code == 401
    assert resp.json()["code"] == 40101


# --------------------------------------------------------------------------- #
# 密码登录总开关
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_password_login_can_be_disabled(api_client, portal_on, monkeypatch):
    monkeypatch.setattr(settings, "AUTH_PASSWORD_LOGIN_ENABLED", False)
    resp = await api_client.post(
        "/api/v1/auth/login",
        json={"username": "localuser", "password": "whatever"},
    )
    assert resp.status_code == 403
    assert resp.json()["code"] == 40301

    config = await api_client.get("/api/v1/auth/config")
    assert config.json()["data"]["password_login_enabled"] is False
