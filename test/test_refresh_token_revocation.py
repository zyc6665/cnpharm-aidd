# test/test_refresh_token_revocation.py
"""Q-10：改密 / 管理员重置口令后，改密前签发的 refresh token 必须失效。

验收标准（Issue 清单 Q-10）：
1. 自助改密后，改密前签发的 refresh token 换 access token 返回 401；
2. 管理员重置口令后同上；
3. 正常登录 → 改密 → 重新登录后新会话可用（不误伤）。

access token 不落库，改密后 60 分钟内仍有效——这一半是 Q-10b（token_version），
不在本批范围。
"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import app.models as _models  # noqa: F401,E402  注册全部表
from app.auth.password import hash_password  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402

MEMBER_USERNAME = "revoke-member"
ADMIN_USERNAME = "revoke-admin"
OLD_PASSWORD = "OldPassword-123"
NEW_PASSWORD = "NewPassword-456"
ADMIN_PASSWORD = "AdminPassword-789"


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False, autoflush=False
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with session_factory() as session:
        yield session
    await engine.dispose()


def _make_user(username: str, email: str, password: str, role: str) -> User:
    return User(
        username=username,
        email=email,
        password_hash=hash_password(password),
        display_name=username,
        auth_source="local",
        role=role,
        status=UserStatus.ACTIVE.value,
    )


@pytest_asyncio.fixture
async def member(db_session: AsyncSession) -> User:
    user = _make_user(
        MEMBER_USERNAME, "revoke-member@example.com", OLD_PASSWORD, UserRole.USER.value
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)
    return user


@pytest_asyncio.fixture
async def admin(db_session: AsyncSession) -> User:
    user = _make_user(
        ADMIN_USERNAME, "revoke-admin@example.com", ADMIN_PASSWORD, UserRole.ADMIN.value
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)
    return user


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, member: User, admin: User):
    """真实认证链路：只覆盖 get_db，登录/刷新/改密都走生产代码。"""

    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client
    app.dependency_overrides.clear()


async def _login(
    client: httpx.AsyncClient, username: str, password: str
) -> dict:
    response = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def _refresh(client: httpx.AsyncClient, refresh_token: str) -> httpx.Response:
    """用 body 里的 refresh 换新；先清 Cookie，避免 Cookie 优先于 body。"""
    client.cookies.clear()
    return await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": refresh_token}
    )


@pytest.mark.asyncio
async def test_change_password_revokes_previous_refresh_tokens(
    api_client: httpx.AsyncClient,
):
    """自助改密后旧 refresh 401；重新登录的新 refresh 正常可用。"""

    old_session = await _login(api_client, MEMBER_USERNAME, OLD_PASSWORD)
    api_client.cookies.clear()

    changed = await api_client.put(
        "/api/v1/users/me/password",
        headers={"Authorization": f"Bearer {old_session['access_token']}"},
        json={
            "old_password": OLD_PASSWORD,
            "new_password": NEW_PASSWORD,
        },
    )
    assert changed.status_code == 200, changed.text

    stale = await _refresh(api_client, old_session["refresh_token"])
    assert stale.status_code == 401, stale.text

    fresh_session = await _login(api_client, MEMBER_USERNAME, NEW_PASSWORD)
    alive = await _refresh(api_client, fresh_session["refresh_token"])
    assert alive.status_code == 200, alive.text


@pytest.mark.asyncio
async def test_admin_reset_password_revokes_target_refresh_tokens(
    api_client: httpx.AsyncClient, member: User
):
    """管理员重置口令后，目标用户被重置前的 refresh 401；新口令登录可用。"""

    member_session = await _login(api_client, MEMBER_USERNAME, OLD_PASSWORD)
    admin_session = await _login(api_client, ADMIN_USERNAME, ADMIN_PASSWORD)
    api_client.cookies.clear()

    reset = await api_client.post(
        f"/api/v1/users/admin/{member.id}/reset-password",
        headers={"Authorization": f"Bearer {admin_session['access_token']}"},
        json={"new_password": NEW_PASSWORD},
    )
    assert reset.status_code == 200, reset.text

    stale = await _refresh(api_client, member_session["refresh_token"])
    assert stale.status_code == 401, stale.text

    fresh_session = await _login(api_client, MEMBER_USERNAME, NEW_PASSWORD)
    alive = await _refresh(api_client, fresh_session["refresh_token"])
    assert alive.status_code == 200, alive.text
