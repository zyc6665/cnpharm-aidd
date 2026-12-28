"""Tests for ProteinStructure.display_name, filename serialization, and bidirectional rename sync."""

from __future__ import annotations

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.auth.dependencies import get_current_user
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.artifacts import Artifact, ArtifactVersion, ArtifactVersionFile
from app.models.files import File as FileModel, FileSourceType
from app.models.projects import Organization, Project, ProjectMember
from app.models.targets import Protein, ProteinStructure, Target
from app.models.users import User, UserRole, UserStatus


@pytest_asyncio.fixture
async def sync_db() -> AsyncSession:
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


@pytest_asyncio.fixture
async def sync_context(sync_db: AsyncSession) -> dict[str, object]:
    owner = User(
        email="sync-owner@example.invalid",
        password_hash="hashed",
        display_name="owner",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    viewer = User(
        email="sync-viewer@example.invalid",
        password_hash="hashed",
        display_name="viewer",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    org = Organization(name="Sync Lab", slug="sync-lab")
    sync_db.add_all([owner, viewer, org])
    await sync_db.flush()

    project = Project(
        organization_id=org.id,
        created_by=owner.id,
        name="Sync study",
        status="active",
    )
    other_project = Project(
        organization_id=org.id,
        created_by=owner.id,
        name="Other study",
        status="active",
    )
    sync_db.add_all([project, other_project])
    await sync_db.flush()
    sync_db.add_all(
        [
            ProjectMember(project_id=project.id, user_id=owner.id, role="owner"),
            ProjectMember(project_id=project.id, user_id=viewer.id, role="viewer"),
            ProjectMember(project_id=other_project.id, user_id=owner.id, role="owner"),
        ]
    )

    target = Target(
        project_id=project.id,
        created_by=owner.id,
        name="EGFR",
        target_type="PROTEIN",
    )
    sync_db.add(target)
    await sync_db.flush()

    protein = Protein(
        target_id=target.id,
        name="EGFR kinase",
        sequence="MKTVRQERLKSIVRILERSKEPVSGAQ",
        seq_length=27,
    )
    sync_db.add(protein)
    await sync_db.flush()

    raw_file = FileModel(
        project_id=project.id,
        owner_id=owner.id,
        filename="3htb.pdb",
        content_type="chemical/x-pdb",
        size_bytes=100,
        sha256="1" * 64,
        storage_path="local/3htb.pdb",
        source_type=FileSourceType.USER_INPUT.value,
    )
    prepared_file = FileModel(
        project_id=project.id,
        owner_id=owner.id,
        filename="prepared.pdb",
        content_type="chemical/x-pdb",
        size_bytes=120,
        sha256="2" * 64,
        storage_path="local/prepared.pdb",
        source_type=FileSourceType.TOOL_OUTPUT.value,
    )
    sync_db.add_all([raw_file, prepared_file])
    await sync_db.flush()

    structure = ProteinStructure(
        protein_id=protein.id,
        source_type="IMPORTED",
        structure_urn=f"file:{raw_file.id}",
        prepared_urn=f"file:{prepared_file.id}",
        sha256="1" * 64,
    )
    sync_db.add(structure)
    await sync_db.flush()

    artifact = Artifact(
        project_id=project.id,
        created_by=owner.id,
        artifact_type="protein_structure",
        semantic_type="protein_structure",
        name="Prepared structure",
    )
    unrelated_artifact = Artifact(
        project_id=other_project.id,
        created_by=owner.id,
        artifact_type="protein_structure",
        semantic_type="protein_structure",
        name="Other project artifact",
    )
    pocket_artifact = Artifact(
        project_id=project.id,
        created_by=owner.id,
        artifact_type="binding_pocket",
        semantic_type="binding_pocket",
        name="Pocket unchanged",
    )
    sync_db.add_all([artifact, unrelated_artifact, pocket_artifact])
    await sync_db.flush()

    version = ArtifactVersion(
        artifact_id=artifact.id,
        created_by=owner.id,
        version=1,
        filename="prepared.pdb",
        content_type="chemical/x-pdb",
        size_bytes=120,
        sha256="2" * 64,
        storage_key="standard/prepared.pdb",
        status="available",
    )
    other_version = ArtifactVersion(
        artifact_id=unrelated_artifact.id,
        created_by=owner.id,
        version=1,
        filename="prepared.pdb",
        content_type="chemical/x-pdb",
        size_bytes=120,
        sha256="2" * 64,
        storage_key="other/prepared.pdb",
        status="available",
    )
    pocket_version = ArtifactVersion(
        artifact_id=pocket_artifact.id,
        created_by=owner.id,
        version=1,
        filename="pocket.pdb",
        content_type="chemical/x-pdb",
        size_bytes=50,
        sha256="3" * 64,
        storage_key="standard/pocket.pdb",
        status="available",
    )
    sync_db.add_all([version, other_version, pocket_version])
    await sync_db.flush()
    artifact.latest_version_id = version.id
    unrelated_artifact.latest_version_id = other_version.id
    pocket_artifact.latest_version_id = pocket_version.id

    sync_db.add_all(
        [
            ArtifactVersionFile(
                artifact_version_id=version.id,
                role="structure",
                file_id=prepared_file.id,
                is_primary=True,
                sort_order=0,
            ),
            ArtifactVersionFile(
                artifact_version_id=other_version.id,
                role="structure",
                file_id=prepared_file.id,
                is_primary=True,
                sort_order=0,
            ),
            ArtifactVersionFile(
                artifact_version_id=pocket_version.id,
                role="pocket",
                file_id=prepared_file.id,
                is_primary=True,
                sort_order=0,
            ),
        ]
    )
    await sync_db.commit()

    return {
        "owner": owner,
        "viewer": viewer,
        "project": project,
        "protein": protein,
        "structure": structure,
        "artifact": artifact,
        "unrelated_artifact": unrelated_artifact,
        "pocket_artifact": pocket_artifact,
    }


@pytest.mark.asyncio
async def test_structure_filename_and_bidirectional_rename_sync(
    sync_db: AsyncSession, sync_context: dict[str, object]
):
    owner: User = sync_context["owner"]  # type: ignore[assignment]
    viewer: User = sync_context["viewer"]  # type: ignore[assignment]
    protein: Protein = sync_context["protein"]  # type: ignore[assignment]
    structure: ProteinStructure = sync_context["structure"]  # type: ignore[assignment]
    artifact: Artifact = sync_context["artifact"]  # type: ignore[assignment]
    unrelated_artifact: Artifact = sync_context["unrelated_artifact"]  # type: ignore[assignment]
    pocket_artifact: Artifact = sync_context["pocket_artifact"]  # type: ignore[assignment]

    current_user_holder: dict[str, User] = {"user": owner}

    async def override_db():
        yield sync_db

    async def override_user():
        return current_user_holder["user"]

    prev_db = app.dependency_overrides.get(get_db)
    prev_user = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user

    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            # 1. List endpoint returns resolved backing filename
            listed = await client.get(f"/api/v1/proteins/{protein.id}/structures")
            assert listed.status_code == 200
            items = listed.json()["data"]["items"]
            assert len(items) == 1
            assert items[0]["filename"] == "3htb.pdb"
            assert items[0]["display_name"] is None

            # 2. Viewer cannot rename structure
            current_user_holder["user"] = viewer
            denied = await client.patch(
                f"/api/v1/structures/{structure.id}",
                json={"display_name": "Should fail"},
            )
            assert denied.status_code == 403

            # 3. Owner renames structure -> linked artifact in same project updates
            current_user_holder["user"] = owner
            renamed = await client.patch(
                f"/api/v1/structures/{structure.id}",
                json={"display_name": "  EGFR 3HTB 激酶域  "},
            )
            assert renamed.status_code == 200
            assert renamed.json()["data"]["display_name"] == "EGFR 3HTB 激酶域"
            assert renamed.json()["data"]["filename"] == "3htb.pdb"

            await sync_db.refresh(artifact)
            await sync_db.refresh(unrelated_artifact)
            await sync_db.refresh(pocket_artifact)
            assert artifact.name == "EGFR 3HTB 激酶域"
            assert unrelated_artifact.name == "Other project artifact"
            assert pocket_artifact.name == "Pocket unchanged"

            # 4. Renaming artifact syncs back to ProteinStructure.display_name
            art_renamed = await client.patch(
                f"/api/v1/artifacts/{artifact.id}",
                json={"name": "EGFR 3HTB 已准备"},
            )
            assert art_renamed.status_code == 200
            await sync_db.refresh(structure)
            assert structure.display_name == "EGFR 3HTB 已准备"

            # 5. Clearing display_name resets to null (frontend falls back to filename)
            cleared = await client.patch(
                f"/api/v1/structures/{structure.id}",
                json={"display_name": "   "},
            )
            assert cleared.status_code == 200
            assert cleared.json()["data"]["display_name"] is None
    finally:
        if prev_db is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = prev_db
        if prev_user is None:
            app.dependency_overrides.pop(get_current_user, None)
        else:
            app.dependency_overrides[get_current_user] = prev_user
