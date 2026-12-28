"""Tests for GET /api/v1/projects/{project_id}/targets/library aggregation endpoint."""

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
from app.models.files import File as FileModel, FileSourceType
from app.models.projects import Organization, Project, ProjectMember
from app.models.targets import Pocket, Protein, ProteinStructure, Target
from app.models.users import User, UserRole, UserStatus


@pytest_asyncio.fixture
async def library_db() -> AsyncSession:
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


@pytest.mark.asyncio
async def test_project_target_library_returns_all_structures_and_pockets(
    library_db: AsyncSession,
):
    owner = User(
        email="lib-owner@example.invalid",
        password_hash="hashed",
        display_name="owner",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    outsider = User(
        email="lib-outsider@example.invalid",
        password_hash="hashed",
        display_name="outsider",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    org = Organization(name="Lib Lab", slug="lib-lab")
    library_db.add_all([owner, outsider, org])
    await library_db.flush()

    project = Project(
        organization_id=org.id, created_by=owner.id, name="Lib study", status="active"
    )
    other_project = Project(
        organization_id=org.id, created_by=owner.id, name="Other", status="active"
    )
    library_db.add_all([project, other_project])
    await library_db.flush()
    library_db.add_all(
        [
            ProjectMember(project_id=project.id, user_id=owner.id, role="owner"),
            ProjectMember(project_id=other_project.id, user_id=owner.id, role="owner"),
        ]
    )

    target = Target(
        project_id=project.id, created_by=owner.id, name="EGFR", target_type="PROTEIN"
    )
    other_target = Target(
        project_id=other_project.id, created_by=owner.id, name="HER2", target_type="PROTEIN"
    )
    library_db.add_all([target, other_target])
    await library_db.flush()

    protein = Protein(target_id=target.id, name="EGFR kinase", sequence="MKTVR", seq_length=5)
    other_protein = Protein(target_id=other_target.id, name="HER2 kinase", sequence="ACDEF", seq_length=5)
    library_db.add_all([protein, other_protein])
    await library_db.flush()

    pdb_file = FileModel(
        project_id=project.id,
        owner_id=owner.id,
        filename="3htb.pdb",
        content_type="chemical/x-pdb",
        size_bytes=42,
        sha256="a" * 64,
        storage_path="local/3htb.pdb",
        source_type=FileSourceType.USER_INPUT.value,
    )
    library_db.add(pdb_file)
    await library_db.flush()

    structure = ProteinStructure(
        protein_id=protein.id,
        display_name="EGFR 3HTB 野生型",
        source_type="IMPORTED",
        structure_urn=f"file:{pdb_file.id}",
        sha256="a" * 64,
    )
    other_structure = ProteinStructure(
        protein_id=other_protein.id,
        source_type="IMPORTED",
        sha256="b" * 64,
    )
    library_db.add_all([structure, other_structure])
    await library_db.flush()

    pocket = Pocket(
        structure_id=structure.id,
        rank=1,
        score=0.912,
        residue_count=18,
        center_x=10.5,
        center_y=20.2,
        center_z=30.8,
        selected=True,
    )
    library_db.add(pocket)
    await library_db.commit()

    user_holder = {"user": owner}

    async def override_db():
        yield library_db

    async def override_user():
        return user_holder["user"]

    prev_db = app.dependency_overrides.get(get_db)
    prev_user = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user

    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            resp = await client.get(f"/api/v1/projects/{project.id}/targets/library")
            assert resp.status_code == 200
            data = resp.json()["data"]
            assert len(data["structures"]) == 1
            entry = data["structures"][0]
            assert entry["target_name"] == "EGFR"
            assert entry["protein_name"] == "EGFR kinase"
            assert entry["structure"]["display_name"] == "EGFR 3HTB 野生型"
            assert entry["structure"]["filename"] == "3htb.pdb"
            assert len(data["pockets"]) == 1
            assert data["pockets"][0]["structure_id"] == structure.id
            assert data["pockets"][0]["pocket"]["rank"] == 1
            assert data["pockets"][0]["pocket"]["center"] == {"x": 10.5, "y": 20.2, "z": 30.8}

            user_holder["user"] = outsider
            denied = await client.get(f"/api/v1/projects/{project.id}/targets/library")
            assert denied.status_code == 404
    finally:
        if prev_db is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = prev_db
        if prev_user is None:
            app.dependency_overrides.pop(get_current_user, None)
        else:
            app.dependency_overrides[get_current_user] = prev_user
