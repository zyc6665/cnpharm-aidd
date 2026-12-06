"""重计算导入期间事件循环仍可服务健康检查（Q-04）。

回归背景：镜像导入的解压/哈希、化合物导入的 RDKit 规范化与 Tanimoto 扫描都在
async 函数里同步执行，一条 16GB 镜像或一万行分子库就能把事件循环钉住，健康
探针随之超时。修复后这些段落全部走 ``asyncio.to_thread``。

测试用「慢 describe_smiles」模拟 RDKit 长任务：若仍在事件循环里跑，
``asyncio.sleep(0.2)`` 会被拖到 2 秒后才返回，健康检查也会被拖慢。
"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401 - 注册全部表
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.projects import Organization, Project
from app.models.users import User, UserRole, UserStatus
from app.services import domain_compounds
from app.services.domain_compounds import import_compounds


@pytest_asyncio.fixture
async def session_factory(tmp_path: Path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'q04.db'}")
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield factory
    finally:
        await engine.dispose()


@pytest_asyncio.fixture
async def seeded(session_factory) -> tuple[User, Project]:
    async with session_factory() as session:
        user = User(
            email="q04@example.test",
            password_hash="hashed",
            display_name="q04",
            role=UserRole.USER.value,
            status=UserStatus.ACTIVE.value,
        )
        session.add(user)
        await session.flush()
        organization = Organization(name="Q04 Lab", slug="q04-lab")
        session.add(organization)
        await session.flush()
        project = Project(
            name="Q04 Project",
            organization_id=organization.id,
            created_by=user.id,
        )
        session.add(project)
        await session.commit()
        return user, project


@pytest.mark.asyncio
async def test_health_probe_stays_responsive_during_slow_compound_import(
    session_factory,
    seeded: tuple[User, Project],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user, project = seeded
    import_session: AsyncSession = session_factory()

    original_describe = domain_compounds.describe_smiles

    def slow_describe(smiles: str):
        # 模拟 RDKit 在单条大分子上的长耗时（2 秒足够超过健康检查阈值）。
        time.sleep(2.0)
        return original_describe(smiles)

    monkeypatch.setattr(domain_compounds, "describe_smiles", slow_describe)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            import_task = asyncio.create_task(
                import_compounds(
                    import_session,
                    project=project,
                    user=user,
                    content=b"smiles,name\nCCO,ethanol\n",
                    filename="molecules.csv",
                )
            )

            # 慢计算若占着事件循环，这个 0.2 秒的 sleep 会被拖到 2 秒。
            sleep_started = time.perf_counter()
            await asyncio.sleep(0.2)
            sleep_elapsed = time.perf_counter() - sleep_started
            assert sleep_elapsed < 1.0, (
                f"导入阻塞了事件循环：asyncio.sleep(0.2) 实际耗时 {sleep_elapsed:.2f}s"
            )

            health_started = time.perf_counter()
            response = await client.get("/api/v1/system/health")
            health_elapsed = time.perf_counter() - health_started

            assert response.status_code == 200
            assert health_elapsed < 1.0, (
                f"慢导入期间 /system/health 耗时 {health_elapsed:.2f}s"
            )

            outcome = await import_task
            await import_session.commit()
            assert outcome.success == 1
    finally:
        app.dependency_overrides.clear()
        await import_session.close()
