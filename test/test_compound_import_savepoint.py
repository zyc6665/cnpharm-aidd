"""化合物导入的 SAVEPOINT 隔离测试（Q-03）。

回归背景：``ensure_fingerprint`` 在唯一键冲突时直接 ``await db.rollback()``，
把外层请求已经写好的分子、版本行一起回滚掉，表现为整批导入丢失。修复后用
``begin_nested()`` 把指纹写入圈进 SAVEPOINT，导入循环也按行隔离失败。
"""

from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401 - 注册全部表
from app.common.exceptions import ConflictException
from app.database.base import Base
from app.models.compounds import CandidateSet, Compound, MoleculeFingerprint
from app.models.projects import Organization, Project
from app.models.users import User, UserRole, UserStatus
from app.services import domain_compounds
from app.services.domain_compounds import ensure_fingerprint, import_compounds


@pytest_asyncio.fixture
async def db() -> AsyncSession:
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
async def user(db: AsyncSession) -> User:
    record = User(
        email="savepoint@example.test",
        password_hash="hashed",
        display_name="savepoint",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    db.add(record)
    await db.commit()
    return record


@pytest_asyncio.fixture
async def project(db: AsyncSession, user: User) -> Project:
    organization = Organization(name="Savepoint Lab", slug="savepoint-lab")
    db.add(organization)
    await db.flush()
    record = Project(
        name="Savepoint Project",
        organization_id=organization.id,
        created_by=user.id,
    )
    db.add(record)
    await db.commit()
    return record


CSV = "smiles,name\nCCO,ethanol\nCCC,propane\nCCN,ethylamine\n"


@pytest.mark.asyncio
async def test_import_failure_on_nth_row_keeps_previous_rows_and_reports_count(
    db: AsyncSession,
    user: User,
    project: Project,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """第 2 行写库失败：第 1/3 行照常入库，返回结构化失败数而不是整批报错。"""
    original = domain_compounds.upsert_compound
    calls = {"n": 0}

    async def flaky(*args, **kwargs):
        result = await original(*args, **kwargs)
        calls["n"] += 1
        if calls["n"] == 2:
            raise IntegrityError("INSERT compounds", {}, Exception("duplicate key"))
        return result

    monkeypatch.setattr(domain_compounds, "upsert_compound", flaky)

    outcome = await import_compounds(
        db,
        project=project,
        user=user,
        content=CSV.encode(),
        filename="molecules.csv",
    )
    await db.commit()

    assert outcome.total == 3
    assert outcome.success == 2
    assert outcome.failed == 1
    assert outcome.created_compounds == 2
    assert len(outcome.errors) == 1
    assert outcome.errors[0]["row"] == 2
    assert "数据库写入冲突" in outcome.errors[0]["message"]

    # 第 2 行的 SAVEPOINT 已回滚，只剩第 1/3 行。
    count = await db.scalar(select(func.count()).select_from(Compound))
    assert count == 2

    # 版本行/指纹也没有给失败行留下孤儿。
    fingerprints = await db.scalar(
        select(func.count()).select_from(MoleculeFingerprint)
    )
    assert fingerprints == 2


@pytest.mark.asyncio
async def test_fingerprint_conflict_does_not_rollback_outer_transaction(
    db: AsyncSession,
    user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """指纹 flush 冲突只回滚 SAVEPOINT，同一事务里已写的分子必须保留。"""
    first = Compound(
        created_by=str(user.id),
        name="first",
        inchikey="FIRST",
        canonical_smiles="CCO",
        props={},
    )
    db.add(first)
    await db.flush()

    original_flush = db.flush
    state = {"raised": False}

    async def flaky_flush(*args, **kwargs):
        if not state["raised"]:
            state["raised"] = True
            raise IntegrityError("INSERT fingerprints", {}, Exception("duplicate key"))
        return await original_flush(*args, **kwargs)

    monkeypatch.setattr(db, "flush", flaky_flush)

    with pytest.raises(ConflictException):
        await ensure_fingerprint(db, first)

    # 外层事务仍然可用：再写一条并 commit，第一条不能丢。
    second = Compound(
        created_by=str(user.id),
        name="second",
        inchikey="SECOND",
        canonical_smiles="CCC",
        props={},
    )
    db.add(second)
    await db.commit()

    inchikeys = set((await db.scalars(select(Compound.inchikey))).all())
    assert inchikeys == {"FIRST", "SECOND"}
    assert (
        await db.scalar(select(func.count()).select_from(MoleculeFingerprint))
    ) == 0


@pytest.mark.asyncio
async def test_candidate_set_conflict_does_not_rollback_outer_transaction(
    db: AsyncSession,
    user: User,
    project: Project,
) -> None:
    """乐观锁冲突只刷新当前集合对象，不能把外层已写的分子回滚掉。"""
    candidate_set = CandidateSet(
        project_id=project.id,
        created_by=str(user.id),
        name="original",
        version=1,
    )
    db.add(candidate_set)
    await db.flush()
    set_id = candidate_set.id

    marker = Compound(
        created_by=str(user.id),
        name="marker",
        inchikey="MARKER",
        canonical_smiles="CCO",
        props={},
    )
    db.add(marker)
    await db.flush()

    with pytest.raises(ConflictException):
        await domain_compounds.update_candidate_set(
            db,
            candidate_set=candidate_set,
            expected_version=99,
            name="should-not-apply",
        )

    await db.commit()

    assert await db.get(Compound, marker.id) is not None
    refreshed = await db.get(CandidateSet, set_id)
    assert refreshed.name == "original"
    assert refreshed.version == 1
