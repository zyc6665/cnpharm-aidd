"""工具版本示例（#312 B 批）服务层测试。

覆盖：参数校验、同版本重名、槽位校验、可用性判定、apply 复制归属、
删除回收，以及文件删除/过期清理的引用守卫。
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import app.files.storage_path as storage_path_module  # noqa: E402
from app.common.exceptions import (  # noqa: E402
    ConflictException,
    ValidationException,
)
from app.config import settings  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.files.lifecycle_manager import collect_file_reference_sources  # noqa: E402
from app.models.files import File as FileModel  # noqa: E402
from app.models.tool_example_inputs import ToolExampleInput  # noqa: E402
from app.models.tools import Tool, ToolVersion  # noqa: E402
from app.models.users import User  # noqa: E402
from app.services import tool_example_inputs as service  # noqa: E402
from app.services.run_input_validation import require_existing_file_id  # noqa: E402
from app.storage.factory import get_storage_backend  # noqa: E402


MANIFEST = {
    "api_version": "aidd.platform/tool-package",
    "kind": "ToolPackage",
    "metadata": {"slug": "example-tool", "name": "Example Tool", "version": "1.0.0"},
    "artifacts": {
        "inputs": [
            {"name": "protein_pdb", "type": "protein_structure@1", "required": True},
            {"name": "ligand_sdf", "type": "ligand_structure@1", "required": False},
        ],
        "outputs": [],
    },
    "parameters_schema": {
        "type": "object",
        "properties": {"ph": {"type": "number"}},
        "additionalProperties": False,
    },
}


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    storage_root = tmp_path / "storage"
    # 固定本地后端：外部导出 STORAGE_BACKEND=minio 时，_local_path() 会返回 None，
    # 存储缺失用例就无法在临时目录里删对象（单元测试必须与真实存储隔离）。
    monkeypatch.setattr(settings, "STORAGE_BACKEND", "local")
    monkeypatch.setattr(storage_path_module, "STORAGE_PATH", storage_root)
    monkeypatch.setattr(settings, "STORAGE_PATH", str(storage_root))
    get_storage_backend.cache_clear()
    yield
    get_storage_backend.cache_clear()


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


async def _create_tool(db_session: AsyncSession) -> tuple[User, Tool, ToolVersion]:
    owner = User(
        email="owner@example.com",
        password_hash="hashed-password",
        username="owner",
    )
    db_session.add(owner)
    await db_session.flush()
    tool = Tool(owner_id=owner.id, name="Example Tool", slug="example-tool")
    db_session.add(tool)
    await db_session.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="1.0.0",
        config={"type": "k8s_job", "tool_package_manifest": MANIFEST},
    )
    db_session.add(version)
    await db_session.flush()
    tool.current_version_id = version.id
    await db_session.flush()
    await db_session.refresh(tool)
    return owner, tool, version


@pytest.mark.asyncio
async def test_create_example_validates_params_and_name(db_session: AsyncSession) -> None:
    owner, tool, version = await _create_tool(db_session)

    with pytest.raises(ValidationException):
        await service.create_example(
            db_session,
            tool,
            version,
            name="default",
            description=None,
            params={"unknown": 1},
            created_by=owner.id,
        )

    await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    with pytest.raises(ConflictException):
        await service.create_example(
            db_session,
            tool,
            version,
            name="default",
            description=None,
            params={"ph": 7.4},
            created_by=owner.id,
        )


@pytest.mark.asyncio
async def test_upload_rejects_unknown_field_and_makes_example_usable(
    db_session: AsyncSession,
) -> None:
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )

    with pytest.raises(ValidationException):
        await service.upload_example_file(
            db_session,
            tool,
            version,
            example,
            field="not_a_slot",
            filename="x.pdb",
            content_type="chemical/x-pdb",
            content=b"ATOM",
        )

    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    example = upload.example
    await db_session.flush()

    assert await service.example_is_usable(db_session, tool, example, version)
    response = await service.build_storage_example_response(db_session, example)
    assert response.name == "default"
    assert response.params == {"ph": 7.4}
    assert [item.field for item in response.input_files] == ["protein_pdb"]
    assert response.input_files[0].exists is True
    assert response.input_files[0].filename == "protein.pdb"


@pytest.mark.asyncio
async def test_apply_copies_example_file_to_user(db_session: AsyncSession) -> None:
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    example = upload.example
    await db_session.flush()

    payload = await service.apply_storage_example(db_session, owner, tool, example)
    copied = await db_session.get(FileModel, payload.files["protein_pdb"].id)
    assert copied is not None
    assert copied.owner_id == owner.id
    assert copied.filename == "protein.pdb"
    assert copied.sha256 == example.files[0]["sha256"]


@pytest.mark.asyncio
async def test_delete_example_removes_files_and_reference_guard(
    db_session: AsyncSession,
) -> None:
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    example = upload.example
    await db_session.flush()
    file_id = example.files[0]["file_id"]

    sources = await collect_file_reference_sources(db_session, [file_id])
    assert "ToolExampleInput" in sources[file_id]

    await service.delete_example(db_session, example)
    await db_session.flush()

    retired = await db_session.get(FileModel, file_id)
    assert retired is not None
    assert retired.deleted_at is not None
    # 退役后必须解除 permanent，否则生命周期任务会先判 permanent 跳过，永不回收。
    assert retired.is_permanent is False
    remaining = (
        await db_session.execute(
            select(ToolExampleInput).where(ToolExampleInput.id == example.id)
        )
    ).scalar_one_or_none()
    assert remaining is None


@pytest.mark.asyncio
async def test_example_original_cannot_be_bound_as_task_input(
    db_session: AsyncSession,
) -> None:
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    original_id = upload.example.files[0]["file_id"]

    with pytest.raises(ValidationException):
        await require_existing_file_id(
            db_session, file_id=original_id, project_id=None
        )

    applied = await service.apply_storage_example(db_session, owner, tool, upload.example)
    copied_id = applied.files["protein_pdb"].id
    await require_existing_file_id(db_session, file_id=copied_id, project_id=None)


@pytest.mark.asyncio
async def test_params_follow_version_config_schema_over_manifest(
    db_session: AsyncSession,
) -> None:
    owner, tool, version = await _create_tool(db_session)
    # 任务侧以 config.parameters_schema 为准（含严格空 schema）。
    version.config = {
        "type": "k8s_job",
        "tool_package_manifest": MANIFEST,
        "parameters_schema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    }
    await db_session.flush()

    with pytest.raises(ValidationException):
        await service.create_example(
            db_session,
            tool,
            version,
            name="default",
            description=None,
            params={"ph": 7.4},
            created_by=owner.id,
        )


@pytest.mark.asyncio
async def test_purge_retired_files_removes_unreferenced_row(
    db_session: AsyncSession,
) -> None:
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    file_id = upload.created_file_id
    retired = await service.delete_example(db_session, upload.example)
    await db_session.commit()

    await service.purge_retired_files(db_session, retired)
    db_session.expire_all()
    assert await db_session.get(FileModel, file_id) is None


@pytest.mark.asyncio
async def test_relative_local_storage_path_roundtrip(
    db_session: AsyncSession,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """默认 `./storage/uploads` 相对路径不能被本地后端二次拼接。"""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(storage_path_module, "STORAGE_PATH", Path("storage/uploads"))
    monkeypatch.setattr(settings, "STORAGE_PATH", "storage/uploads")

    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="default",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    example = upload.example

    response = await service.build_storage_example_response(db_session, example)
    assert response.input_files[0].exists is True

    applied = await service.apply_storage_example(db_session, owner, tool, example)
    copied = await db_session.get(FileModel, applied.files["protein_pdb"].id)
    assert copied is not None
    assert Path(copied.storage_path).is_file()


@pytest.mark.asyncio
async def test_pure_parameter_example_is_usable(db_session: AsyncSession) -> None:
    """契约里没有必填文件槽位时，只配参数的示例也应可用（#404）。"""
    owner, tool, version = await _create_tool(db_session)
    version.config = {
        "type": "k8s_job",
        "tool_package_manifest": {
            "api_version": "aidd.platform/tool-package",
            "kind": "ToolPackage",
            "metadata": {"slug": "example-tool", "name": "Example Tool", "version": "1.0.0"},
            "artifacts": {"inputs": [], "outputs": []},
            "parameters_schema": {
                "type": "object",
                "properties": {"ph": {"type": "number"}},
                "additionalProperties": False,
            },
        },
    }
    await db_session.flush()
    await db_session.refresh(version)

    example = await service.create_example(
        db_session,
        tool,
        version,
        name="params-only",
        description=None,
        params={"ph": 7.0},
        created_by=owner.id,
    )

    assert await service.example_is_usable(db_session, tool, example, version) is True


@pytest.mark.asyncio
async def test_example_is_usable_checks_storage(db_session: AsyncSession) -> None:
    """存储里的文件被删后应判不可用；check_storage=False 只做轻量预筛（#404 P3-1）。"""
    owner, tool, version = await _create_tool(db_session)
    example = await service.create_example(
        db_session,
        tool,
        version,
        name="storage-check",
        description=None,
        params={"ph": 7.4},
        created_by=owner.id,
    )
    upload = await service.upload_example_file(
        db_session,
        tool,
        version,
        example,
        field="protein_pdb",
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        content=b"ATOM      1  N   ALA A   1\n",
    )
    example = upload.example
    file_id = service.example_files(example)[0]["file_id"]
    record = await db_session.get(FileModel, file_id)
    assert record is not None
    local_path = service._local_path(record)
    assert local_path is not None
    await asyncio.to_thread(local_path.unlink)

    assert await service.example_is_usable(db_session, tool, example, version) is False
    assert (
        await service.example_is_usable(
            db_session, tool, example, version, check_storage=False
        )
        is True
    )
