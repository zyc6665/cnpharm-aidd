"""统一门户 OIDC SSO 适配层测试（Issue #386，附件1 §2.1 / D-03）。

门户全部用 httpx.MockTransport 模拟，地址只用内网占位域名，不触网。
"""

from __future__ import annotations

import base64
import hashlib
import json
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
from app.auth.cookies import OIDC_STATE_COOKIE_NAME, OIDC_STATE_COOKIE_PATH  # noqa: E402
from app.auth.jwt_handler import jwt_handler  # noqa: E402
from app.config import settings  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402

PORTAL = "http://portal.internal.local"
CLIENT_SECRET_VALUE = "portal-client-secret-value"
AUTHORIZE = "/api/v1/auth/oidc/authorize"
CALLBACK = "/api/v1/auth/oidc/callback"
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
    "AUTH_OIDC_ISSUER": "",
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


def _b64(obj: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b"=").decode()


def make_id_token(claims: dict) -> str:
    """构造 header.payload.sig 形式的 id_token（签名段为占位）。"""
    return f"{_b64({'alg': 'RS256', 'typ': 'JWT'})}.{_b64(claims)}.c2lnbmF0dXJl"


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
        #: 非 None 时令牌端点响应附带该 id_token。
        self.id_token: str | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/oauth2/token":
            self.token_forms.append(parse_qs(request.content.decode()))
            if self.token_status != 200:
                return httpx.Response(self.token_status, json={"error": "server_error"})
            body = {"access_token": "portal-at", "token_type": "Bearer"}
            if self.id_token is not None:
                body["id_token"] = self.id_token
            return httpx.Response(200, json=body)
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


async def _authorize(client: httpx.AsyncClient) -> tuple[str, str, httpx.Response]:
    resp = await client.get(AUTHORIZE)
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    nonce = parse_qs(urlsplit(data["authorize_url"]).query)["nonce"][0]
    return data["state"], nonce, resp


async def _start_login(client: httpx.AsyncClient) -> str:
    state, _, _ = await _authorize(client)
    return state


async def _callback(
    client: httpx.AsyncClient,
    *,
    code: str | None,
    state: str | None,
    cookie: str | None = None,
) -> httpx.Response:
    """POST 回调；``cookie`` 非 None 时显式覆盖浏览器绑定 Cookie（模拟另一浏览器）。"""
    headers = {"Cookie": f"{OIDC_STATE_COOKIE_NAME}={cookie}"} if cookie is not None else None
    return await client.post(CALLBACK, json={"code": code, "state": state}, headers=headers)


def _set_cookie_for(resp: httpx.Response, name: str) -> str:
    for header in resp.headers.get_list("set-cookie"):
        if header.startswith(f"{name}="):
            return header
    raise AssertionError(f"响应未设置 Cookie {name}")


async def _oidc_user_count(db_session: AsyncSession) -> int:
    return (
        await db_session.execute(
            select(func.count()).select_from(User).where(User.auth_source == "oidc")
        )
    ).scalar_one()


# --------------------------------------------------------------------------- #
# 开关关闭：零回归
# --------------------------------------------------------------------------- #


def test_oidc_disabled_by_default():
    assert settings.AUTH_OIDC_ENABLED is False
    assert settings.AUTH_OIDC_ISSUER == ""
    assert oidc_provider.oidc_public_config() == {"enabled": False}


@pytest.mark.asyncio
async def test_endpoints_return_404_when_disabled(api_client, portal):
    config = await api_client.get("/api/v1/auth/oidc/config")
    assert config.status_code == 200
    assert config.json()["data"] == {"enabled": False}

    authorize = await api_client.get(AUTHORIZE)
    assert authorize.status_code == 404
    assert OIDC_STATE_COOKIE_NAME not in authorize.headers.get("set-cookie", "")

    callback = await _callback(api_client, code="c", state="s", cookie="s")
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
    resp = await api_client.get(AUTHORIZE)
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
async def test_authorize_sets_browser_binding_cookie(api_client, oidc_on):
    state, _, resp = await _authorize(api_client)
    header = _set_cookie_for(resp, OIDC_STATE_COOKIE_NAME)
    assert header.startswith(f"{OIDC_STATE_COOKIE_NAME}={state}")
    lowered = header.lower()
    assert "httponly" in lowered
    assert "samesite=lax" in lowered
    assert f"path={OIDC_STATE_COOKIE_PATH}" in lowered
    assert "max-age=" in lowered
    assert "secure" not in lowered  # 开发环境 COOKIE_SECURE=False


@pytest.mark.asyncio
async def test_authorize_cookie_is_secure_when_configured(api_client, oidc_on, monkeypatch):
    monkeypatch.setattr(settings, "COOKIE_SECURE", True)
    _, _, resp = await _authorize(api_client)
    assert "secure" in _set_cookie_for(resp, OIDC_STATE_COOKIE_NAME).lower()


@pytest.mark.asyncio
async def test_authorize_returns_503_when_misconfigured(api_client, oidc_on, monkeypatch):
    monkeypatch.setattr(settings, "AUTH_OIDC_TOKEN_URL", "")
    resp = await api_client.get(AUTHORIZE)
    assert resp.status_code == 503
    assert "AUTH_OIDC_TOKEN_URL" not in resp.text


# --------------------------------------------------------------------------- #
# callback：浏览器绑定（防登录 CSRF）
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_callback_get_is_not_allowed(api_client, oidc_on):
    resp = await api_client.get(CALLBACK, params={"code": "c", "state": "s"})
    assert resp.status_code == 405


@pytest.mark.asyncio
async def test_callback_rejects_missing_state_cookie(api_client, oidc_on, portal, db_session):
    state = await _start_login(api_client)
    api_client.cookies.clear()
    resp = await _callback(api_client, code="good-code", state=state)
    assert resp.status_code == 400
    assert portal.token_forms == []
    assert await _oidc_user_count(db_session) == 0


@pytest.mark.asyncio
async def test_callback_rejects_cookie_body_state_mismatch(
    api_client, oidc_on, portal, db_session
):
    victim_state = await _start_login(api_client)
    # 攻击者自己发起的、在服务端有效的 state（登录 CSRF：诱导受害者浏览器提交）。
    attacker_state, _ = await oidc_provider.create_oidc_state()

    forged = await _callback(api_client, code="attacker-code", state=attacker_state)
    assert forged.status_code == 400
    other_browser = await _callback(
        api_client, code="good-code", state=victim_state, cookie=attacker_state
    )
    assert other_browser.status_code == 400
    assert portal.token_forms == []
    assert await _oidc_user_count(db_session) == 0

    # 比对失败不消费 state：同一浏览器的合法回调仍可成功。
    ok = await _callback(api_client, code="good-code", state=victim_state)
    assert ok.status_code == 200, ok.text


@pytest.mark.asyncio
async def test_callback_rejects_invalid_and_replayed_state(api_client, oidc_on, portal):
    bad = await _callback(api_client, code="good-code", state="forged")
    assert bad.status_code == 400
    missing = await _callback(api_client, code="x", state=None, cookie="x")
    assert missing.status_code == 400
    # Cookie 与 body 一致但服务端不认识的 state 同样拒绝。
    unknown = await _callback(api_client, code="x", state="forged", cookie="forged")
    assert unknown.status_code == 400
    assert portal.token_forms == []

    state = await _start_login(api_client)
    first = await _callback(api_client, code="good-code", state=state)
    assert first.status_code == 200, first.text
    # 即使重放方同时伪造出匹配的 Cookie，一次性 state 已被消费。
    replay = await _callback(api_client, code="good-code", state=state, cookie=state)
    assert replay.status_code == 400
    assert len(portal.token_forms) == 1


# --------------------------------------------------------------------------- #
# callback：成功路径与账号映射
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_callback_creates_admin_user_and_issues_session(
    api_client, oidc_on, portal, db_session
):
    state = await _start_login(api_client)
    resp = await _callback(api_client, code="good-code", state=state)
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

    # 绑定 Cookie 随成功响应清除。
    cleared = _set_cookie_for(resp, OIDC_STATE_COOKIE_NAME).lower()
    assert "max-age=0" in cleared
    assert f"path={OIDC_STATE_COOKIE_PATH}" in cleared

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
    assert user.ldap_dn == "oidc:portal-001"


@pytest.mark.asyncio
async def test_callback_role_mapping_follows_portal(api_client, oidc_on, portal):
    portal.claims["roles"] = ["viewer"]
    state = await _start_login(api_client)
    resp = await _callback(api_client, code="c1", state=state)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["user"]["role"] == UserRole.USER.value

    # 门户授予管理员角色后再次登录，平台角色随之更新（同一账号，不重复建号）。
    portal.claims["roles"] = ["ADMIN"]
    state = await _start_login(api_client)
    again = await _callback(api_client, code="c2", state=state)
    assert again.status_code == 200, again.text
    assert again.json()["data"]["user"]["role"] == UserRole.ADMIN.value
    assert again.json()["data"]["user"]["id"] == resp.json()["data"]["user"]["id"]


@pytest.mark.asyncio
async def test_different_subjects_never_share_an_account(
    api_client, oidc_on, portal, db_session
):
    first_state = await _start_login(api_client)
    first = await _callback(api_client, code="c1", state=first_state)
    assert first.status_code == 200, first.text
    first_user = first.json()["data"]["user"]

    # 另一门户身份（不同 sub）用同一个 preferred_username 登录：绝不能接管第一个账号。
    portal.claims.update(
        {"sub": "portal-002", "email": "other@portal.internal.local", "roles": ["viewer"]}
    )
    second_state = await _start_login(api_client)
    second = await _callback(api_client, code="c2", state=second_state)
    assert second.status_code == 200, second.text
    second_user = second.json()["data"]["user"]
    assert second_user["id"] != first_user["id"]
    expected = "zhangsan_" + hashlib.sha256(b"portal-002").hexdigest()[:8]
    assert second_user["username"] == expected
    assert second_user["role"] == UserRole.USER.value

    original = (
        await db_session.execute(select(User).where(User.username == "zhangsan"))
    ).scalar_one()
    assert original.ldap_dn == "oidc:portal-001"
    assert original.role == UserRole.ADMIN.value
    assert original.email == "zhangsan@portal.internal.local"

    # 第一个身份再次登录仍回到自己的账号。
    portal.claims.update(
        {"sub": "portal-001", "email": "zhangsan@portal.internal.local", "roles": ["aidd_admin"]}
    )
    third_state = await _start_login(api_client)
    third = await _callback(api_client, code="c3", state=third_state)
    assert third.status_code == 200, third.text
    assert third.json()["data"]["user"]["id"] == first_user["id"]
    assert await _oidc_user_count(db_session) == 2


@pytest.mark.asyncio
async def test_unbound_oidc_account_is_not_taken_over(
    api_client, oidc_on, portal, db_session
):
    """未绑定 sub 的同名 OIDC 账号（历史数据）不得被任意 sub 接管。"""
    legacy = User(
        username="zhangsan",
        auth_source="oidc",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    db_session.add(legacy)
    await db_session.commit()

    state = await _start_login(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 200, resp.text
    user = resp.json()["data"]["user"]
    assert user["id"] != str(legacy.id)
    assert user["username"] != "zhangsan"
    await db_session.refresh(legacy)
    assert legacy.ldap_dn is None
    assert legacy.role == UserRole.USER.value


@pytest.mark.asyncio
async def test_callback_refuses_local_account_takeover(
    api_client, oidc_on, portal, db_session
):
    portal.claims["preferred_username"] = "LocalUser"
    state = await _start_login(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    user = (
        await db_session.execute(
            select(User).where(func.lower(User.username) == "localuser")
        )
    ).scalar_one()
    assert user.auth_source == "local"
    assert user.role == UserRole.USER.value
    assert user.ldap_dn is None


@pytest.mark.asyncio
async def test_callback_refuses_disabled_oidc_user(api_client, oidc_on, portal, db_session):
    db_session.add(
        User(
            username="zhangsan",
            auth_source="oidc",
            ldap_dn="oidc:portal-001",
            role=UserRole.USER.value,
            status=UserStatus.DISABLED.value,
        )
    )
    await db_session.commit()
    state = await _start_login(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_callback_token_endpoint_failure_is_sanitized(
    api_client, oidc_on, portal, db_session
):
    portal.token_status = 500
    state = await _start_login(api_client)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert CLIENT_SECRET_VALUE not in resp.text
    assert PORTAL not in resp.text
    assert await _oidc_user_count(db_session) == 0


# --------------------------------------------------------------------------- #
# id_token：nonce / sub / iss 绑定
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_id_token_with_matching_nonce_succeeds(api_client, oidc_on, portal, monkeypatch):
    monkeypatch.setattr(settings, "AUTH_OIDC_ISSUER", PORTAL)
    state, nonce, _ = await _authorize(api_client)
    portal.id_token = make_id_token({"iss": PORTAL, "sub": "portal-001", "nonce": nonce})
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["user"]["username"] == "zhangsan"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        {"nonce": "replayed-nonce"},
        {"nonce": None},
        {"sub": "portal-999"},
        {"sub": None},
    ],
    ids=["nonce-mismatch", "nonce-missing", "sub-mismatch", "sub-missing"],
)
async def test_id_token_claim_mismatch_is_rejected(
    api_client, oidc_on, portal, db_session, overrides
):
    state, nonce, _ = await _authorize(api_client)
    claims = {"sub": "portal-001", "nonce": nonce}
    for key, value in overrides.items():
        if value is None:
            claims.pop(key)
        else:
            claims[key] = value
    portal.id_token = make_id_token(claims)
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert await _oidc_user_count(db_session) == 0


@pytest.mark.asyncio
async def test_id_token_issuer_mismatch_is_rejected(
    api_client, oidc_on, portal, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "AUTH_OIDC_ISSUER", PORTAL)
    state, nonce, _ = await _authorize(api_client)
    portal.id_token = make_id_token(
        {"iss": "http://rogue.internal.local", "sub": "portal-001", "nonce": nonce}
    )
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert await _oidc_user_count(db_session) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("raw", ["not-a-jwt", "a.b", "a.!!!.c", 12345, ""])
async def test_malformed_id_token_is_rejected(api_client, oidc_on, portal, db_session, raw):
    state = await _start_login(api_client)
    portal.id_token = raw
    resp = await _callback(api_client, code="c", state=state)
    assert resp.status_code == 401
    assert await _oidc_user_count(db_session) == 0


# --------------------------------------------------------------------------- #
# 纯函数 / 日志脱敏
# --------------------------------------------------------------------------- #


def test_oidc_state_matches_is_strict():
    assert oidc_provider.oidc_state_matches("abc", "abc") is True
    assert oidc_provider.oidc_state_matches("abc", "abd") is False
    assert oidc_provider.oidc_state_matches(None, "abc") is False
    assert oidc_provider.oidc_state_matches("abc", None) is False
    assert oidc_provider.oidc_state_matches("", "") is False
    long_state = "x" * 300
    assert oidc_provider.oidc_state_matches(long_state, long_state) is False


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
    with pytest.raises(oidc_provider.OidcError):
        oidc_provider.profile_from_claims({"sub": "s" * 600, "preferred_username": "x"})


@pytest.mark.asyncio
async def test_exchange_network_error_raises_oidc_error(oidc_on, monkeypatch):
    log = RecordingLogger()
    monkeypatch.setattr(oidc_provider, "logger", log)

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(boom)) as client:
        with pytest.raises(oidc_provider.OidcError) as excinfo:
            await oidc_provider.exchange_oidc_code_and_fetch_profile("c", client=client)
    assert CLIENT_SECRET_VALUE not in excinfo.value.reason
    joined = "\n".join(log.messages)
    assert "ConnectError" in joined
    assert CLIENT_SECRET_VALUE not in joined


@pytest.mark.asyncio
async def test_oidc_failure_logs_are_redacted(oidc_on, portal, monkeypatch):
    log = RecordingLogger()
    monkeypatch.setattr(oidc_provider, "logger", log)
    monkeypatch.setattr(
        settings,
        "AUTH_OIDC_TOKEN_URL",
        "http://svc:pw-SHOULD-NOT-LOG@portal.internal.local/oauth2/token?sig=sig-SHOULD-NOT-LOG",
    )
    portal.token_status = 500
    async with httpx.AsyncClient(transport=httpx.MockTransport(portal.handler)) as client:
        with pytest.raises(oidc_provider.OidcError):
            await oidc_provider.exchange_oidc_code_and_fetch_profile(
                "code-SHOULD-NOT-LOG", client=client, expected_nonce="n"
            )
    joined = "\n".join(log.messages)
    assert "http://portal.internal.local/oauth2/token" in joined
    assert "HTTP 500" in joined
    assert "SHOULD-NOT-LOG" not in joined
    assert "svc" not in joined
    assert CLIENT_SECRET_VALUE not in joined
    assert "portal-at" not in joined
