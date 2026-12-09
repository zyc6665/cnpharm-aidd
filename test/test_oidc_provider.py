"""统一门户 OIDC SSO 适配层测试（Issue #386，附件1 §2.1 / D-03）。

门户全部用 httpx.MockTransport 模拟，地址只用内网占位域名，不触网。
"""

from __future__ import annotations

import sys
from pathlib import Path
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
from app.auth import oidc_provider  # noqa: E402
from app.auth.jwt_handler import jwt_handler  # noqa: E402
from app.config import settings  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402

PORTAL = "http://portal.internal.local"
CLIENT_SECRET_VALUE = "oidc-test-secret-value-9f2c"
OIDC_SETTINGS = {
    "AUTH_OIDC_ENABLED": True,
    "AUTH_OIDC_AUTHORIZE_URL": f"{PORTAL}/oauth2/authorize",
    "AUTH_OIDC_TOKEN_URL": f"{PORTAL}/oauth2/token",
    "AUTH_OIDC_USERINFO_URL": f"{PORTAL}/oauth2/userinfo",
    "AUTH_OIDC_CLIENT_ID": "aidd-platform",
    "AUTH_OIDC_CLIENT_SECRET": CLIENT_SECRET_VALUE,
    "AUTH_OIDC_REDIRECT_URI": "http://127.0.0.1:5173/auth/oidc/callback",
    "AUTH_OIDC_ROLE_CLAIM": "roles",
    "AUTH_OIDC_ADMIN_ROLES": "admin,aidd_admin",
    "AUTH_OIDC_ORG_CLAIM": "department",
}


class FakePortal:
    """内存版统一门户：令牌端点 + userinfo 端点。"""

    def __init__(self) -> None:
        self.claims: dict = {
            "sub": "portal-001",
            "preferred_username": "zhangsan",
            "email": "zhangsan@portal.internal.local",
            "name": "张三",
            "roles": ["aidd_admin"],
            "department": "药物研发中心",
        }
        self.token_status = 200
        self.token_forms: list[dict] = []
        self.userinfo_auth: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/oauth2/token":
            self.token_forms.append(parse_qs(request.content.decode()))
            if self.token_status != 200:
                return httpx.Response(self.token_status, json={"error": "server_error"})
            return httpx.Response(200, json={"access_token": "portal-at", "token_type": "Bearer"})
        if request.url.path == "/oauth2/userinfo":
            self.userinfo_auth.append(request.headers.get("Authorization", ""))
            return httpx.Response(200, json=self.claims)
        return httpx.Response(404)


@pytest.fixture
def oidc_on(monkeypatch):
    for key, value in OIDC_SETTINGS.items():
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
    app.dependency_overrides[oidc_provider.get_oidc_http_client] = lambda: portal_client
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client
    app.dependency_overrides.clear()
    await portal_client.aclose()


async def _start_login(client: httpx.AsyncClient) -> str:
    resp = await client.get("/api/v1/auth/oidc/authorize")
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["state"]


# --------------------------------------------------------------------------- #
# 开关关闭：零回归
# --------------------------------------------------------------------------- #


def test_oidc_disabled_by_default():
    assert settings.AUTH_OIDC_ENABLED is False
    assert oidc_provider.oidc_public_config() == {"enabled": False}


@pytest.mark.asyncio
async def test_endpoints_return_404_when_disabled(api_client, portal):
    config = await api_client.get("/api/v1/auth/oidc/config")
    assert config.status_code == 200
    assert config.json()["data"] == {"enabled": False}

    authorize = await api_client.get("/api/v1/auth/oidc/authorize")
    assert authorize.status_code == 404

    callback = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c", "state": "s"}
    )
    assert callback.status_code == 404
    assert portal.token_forms == []


# --------------------------------------------------------------------------- #
# config / authorize
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_config_never_leaks_secret(api_client, oidc_on):
    resp = await api_client.get("/api/v1/auth/oidc/config")
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["enabled"] is True
    assert data["configured"] is True
    assert data["client_id"] == "aidd-platform"
    assert CLIENT_SECRET_VALUE not in resp.text
    assert "secret" not in resp.text.lower()


@pytest.mark.asyncio
async def test_authorize_url_and_state(api_client, oidc_on):
    resp = await api_client.get("/api/v1/auth/oidc/authorize")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    parts = urlsplit(data["authorize_url"])
    assert f"{parts.scheme}://{parts.netloc}{parts.path}" == OIDC_SETTINGS["AUTH_OIDC_AUTHORIZE_URL"]
    query = parse_qs(parts.query)
    assert query["response_type"] == ["code"]
    assert query["client_id"] == ["aidd-platform"]
    assert query["redirect_uri"] == [OIDC_SETTINGS["AUTH_OIDC_REDIRECT_URI"]]
    assert query["state"] == [data["state"]]
    assert query["nonce"]
    assert CLIENT_SECRET_VALUE not in resp.text


@pytest.mark.asyncio
async def test_authorize_returns_503_when_misconfigured(api_client, oidc_on, monkeypatch):
    monkeypatch.setattr(settings, "AUTH_OIDC_TOKEN_URL", "")
    resp = await api_client.get("/api/v1/auth/oidc/authorize")
    assert resp.status_code == 503
    assert "AUTH_OIDC_TOKEN_URL" not in resp.text


# --------------------------------------------------------------------------- #
# callback
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_callback_creates_admin_user_and_issues_session(
    api_client, oidc_on, portal, db_session
):
    state = await _start_login(api_client)
    resp = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "good-code", "state": state}
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["user"]["username"] == "zhangsan"
    assert data["user"]["auth_source"] == "oidc"
    assert data["user"]["role"] == UserRole.ADMIN.value
    assert data["token_type"] == "bearer"

    claims = jwt_handler.verify_token(data["access_token"])
    assert claims["username"] == "zhangsan"
    assert claims["role"] == UserRole.ADMIN.value
    refresh = jwt_handler.verify_token(data["refresh_token"], token_type="refresh")
    assert refresh.get("jti")
    assert resp.cookies or resp.headers.get("set-cookie")

    # 服务端用 client_secret 换令牌，并用门户 access_token 拉 userinfo。
    form = portal.token_forms[-1]
    assert form["grant_type"] == ["authorization_code"]
    assert form["code"] == ["good-code"]
    assert form["client_secret"] == [CLIENT_SECRET_VALUE]
    assert portal.userinfo_auth[-1] == "Bearer portal-at"
    assert CLIENT_SECRET_VALUE not in resp.text

    user = (
        await db_session.execute(select(User).where(User.username == "zhangsan"))
    ).scalar_one()
    assert user.password_hash is None
    assert user.last_login_at is not None


@pytest.mark.asyncio
async def test_callback_rejects_invalid_and_replayed_state(api_client, oidc_on, portal):
    bad = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "good-code", "state": "forged"}
    )
    assert bad.status_code == 400
    missing = await api_client.get("/api/v1/auth/oidc/callback", params={"code": "x"})
    assert missing.status_code == 400
    assert portal.token_forms == []

    state = await _start_login(api_client)
    first = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "good-code", "state": state}
    )
    assert first.status_code == 200, first.text
    replay = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "good-code", "state": state}
    )
    assert replay.status_code == 400


@pytest.mark.asyncio
async def test_callback_role_mapping_follows_portal(api_client, oidc_on, portal):
    portal.claims["roles"] = ["viewer"]
    state = await _start_login(api_client)
    resp = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c1", "state": state}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["user"]["role"] == UserRole.USER.value

    # 门户授予管理员角色后再次登录，平台角色随之更新（同一账号，不重复建号）。
    portal.claims["roles"] = ["ADMIN"]
    state = await _start_login(api_client)
    again = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c2", "state": state}
    )
    assert again.status_code == 200, again.text
    assert again.json()["data"]["user"]["role"] == UserRole.ADMIN.value
    assert again.json()["data"]["user"]["id"] == resp.json()["data"]["user"]["id"]


@pytest.mark.asyncio
async def test_callback_refuses_local_account_takeover(
    api_client, oidc_on, portal, db_session
):
    portal.claims["preferred_username"] = "LocalUser"
    state = await _start_login(api_client)
    resp = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c", "state": state}
    )
    assert resp.status_code == 401
    user = (
        await db_session.execute(
            select(User).where(func.lower(User.username) == "localuser")
        )
    ).scalar_one()
    assert user.auth_source == "local"
    assert user.role == UserRole.USER.value


@pytest.mark.asyncio
async def test_callback_refuses_disabled_oidc_user(api_client, oidc_on, portal, db_session):
    db_session.add(
        User(
            username="zhangsan",
            auth_source="oidc",
            role=UserRole.USER.value,
            status=UserStatus.DISABLED.value,
        )
    )
    await db_session.commit()
    state = await _start_login(api_client)
    resp = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c", "state": state}
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_callback_token_endpoint_failure_is_sanitized(
    api_client, oidc_on, portal, db_session
):
    portal.token_status = 500
    state = await _start_login(api_client)
    resp = await api_client.get(
        "/api/v1/auth/oidc/callback", params={"code": "c", "state": state}
    )
    assert resp.status_code == 401
    assert CLIENT_SECRET_VALUE not in resp.text
    assert PORTAL not in resp.text
    count = (
        await db_session.execute(
            select(func.count()).select_from(User).where(User.auth_source == "oidc")
        )
    ).scalar_one()
    assert count == 0


# --------------------------------------------------------------------------- #
# 纯函数
# --------------------------------------------------------------------------- #


def test_profile_from_claims_nested_role_claim(monkeypatch, oidc_on):
    monkeypatch.setattr(settings, "AUTH_OIDC_ROLE_CLAIM", "realm_access.roles")
    profile = oidc_provider.profile_from_claims(
        {
            "sub": "s-1",
            "email": "li.si@portal.internal.local",
            "realm_access": {"roles": ["user", "aidd_admin"]},
            "department": ["化学部"],
        }
    )
    assert profile.username == "li.si"
    assert profile.is_admin is True
    assert profile.organization == "化学部"


def test_profile_from_claims_requires_sub(oidc_on):
    with pytest.raises(oidc_provider.OidcError):
        oidc_provider.profile_from_claims({"preferred_username": "x"})


@pytest.mark.asyncio
async def test_exchange_network_error_raises_oidc_error(oidc_on):
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(boom)) as client:
        with pytest.raises(oidc_provider.OidcError) as excinfo:
            await oidc_provider.exchange_oidc_code_and_fetch_profile("c", client=client)
    assert CLIENT_SECRET_VALUE not in excinfo.value.reason
