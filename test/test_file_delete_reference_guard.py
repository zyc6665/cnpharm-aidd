"""文件删除的引用守卫与删除顺序测试（Q-01）。

回归背景：``DELETE /files/{id}`` 原先先 ``delete_stored_content`` 再删数据库行。
一旦数据库删除失败，行还在、字节已丢，产物/任务指向一个空壳；批量删除也不看
``ArtifactVersionFile`` / ``TaskInput.file_ids`` / ``TaskOutput.file_ids`` 引用。

本文件锁定修复后的契约：

* 仍被产物版本或任务引用的文件 → 409，且对象字节原样保留；
* 正常删除 → 数据库行消失、对象清理、重复删除 404；
* 批量删除中被引用的文件记入 ``failed_ids``，其余照常删除，不留悬空对象。
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from fastapi import Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.auth.dependencies import get_current_user
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.artifacts import Artifact, ArtifactVersion, ArtifactVersionFile
from app.models.files import File as FileModel, FileSourceType
from app.models.projects import Organization, Project, ProjectMember
from app.models.tasks import TaskInput
from app.models.users import User, UserRole, UserStatus


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(
        engine, expire_on_commit=False, autoflush=False
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with session_factory() as session:
        yield session
    await engine.dispose()


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession) -> User:
    user = User(
        email="delete-owner@example.test",
        password_hash="hashed",
        display_name="owner",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    db_session.add(user)
    await db_session.commit()
    return user


@pytest_asyncio.fixture
async def project(db_session: AsyncSession, owner: User) -> Project:
    organization = Organization(name="Delete Lab", slug="delete-lab")
    db_session.add(organization)
    await db_session.flush()
    project = Project(
        name="Delete Project",
        organization_id=organization.id,
        created_by=owner.id,
    )
    db_session.add(project)
    await db_session.flush()
    db_session.add(
        ProjectMember(project_id=project.id, user_id=owner.id, role="owner")
    )
    await db_session.commit()
    return project


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, owner: User):
    async def override_get_db():
        yield db_session

    async def override_get_current_user(
        authorization: str | None = Header(default=None),
    ) -> User:
        if authorization == "Bearer owner-token":
            return owner
        raise HTTPException(status_code=401, detail="未提供认证凭证")

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            yield client
    finally:
        app.dependency_overrides.clear()


async def _seed_file(
    db: AsyncSession,
    tmp_path: Path,
    project: Project,
    owner: User,
    *,
    name: str,
) -> tuple[FileModel, Path]:
    blob = tmp_path / f"{name}.blob"
    blob.write_bytes(b"payload-" + name.encode())
    record = FileModel(
        owner_id=owner.id,
        project_id=project.id,
        filename=f"{name}.sdf",
        content_type="chemical/x-sdf",
        size_bytes=blob.stat().st_size,
        sha256=hashlib.sha256(name.encode()).hexdigest(),
        source_type=FileSourceType.UPLOAD.value,
        storage_backend="local",
        storage_path=str(blob),
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return record, blob


async def _seed_artifact_reference(
    db: AsyncSession, project: Project, owner: User, file: FileModel
) -> ArtifactVersionFile:
    artifact = Artifact(
        project_id=project.id,
        created_by=owner.id,
        artifact_type="dataset",
        semantic_type="dataset",
        name="delete-guard-artifact",
    )
    db.add(artifact)
    await db.flush()
    version = ArtifactVersion(
        artifact_id=artifact.id,
        created_by=owner.id,
        version=1,
        filename="delete-guard.csv",
        size_bytes=file.size_bytes,
        sha256=file.sha256,
        storage_key=file.storage_path,
        status="available",
    )
    db.add(version)
    await db.flush()
    link = ArtifactVersionFile(
        artifact_version_id=version.id,
        role="primary",
        file_id=file.id,
        is_primary=True,
    )
    db.add(link)
    await db.commit()
    return link


@pytest.mark.asyncio
async def test_delete_referenced_by_artifact_version_returns_409_and_keeps_object(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    project: Project,
    owner: User,
    tmp_path: Path,
) -> None:
    record, blob = await _seed_file(
        db_session, tmp_path, project, owner, name="artifact-referenced"
    )
    await _seed_artifact_reference(db_session, project, owner, record)

    response = await api_client.delete(
        f"/api/v1/files/{record.id}",
        headers={"Authorization": "Bearer owner-token"},
    )

    assert response.status_code == 409
    assert "引用" in response.json()["message"]
    assert blob.exists(), "被引用的文件绝不能在拒绝删除前先清掉对象"
    retained = await db_session.get(FileModel, record.id)
    assert retained is not None
    assert retained.deleted_at is None


@pytest.mark.asyncio
async def test_delete_referenced_by_task_input_returns_409(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    project: Project,
    owner: User,
    tmp_path: Path,
) -> None:
    record, blob = await _seed_file(
        db_session, tmp_path, project, owner, name="task-referenced"
    )
    db_session.add(TaskInput(task_id="task-1", params={}, file_ids=[record.id]))
    await db_session.commit()

    response = await api_client.delete(
        f"/api/v1/files/{record.id}",
        headers={"Authorization": "Bearer owner-token"},
    )

    assert response.status_code == 409
    assert "TaskInput" in response.json()["detail"]["reference_sources"]
    assert blob.exists()


@pytest.mark.asyncio
async def test_delete_unreferenced_file_removes_row_and_object_then_404(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    project: Project,
    owner: User,
    tmp_path: Path,
) -> None:
    record, blob = await _seed_file(
        db_session, tmp_path, project, owner, name="plain-delete"
    )

    response = await api_client.delete(
        f"/api/v1/files/{record.id}",
        headers={"Authorization": "Bearer owner-token"},
    )

    assert response.status_code == 200
    assert not blob.exists(), "正常删除必须清掉对象字节"
    assert await db_session.get(FileModel, record.id) is None

    # 重复删除：行已经不存在，返回 404（而不是幂等 200）。
    again = await api_client.delete(
        f"/api/v1/files/{record.id}",
        headers={"Authorization": "Bearer owner-token"},
    )
    assert again.status_code == 404


@pytest.mark.asyncio
async def test_batch_delete_skips_referenced_and_removes_the_rest(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    project: Project,
    owner: User,
    tmp_path: Path,
) -> None:
    referenced, referenced_blob = await _seed_file(
        db_session, tmp_path, project, owner, name="batch-referenced"
    )
    await _seed_artifact_reference(db_session, project, owner, referenced)
    first, first_blob = await _seed_file(
        db_session, tmp_path, project, owner, name="batch-ok-1"
    )
    second, second_blob = await _seed_file(
        db_session, tmp_path, project, owner, name="batch-ok-2"
    )

    response = await api_client.post(
        "/api/v1/files/batch-delete",
        headers={"Authorization": "Bearer owner-token"},
        json=[referenced.id, first.id, second.id],
    )

    assert response.status_code == 200
    payload = response.json()["data"]
    assert payload["deleted_count"] == 2
    assert payload["failed_ids"] == [referenced.id]

    # 被引用者原样保留（行 + 对象），其余行与对象都消失，不留悬空对象。
    assert referenced_blob.exists()
    assert await db_session.get(FileModel, referenced.id) is not None
    assert not first_blob.exists() and not second_blob.exists()
    assert await db_session.get(FileModel, first.id) is None
    assert await db_session.get(FileModel, second.id) is None


@pytest.mark.asyncio
async def test_batch_delete_reports_missing_ids_as_failed(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    project: Project,
    owner: User,
    tmp_path: Path,
) -> None:
    record, blob = await _seed_file(
        db_session, tmp_path, project, owner, name="batch-existing"
    )

    response = await api_client.post(
        "/api/v1/files/batch-delete",
        headers={"Authorization": "Bearer owner-token"},
        json=[record.id, "missing-file-id"],
    )

    assert response.status_code == 200
    payload = response.json()["data"]
    assert payload["deleted_count"] == 1
    assert payload["failed_ids"] == ["missing-file-id"]
    assert not blob.exists()
    assert (await db_session.scalars(select(FileModel))).all() == []
