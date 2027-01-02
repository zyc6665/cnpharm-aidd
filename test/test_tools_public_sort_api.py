"""公开工具列表排序 API 测试（#714）。"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import files as _files_models  # noqa: F401
from app.models import statistics as _statistics_models  # noqa: F401
from app.models import tasks as _tasks_models  # noqa: F401
from app.models import users as _users_models  # noqa: F401
from app.models.statistics import ToolStatistics
from app.models.tools import Tool, ToolProviderType, ToolStatus
from app.models.users import User, UserRole, UserStatus


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)

    async with session_factory() as session:
        yield session

    await engine.dispose()


@pytest_asyncio.fixture
async def seeded_tools(db_session: AsyncSession) -> list[Tool]:
    owner = User(
        email="sort-owner@example.com",
        password_hash="hashed-password",
        role=UserRole.ADMIN.value,
        status=UserStatus.ACTIVE.value,
    )
    db_session.add(owner)
    await db_session.flush()

    base_time = datetime(2026, 12, 1, 10, 0, 0, tzinfo=timezone.utc)
    # 故意让无统计的新工具 created_at 最新，验证 sort_by=popular 会将其排在有统计工具之后。
    gnina = Tool(
        owner_id=owner.id,
        name="GNINA Docking",
        slug="gnina-docking",
        status=ToolStatus.PUBLISHED.value,
        is_public=True,
        provider_type=ToolProviderType.PLATFORM.value,
        created_at=base_time + timedelta(minutes=1),
    )
    lddm = Tool(
        owner_id=owner.id,
        name="alpha LDDM",
        slug="lddm-gen",
        status=ToolStatus.PUBLISHED.value,
        is_public=True,
        provider_type=ToolProviderType.PLATFORM.value,
        created_at=base_time + timedelta(minutes=2),
    )
    zero_used = Tool(
        owner_id=owner.id,
        name="Beta Zero Used",
        slug="beta-zero",
        status=ToolStatus.PUBLISHED.value,
        is_public=True,
        provider_type=ToolProviderType.PLATFORM.value,
        created_at=base_time + timedelta(minutes=3),
    )
    no_stats_newest = Tool(
        owner_id=owner.id,
        name="Vina Toolchain",
        slug="vina-toolchain",
        status=ToolStatus.PUBLISHED.value,
        is_public=True,
        provider_type=ToolProviderType.PLATFORM.value,
        created_at=base_time + timedelta(minutes=10),
    )
    db_session.add_all([gnina, lddm, zero_used, no_stats_newest])
    await db_session.flush()

    db_session.add_all(
        [
            ToolStatistics(tool_id=gnina.id, usage_count=31, view_count=10),
            ToolStatistics(tool_id=lddm.id, usage_count=23, view_count=5),
            ToolStatistics(tool_id=zero_used.id, usage_count=0, view_count=2),
            # no_stats_newest 故意不写入 ToolStatistics 行
        ]
    )
    await db_session.commit()
    return [gnina, lddm, zero_used, no_stats_newest]


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, seeded_tools: list[Tool]):
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client
    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_list_tools_sort_by_popular_orders_usage_desc_and_puts_missing_stats_last(
    api_client: httpx.AsyncClient,
) -> None:
    resp = await api_client.get("/api/v1/tools", params={"view": "public", "sort_by": "popular"})
    assert resp.status_code == 200
    slugs = [item["slug"] for item in resp.json()["data"]["items"]]
    assert slugs == ["gnina-docking", "lddm-gen", "beta-zero", "vina-toolchain"]


@pytest.mark.asyncio
async def test_list_tools_sort_by_name_orders_case_insensitively(
    api_client: httpx.AsyncClient,
) -> None:
    resp = await api_client.get("/api/v1/tools", params={"view": "public", "sort_by": "name"})
    assert resp.status_code == 200
    slugs = [item["slug"] for item in resp.json()["data"]["items"]]
    assert slugs == ["lddm-gen", "beta-zero", "gnina-docking", "vina-toolchain"]


@pytest.mark.asyncio
async def test_list_tools_sort_by_newest_and_default_keep_created_at_desc(
    api_client: httpx.AsyncClient,
) -> None:
    for params in ({"view": "public", "sort_by": "newest"}, {"view": "public"}):
        resp = await api_client.get("/api/v1/tools", params=params)
        assert resp.status_code == 200
        slugs = [item["slug"] for item in resp.json()["data"]["items"]]
        assert slugs == ["vina-toolchain", "beta-zero", "lddm-gen", "gnina-docking"]


@pytest.mark.asyncio
async def test_list_tools_rejects_invalid_sort_by(api_client: httpx.AsyncClient) -> None:
    resp = await api_client.get("/api/v1/tools", params={"view": "public", "sort_by": "invalid"})
    assert resp.status_code == 422
