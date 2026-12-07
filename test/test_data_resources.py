"""专业数据资源目录测试（DATA-04-1 ~ DATA-04-4 / H-02 / D-06）。

覆盖：

* 资源 CRUD、分页筛选、软删除与可见性隔离；
* ``resource_code`` 唯一冲突返回 409（驱动原始异常分类）；
* 乐观锁 ``version`` 冲突返回 409；
* 资源关联绑定/重复/解绑与项目写权限；
* 达梦 8 异步会话适配器（``Dm8AsyncSessionAdapter``）上的完整往返；
* Alembic 迁移 ``upgrade head`` -> ``downgrade 20261202_01`` -> ``upgrade head``。
"""

from __future__ import annotations

import os
import sqlite3
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from fastapi import Header, HTTPException
from sqlalchemy import create_engine, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool, StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.auth.dependencies import get_current_user  # noqa: E402
from app.common.exceptions import NotFoundException  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.dm8_async import (  # noqa: E402
    Dm8AsyncEngineAdapter,
    Dm8AsyncSessionAdapter,
)
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.data_resources import DataResource, DataResourceRef  # noqa: E402
from app.models.projects import Organization, Project, ProjectMember  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402
from app.schemas.data_resources import (  # noqa: E402
    DataResourceCreate,
    DataResourceRefCreate,
    DataResourceUpdate,
)
from app.services import data_resources as resources_service  # noqa: E402

OWNER = "owner"
VIEWER = "viewer"
OUTSIDER = "outsider"
ADMIN = "admin"

ALEMBIC_TIMEOUT_SECONDS = int(os.getenv("AIDD_ALEMBIC_TEST_TIMEOUT_SECONDS", "600"))


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with session_factory() as session:
        await session.execute(text("PRAGMA foreign_keys=ON"))
        yield session
    await engine.dispose()


async def _create_user(
    db: AsyncSession, email: str, *, role: str = UserRole.USER.value
) -> User:
    user = User(
        email=email,
        password_hash="hashed-password",
        display_name=email.split("@")[0],
        role=role,
        status=UserStatus.ACTIVE.value,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@pytest_asyncio.fixture
async def users(db_session: AsyncSession) -> dict[str, User]:
    return {
        OWNER: await _create_user(db_session, "owner@example.com"),
        VIEWER: await _create_user(db_session, "viewer@example.com"),
        OUTSIDER: await _create_user(db_session, "outsider@example.com"),
        ADMIN: await _create_user(
            db_session, "admin@example.com", role=UserRole.ADMIN.value
        ),
    }


@pytest_asyncio.fixture
async def project(db_session: AsyncSession, users: dict[str, User]) -> Project:
    organization = Organization(name="Data Lab", slug="data-lab")
    db_session.add(organization)
    await db_session.flush()
    project = Project(
        organization_id=organization.id,
        created_by=users[OWNER].id,
        name="Data catalog program",
        status="active",
    )
    db_session.add(project)
    await db_session.flush()
    db_session.add(
        ProjectMember(project_id=project.id, user_id=users[OWNER].id, role="owner")
    )
    db_session.add(
        ProjectMember(project_id=project.id, user_id=users[VIEWER].id, role="viewer")
    )
    await db_session.commit()
    await db_session.refresh(project)
    return project


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, users: dict[str, User]):
    async def override_get_db():
        yield db_session

    async def override_get_current_user(
        authorization: str | None = Header(default=None),
    ) -> User:
        token = (authorization or "").removeprefix("Bearer ")
        if token in users:
            # 真实请求每次都会从库里重新加载用户；这里同步刷新，避免上一个
            # 请求触发的 rollback 把 ORM 实例置为 expired 后在异步上下文里
            # 懒加载属性（MissingGreenlet）。
            await db_session.refresh(users[token])
            return users[token]
        raise HTTPException(status_code=401, detail="未提供认证凭证")

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_get_current_user
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client
    app.dependency_overrides.clear()


def _headers(user: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {user}"}


async def _create_resource(client, user: str, **overrides):
    payload = {
        "resource_code": "CHEMBL-COMPOUNDS",
        "resource_name": "ChEMBL 化合物库",
        "resource_type": "COMPOUND_LIB",
        "source_org": "EMBL-EBI",
    }
    payload.update(overrides)
    return await client.post(
        "/api/v1/resources", json=payload, headers=_headers(user)
    )


# ---------------------------------------------------------------------------
# CRUD / filters
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_resource_crud_round_trip(api_client, users) -> None:
    created = await _create_resource(api_client, OWNER)
    assert created.status_code == 200
    resource = created.json()["data"]
    assert resource["resource_id"].startswith("res_")
    assert resource["update_status"] == "CURRENT"
    assert resource["visibility"] == "PLATFORM"
    assert resource["status"] == "ACTIVE"
    assert resource["version"] == 1
    assert resource["created_at"].endswith("Z")
    resource_id = resource["resource_id"]

    listed = await api_client.get("/api/v1/resources", headers=_headers(OWNER))
    assert listed.status_code == 200
    assert listed.json()["data"]["total"] == 1
    assert listed.json()["data"]["items"][0]["resource_code"] == "CHEMBL-COMPOUNDS"

    detail = await api_client.get(
        f"/api/v1/resources/{resource_id}", headers=_headers(VIEWER)
    )
    assert detail.status_code == 200
    assert detail.json()["data"]["source_org"] == "EMBL-EBI"

    updated = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 1, "resource_name": "ChEMBL 化合物库 v2"},
        headers=_headers(OWNER),
    )
    assert updated.status_code == 200
    assert updated.json()["data"]["resource_name"] == "ChEMBL 化合物库 v2"
    assert updated.json()["data"]["version"] == 2

    deleted = await api_client.delete(
        f"/api/v1/resources/{resource_id}", headers=_headers(OWNER)
    )
    assert deleted.status_code == 200
    assert deleted.json()["data"]["resource_id"] == resource_id

    missing = await api_client.get(
        f"/api/v1/resources/{resource_id}", headers=_headers(OWNER)
    )
    assert missing.status_code == 404

    listed_after = await api_client.get("/api/v1/resources", headers=_headers(OWNER))
    assert listed_after.json()["data"]["total"] == 0


@pytest.mark.asyncio
async def test_resource_list_filters(api_client, users) -> None:
    await _create_resource(api_client, OWNER)
    await _create_resource(
        api_client,
        OWNER,
        resource_code="UNIPROT",
        resource_name="UniProt 蛋白库",
        resource_type="PROTEIN_DB",
        update_status="UPDATING",
        visibility="PRIVATE",
    )

    by_type = await api_client.get(
        "/api/v1/resources?resource_type=PROTEIN_DB", headers=_headers(OWNER)
    )
    assert by_type.json()["data"]["total"] == 1
    assert by_type.json()["data"]["items"][0]["resource_code"] == "UNIPROT"

    by_keyword = await api_client.get(
        "/api/v1/resources?keyword=ChEMBL", headers=_headers(OWNER)
    )
    assert by_keyword.json()["data"]["total"] == 1

    by_update = await api_client.get(
        "/api/v1/resources?update_status=UPDATING", headers=_headers(OWNER)
    )
    assert by_update.json()["data"]["total"] == 1

    by_visibility = await api_client.get(
        "/api/v1/resources?visibility=PRIVATE", headers=_headers(OWNER)
    )
    assert by_visibility.json()["data"]["total"] == 1


@pytest.mark.asyncio
async def test_duplicate_resource_code_returns_409(api_client, users) -> None:
    first = await _create_resource(api_client, OWNER)
    assert first.status_code == 200

    duplicate = await _create_resource(api_client, OWNER)
    assert duplicate.status_code == 409
    body = duplicate.json()
    assert body["message"] == "资源编码已存在"
    assert body["detail"]["resource_code"] == "CHEMBL-COMPOUNDS"


@pytest.mark.asyncio
async def test_optimistic_lock_conflict_returns_409(api_client, users) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]

    stale = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 99, "resource_name": "并发修改"},
        headers=_headers(OWNER),
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["current_version"] == 1

    first_update = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 1, "resource_name": "第一次更新"},
        headers=_headers(OWNER),
    )
    assert first_update.status_code == 200
    assert first_update.json()["data"]["version"] == 2

    second_update = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 1, "resource_name": "复用旧版本"},
        headers=_headers(OWNER),
    )
    assert second_update.status_code == 409
    assert second_update.json()["detail"]["current_version"] == 2


@pytest.mark.asyncio
async def test_soft_delete_keeps_code_unique(api_client, users) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]
    await api_client.delete(f"/api/v1/resources/{resource_id}", headers=_headers(OWNER))

    recreate = await _create_resource(api_client, OWNER)
    # 附件2 的唯一索引跨软删除行生效：编码不可复用。
    assert recreate.status_code == 409


@pytest.mark.asyncio
async def test_non_creator_cannot_update_or_delete(api_client, users) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]

    denied_update = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 1, "resource_name": "viewer 改名"},
        headers=_headers(VIEWER),
    )
    assert denied_update.status_code == 403

    denied_delete = await api_client.delete(
        f"/api/v1/resources/{resource_id}", headers=_headers(VIEWER)
    )
    assert denied_delete.status_code == 403

    admin_update = await api_client.patch(
        f"/api/v1/resources/{resource_id}",
        json={"version": 1, "resource_name": "admin 改名"},
        headers=_headers(ADMIN),
    )
    assert admin_update.status_code == 200


# ---------------------------------------------------------------------------
# Visibility / project RBAC
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_visibility_isolation_and_project_resources(
    api_client, users, project: Project
) -> None:
    platform = await _create_resource(api_client, OWNER)
    private = await _create_resource(
        api_client,
        OWNER,
        resource_code="INTERNAL-LIB",
        resource_name="内部私有库",
        visibility="PRIVATE",
    )
    platform_id = platform.json()["data"]["resource_id"]
    private_id = private.json()["data"]["resource_id"]

    outsider_list = await api_client.get(
        "/api/v1/resources", headers=_headers(OUTSIDER)
    )
    codes = {item["resource_code"] for item in outsider_list.json()["data"]["items"]}
    assert "CHEMBL-COMPOUNDS" in codes
    assert "INTERNAL-LIB" not in codes

    outsider_private = await api_client.get(
        f"/api/v1/resources/{private_id}", headers=_headers(OUTSIDER)
    )
    assert outsider_private.status_code == 404

    admin_private = await api_client.get(
        f"/api/v1/resources/{private_id}", headers=_headers(ADMIN)
    )
    assert admin_private.status_code == 200

    bound = await api_client.post(
        f"/api/v1/resources/{platform_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id},
        headers=_headers(OWNER),
    )
    assert bound.status_code == 200

    owner_resources = await api_client.get(
        f"/api/v1/projects/{project.id}/resources", headers=_headers(OWNER)
    )
    assert owner_resources.status_code == 200
    assert owner_resources.json()["data"]["total"] == 1

    viewer_resources = await api_client.get(
        f"/api/v1/projects/{project.id}/resources", headers=_headers(VIEWER)
    )
    assert viewer_resources.status_code == 200

    outsider_resources = await api_client.get(
        f"/api/v1/projects/{project.id}/resources", headers=_headers(OUTSIDER)
    )
    assert outsider_resources.status_code == 404

    admin_resources = await api_client.get(
        f"/api/v1/projects/{project.id}/resources", headers=_headers(ADMIN)
    )
    assert admin_resources.status_code == 200
    assert admin_resources.json()["data"]["total"] == 1


@pytest.mark.asyncio
async def test_ref_bind_duplicate_unbind(api_client, users, project: Project) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]

    bound = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id, "usage_note": "项目主数据源"},
        headers=_headers(OWNER),
    )
    assert bound.status_code == 200
    ref = bound.json()["data"]
    assert ref["resource_ref_id"].startswith("ref_")
    assert ref["project_id"] == project.id

    duplicate = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id},
        headers=_headers(OWNER),
    )
    assert duplicate.status_code == 409

    owner_refs = await api_client.get(
        f"/api/v1/resources/{resource_id}/refs", headers=_headers(OWNER)
    )
    assert [item["resource_ref_id"] for item in owner_refs.json()["data"]] == [
        ref["resource_ref_id"]
    ]

    # 资源本身是 PLATFORM（outsider 可见），但 project 关联对非成员隐藏。
    outsider_refs = await api_client.get(
        f"/api/v1/resources/{resource_id}/refs", headers=_headers(OUTSIDER)
    )
    assert outsider_refs.status_code == 200
    assert outsider_refs.json()["data"] == []

    unbound = await api_client.delete(
        f"/api/v1/resources/{resource_id}/refs/{ref['resource_ref_id']}",
        headers=_headers(OWNER),
    )
    assert unbound.status_code == 200

    repeated = await api_client.delete(
        f"/api/v1/resources/{resource_id}/refs/{ref['resource_ref_id']}",
        headers=_headers(OWNER),
    )
    assert repeated.status_code == 404

    empty = await api_client.get(
        f"/api/v1/resources/{resource_id}/refs", headers=_headers(OWNER)
    )
    assert empty.json()["data"] == []


@pytest.mark.asyncio
async def test_ref_requires_project_write_role(
    api_client, users, project: Project
) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]

    viewer_denied = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id},
        headers=_headers(VIEWER),
    )
    assert viewer_denied.status_code == 403

    outsider_denied = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id},
        headers=_headers(OUTSIDER),
    )
    assert outsider_denied.status_code == 404

    owner_allowed = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "PROJECT", "ref_id": project.id},
        headers=_headers(OWNER),
    )
    assert owner_allowed.status_code == 200


@pytest.mark.asyncio
async def test_non_project_ref_requires_project_id(api_client, users) -> None:
    created = await _create_resource(api_client, OWNER)
    resource_id = created.json()["data"]["resource_id"]

    invalid = await api_client.post(
        f"/api/v1/resources/{resource_id}/refs",
        json={"ref_type": "TARGET", "ref_id": "target-1"},
        headers=_headers(OWNER),
    )
    assert invalid.status_code == 422


# ---------------------------------------------------------------------------
# DM8 async session adapter round-trip
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_dm8_async_session_adapter_resource_round_trip(tmp_path: Path) -> None:
    db_path = tmp_path / "dm8_resources.db"
    sync_engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": True},
        poolclass=NullPool,
    )
    Base.metadata.create_all(
        sync_engine,
        tables=[
            Organization.__table__,
            User.__table__,
            Project.__table__,
            ProjectMember.__table__,
            DataResource.__table__,
            DataResourceRef.__table__,
        ],
    )
    adapter = Dm8AsyncEngineAdapter(sync_engine)
    session_factory = async_sessionmaker(
        adapter,
        class_=Dm8AsyncSessionAdapter,
        expire_on_commit=False,
        autoflush=False,
    )
    owner = SimpleNamespace(id=OWNER, role=UserRole.USER.value)
    try:
        async with session_factory() as session:
            organization = Organization(name="DM8 Lab", slug="dm8-lab")
            session.add(organization)
            await session.flush()
            project = Project(
                organization_id=organization.id,
                created_by=OWNER,
                name="DM8 catalog program",
                status="active",
            )
            session.add(project)
            await session.flush()
            session.add(
                ProjectMember(
                    project_id=project.id, user_id=OWNER, role="owner"
                )
            )
            await session.commit()

            resource = await resources_service.create_resource(
                session,
                data=DataResourceCreate(
                    resource_code="DM8-LIB",
                    resource_name="DM8 验证资源",
                    resource_type="COMPOUND_LIB",
                    description="达梦适配器往返",
                ),
                user=owner,
            )
            assert resource.resource_id.startswith("res_")

            loaded = await resources_service.load_resource(
                session, resource.resource_id, user=owner
            )
            assert loaded.resource_code == "DM8-LIB"

            first, total = await resources_service.list_resources(
                session, user=owner
            )
            assert total == 1
            assert first[0].resource_id == resource.resource_id

            updated = await resources_service.update_resource(
                session,
                resource_id=resource.resource_id,
                data=DataResourceUpdate(
                    version=1, resource_name="DM8 验证资源（更新）"
                ),
                user=owner,
            )
            assert updated.version == 2

            ref = await resources_service.create_ref(
                session,
                resource_id=resource.resource_id,
                data=DataResourceRefCreate(
                    ref_type="PROJECT", ref_id=project.id
                ),
                user=owner,
            )
            refs = await resources_service.list_refs(
                session, resource_id=resource.resource_id, user=owner
            )
            assert [item.resource_ref_id for item in refs] == [ref.resource_ref_id]

            await resources_service.soft_delete_resource(
                session, resource_id=resource.resource_id, user=owner
            )
            with pytest.raises(NotFoundException):
                await resources_service.load_resource(
                    session, resource.resource_id, user=owner
                )
    finally:
        await adapter.dispose()


# ---------------------------------------------------------------------------
# Alembic migration
# ---------------------------------------------------------------------------


def _run_alembic(args: list[str], *, env: dict[str, str]):
    return subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "../alembic.ini", *args],
        cwd=BACKEND_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=ALEMBIC_TIMEOUT_SECONDS,
    )


def test_data_resource_migration_upgrade_downgrade(tmp_path: Path) -> None:
    db_path = tmp_path / "data_resources_migration.db"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"

    upgrade = _run_alembic(["upgrade", "head"], env=env)
    assert upgrade.returncode == 0, upgrade.stderr or upgrade.stdout

    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        version = conn.execute("SELECT version_num FROM alembic_version").fetchone()
        indexes = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index'"
            )
        }

    assert {"data_resource", "data_resource_ref"}.issubset(tables)
    assert version is not None and version[0] == "20261207_01"
    assert {
        "idx_data_resource_resource_code",
        "idx_data_resource_resource_type_status",
        "idx_data_resource_resource_name",
        "ix_data_resource_ref_project_id",
        "ix_data_resource_ref_ref_type_ref_id",
    }.issubset(indexes)

    downgrade = _run_alembic(["downgrade", "20261202_01"], env=env)
    assert downgrade.returncode == 0, downgrade.stderr or downgrade.stdout

    with sqlite3.connect(db_path) as conn:
        tables_after_downgrade = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
    assert "data_resource" not in tables_after_downgrade
    assert "data_resource_ref" not in tables_after_downgrade

    upgrade_again = _run_alembic(["upgrade", "head"], env=env)
    assert upgrade_again.returncode == 0, upgrade_again.stderr or upgrade_again.stdout

    with sqlite3.connect(db_path) as conn:
        version_again = conn.execute(
            "SELECT version_num FROM alembic_version"
        ).fetchone()
    assert version_again is not None and version_again[0] == "20261207_01"
