"""就绪探针 ``/system/ready`` 测试（Q-05）。

口径：``/system/health`` 保持 200 + 明细（管理页依赖），新增 ``/system/ready``
只给编排层用——healthy/degraded → 200，unhealthy → 503，响应体只含 ``status``。
"""

from __future__ import annotations

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1 import system as system_module
from app.database.base import Base
from app.database.session import get_db
from app.main import app


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield factory
    finally:
        await engine.dispose()


@pytest_asyncio.fixture
async def client(session_factory):
    async def override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as http_client:
            yield http_client
    finally:
        app.dependency_overrides.clear()


def _patch_status(monkeypatch: pytest.MonkeyPatch, status: str) -> None:
    async def fake_collect(_db: AsyncSession):
        return status, []

    monkeypatch.setattr(system_module, "_collect_health_status", fake_collect)


@pytest.mark.parametrize(
    ("overall_status", "expected_code"),
    [("healthy", 200), ("degraded", 200), ("unhealthy", 503)],
)
@pytest.mark.asyncio
async def test_ready_maps_three_states(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    overall_status: str,
    expected_code: int,
) -> None:
    _patch_status(monkeypatch, overall_status)

    response = await client.get("/api/v1/system/ready")

    assert response.status_code == expected_code
    assert response.json() == {"status": overall_status}


@pytest.mark.asyncio
async def test_ready_reuses_the_same_collection_as_health(
    client: httpx.AsyncClient,
) -> None:
    """两个端点必须给出同一个总体状态，只是 HTTP 码不同。"""
    health = await client.get("/api/v1/system/health")
    assert health.status_code == 200, "管理页依赖 /health 永远 200"
    overall_status = health.json()["data"]["status"]

    ready = await client.get("/api/v1/system/ready")

    assert ready.json() == {"status": overall_status}
    assert ready.status_code == (
        503 if overall_status == "unhealthy" else 200
    )
