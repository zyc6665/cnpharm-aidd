"""Tests for contextual structure Artifact naming during domain writeback."""

from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.models.artifacts import Artifact
from app.models.projects import Organization, Project
from app.models.users import User, UserRole, UserStatus
from app.services.domain_results import _enrich_structure_artifact_name
from app.services.standard_artifacts import StandardArtifactPersistenceResult


@pytest_asyncio.fixture
async def naming_db() -> AsyncSession:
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
@pytest.mark.parametrize(
    ("initial_name", "suffix", "expected"),
    [
        ("Prepared structure", "结构准备", "EGFR 激酶域 · 结构准备"),
        ("predicted structure", "预测结构", "EGFR 激酶域 · 预测结构"),
        ("prepared.pdb", "结构准备", "EGFR 激酶域 · 结构准备"),
        ("predicted_structure", "预测结构", "EGFR 激酶域 · 预测结构"),
        ("prepared_structure", "结构准备", "EGFR 激酶域 · 结构准备"),
        ("EGFR 3HTB 野生型", "结构准备", "EGFR 3HTB 野生型"),
    ],
)
async def test_enrich_structure_artifact_name(
    naming_db: AsyncSession,
    initial_name: str,
    suffix: str,
    expected: str,
):
    owner = User(
        email="naming@example.invalid",
        password_hash="hashed",
        display_name="owner",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    org = Organization(name="Naming Lab", slug="naming-lab")
    naming_db.add_all([owner, org])
    await naming_db.flush()

    project = Project(
        organization_id=org.id,
        created_by=owner.id,
        name="Naming study",
        status="active",
    )
    naming_db.add(project)
    await naming_db.flush()

    artifact = Artifact(
        project_id=project.id,
        created_by=owner.id,
        artifact_type="protein_structure",
        semantic_type="protein_structure",
        name=initial_name,
    )
    naming_db.add(artifact)
    await naming_db.commit()

    persistence = StandardArtifactPersistenceResult(
        artifact_ids_by_ref={"out_struct": artifact.id}
    )
    await _enrich_structure_artifact_name(
        naming_db,
        persistence_result=persistence,
        ref="out_struct",
        protein_name="EGFR 激酶域",
        suffix=suffix,
    )
    await naming_db.refresh(artifact)
    assert artifact.name == expected
