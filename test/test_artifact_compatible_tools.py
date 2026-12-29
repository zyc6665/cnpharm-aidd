"""Artifact compatible tool reverse lookup service tests."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload
from sqlalchemy.pool import StaticPool


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.base import Base  # noqa: E402
from app.models import (  # noqa: E402,F401
    Artifact,
    ArtifactVersion,
    ArtifactVersionFile,
    File,
    Organization,
    Project,
    User,
)
from app.models.artifacts import Artifact as ArtifactModel  # noqa: E402
from app.models.artifacts import ArtifactVersion as ArtifactVersionModel  # noqa: E402
from app.models.artifacts import ArtifactVersionFile as ArtifactVersionFileModel  # noqa: E402
from app.models.files import File as FileModel  # noqa: E402
from app.models.files import FileSourceType  # noqa: E402
from app.models.tools import Tool, ToolStatus, ToolVersion  # noqa: E402
from app.models.users import User as UserModel  # noqa: E402
from app.models.users import UserRole, UserStatus  # noqa: E402
from app.services.artifact_compatible_tools import (  # noqa: E402
    artifact_compatible_tools_data,
)


@pytest_asyncio.fixture
async def compatible_db() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with factory() as session:
        yield session
    await engine.dispose()


def _tool_config(inputs: list[dict]) -> dict:
    return {
        "type": "docker_image",
        "image": "registry.local/aidd/test-tool:1.0",
        "command": ["run"],
        "input_schema": {"type": "object", "properties": {}},
        "output_schema": {"type": "object", "properties": {}},
        "artifacts": {"inputs": inputs, "outputs": []},
    }


async def _seed_tool(
    db: AsyncSession,
    owner: UserModel,
    *,
    slug: str,
    name: str,
    inputs: list[dict],
    status: str = ToolStatus.PUBLISHED.value,
    is_public: bool = True,
    config: dict | None = None,
) -> Tool:
    tool = Tool(
        owner_id=owner.id,
        name=name,
        slug=slug,
        status=status,
        is_public=is_public,
    )
    db.add(tool)
    await db.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="1.0.0",
        config=config if config is not None else _tool_config(inputs),
    )
    db.add(version)
    await db.flush()
    tool.current_version_id = version.id
    await db.flush()
    return tool


async def _seed_version(
    db: AsyncSession,
    owner: UserModel,
    *,
    artifact_type: str,
    standard_type: str | None,
    standard_version: int | None,
    manifest_json: dict,
    roles: list[tuple[str, str]],
) -> tuple[ArtifactModel, ArtifactVersionModel]:
    artifact = ArtifactModel(
        project_id="project-1",
        created_by=owner.id,
        artifact_type=artifact_type,
        semantic_type=artifact_type,
        standard_type=standard_type,
        standard_version=standard_version,
        name=f"{artifact_type}-artifact",
    )
    db.add(artifact)
    await db.flush()
    version = ArtifactVersionModel(
        artifact_id=artifact.id,
        created_by=owner.id,
        version=1,
        filename=f"{artifact_type}.dat",
        content_type="application/octet-stream",
        size_bytes=4,
        sha256="a" * 64,
        storage_key=f"standard/{artifact_type}.dat",
        status="available",
        manifest_json=manifest_json,
    )
    db.add(version)
    await db.flush()
    for role, filename in roles:
        file_record = FileModel(
            project_id="project-1",
            owner_id=owner.id,
            filename=filename,
            content_type="chemical/x-pdb",
            size_bytes=4,
            sha256="b" * 64,
            storage_path=f"/tmp/{filename}",
            source_type=FileSourceType.TOOL_OUTPUT.value,
        )
        db.add(file_record)
        await db.flush()
        db.add(
            ArtifactVersionFileModel(
                artifact_version_id=version.id,
                role=role,
                file_id=file_record.id,
                is_primary=role == roles[0][0],
            )
        )
    artifact.latest_version_id = version.id
    await db.flush()
    return artifact, version


async def _load_version(db: AsyncSession, version_id: str) -> ArtifactVersionModel:
    return (
        await db.execute(
            select(ArtifactVersionModel)
            .options(
                selectinload(ArtifactVersionModel.artifact),
                selectinload(ArtifactVersionModel.files).selectinload(
                    ArtifactVersionFileModel.file
                ),
            )
            .where(ArtifactVersionModel.id == version_id)
        )
    ).scalar_one()


@pytest.mark.asyncio
async def test_compatible_tools_returns_ready_and_guided_statuses_for_matching_slots(
    compatible_db: AsyncSession,
) -> None:
    owner = UserModel(
        email="compatible-tools@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    compatible_db.add(owner)
    await compatible_db.flush()

    ready_tool = await _seed_tool(
        compatible_db,
        owner,
        slug="protein-viewer",
        name="Protein Viewer",
        inputs=[
            {
                "name": "protein",
                "type": "protein_structure@1",
                "readiness_policy": "allow_raw",
                "role_preferences": ["structure_file"],
            }
        ],
    )
    prep_tool = await _seed_tool(
        compatible_db,
        owner,
        slug="protein-prep-needed",
        name="Protein Prep Needed",
        inputs=[
            {
                "name": "protein",
                "type": "protein_structure@1",
                "readiness_policy": "require_prepared",
            }
        ],
    )
    ligand_tool = await _seed_tool(
        compatible_db,
        owner,
        slug="ligand-only",
        name="Ligand Only",
        inputs=[
            {
                "name": "ligand",
                "type": "ligand_structure@1",
                "readiness_policy": "prefer_3d_ligand",
            }
        ],
    )
    await _seed_tool(
        compatible_db,
        owner,
        slug="draft-protein",
        name="Draft Protein",
        status=ToolStatus.DRAFT.value,
        inputs=[
            {
                "name": "protein",
                "type": "protein_structure@1",
                "readiness_policy": "allow_raw",
            }
        ],
    )
    await _seed_tool(
        compatible_db,
        owner,
        slug="invalid-contract",
        name="Invalid Contract",
        inputs=[
            {
                "name": "protein",
                "type": "protein_structure@1",
                "readiness_policy": "allow_raw",
            }
        ],
        config={"type": "docker_image", "input_schema": {}, "output_schema": {}},
    )
    await _seed_tool(
        compatible_db,
        owner,
        slug="no-artifact-slots",
        name="No Artifact Slots",
        inputs=[],
    )
    await compatible_db.commit()

    artifact, version = await _seed_version(
        compatible_db,
        owner,
        artifact_type="protein_structure",
        standard_type="protein_structure",
        standard_version=1,
        manifest_json={"type": "protein_structure@1", "metadata": {"preparation_status": "raw"}},
        roles=[("structure_file", "protein.pdb")],
    )
    await compatible_db.commit()
    loaded_version = await _load_version(compatible_db, version.id)

    data = await artifact_compatible_tools_data(
        compatible_db, artifact=artifact, version=loaded_version
    )

    assert data["artifact_id"] == artifact.id
    assert data["version_id"] == version.id
    assert data["version"]["id"] == version.id
    assert [item["tool_slug"] for item in data["items"]] == [
        prep_tool.slug,
        ready_tool.slug,
    ]
    prep_item, ready_item = data["items"]
    assert ready_item == {
        "tool_id": ready_tool.id,
        "tool_slug": "protein-viewer",
        "tool_name": "Protein Viewer",
        "input_slot": "protein",
        "status": "ready",
        "reason": "",
        "suggested_tool_slug": None,
        "selected_role": "structure_file",
        "artifact_version_id": version.id,
    }
    assert prep_item["status"] == "needs_preparation"
    assert prep_item["suggested_tool_slug"] == "protein-preparation"
    assert prep_item["selected_role"] is None
    assert prep_item["artifact_version_id"] == version.id
    assert all(item["tool_slug"] != ligand_tool.slug for item in data["items"])


@pytest.mark.asyncio
async def test_compatible_tools_reports_needs_conversion_for_2d_ligand(
    compatible_db: AsyncSession,
) -> None:
    owner = UserModel(
        email="compatible-ligand@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    compatible_db.add(owner)
    await compatible_db.flush()

    ligand_tool = await _seed_tool(
        compatible_db,
        owner,
        slug="docking",
        name="Docking",
        inputs=[
            {
                "name": "ligand",
                "type": "ligand_structure@1",
                "readiness_policy": "prefer_3d_ligand",
            }
        ],
    )
    await compatible_db.commit()

    artifact, version = await _seed_version(
        compatible_db,
        owner,
        artifact_type="ligand_structure",
        standard_type="ligand_structure",
        standard_version=1,
        manifest_json={
            "type": "ligand_structure@1",
            "metadata": {"structure_3d_source": "2d_only"},
        },
        roles=[("structure_2d_sdf", "ligand.2d.sdf")],
    )
    await compatible_db.commit()
    loaded_version = await _load_version(compatible_db, version.id)

    data = await artifact_compatible_tools_data(
        compatible_db, artifact=artifact, version=loaded_version
    )

    assert len(data["items"]) == 1
    item = data["items"][0]
    assert item["tool_id"] == ligand_tool.id
    assert item["input_slot"] == "ligand"
    assert item["status"] == "needs_conversion"
    assert item["suggested_tool_slug"] == "rdkit-conformer"
    assert item["selected_role"] is None
    assert item["artifact_version_id"] == version.id
