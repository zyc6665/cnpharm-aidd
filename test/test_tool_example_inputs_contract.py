"""Contract tests for ``tool_example_inputs`` (#312).

覆盖 A 批表结构真正要保证的四件事：同版本内名称唯一、跨版本可同名、删除工具版本
级联清理示例、删除上传者只清空归属不丢示例。SQLite 默认不启外键，fixture 里显式
``PRAGMA foreign_keys=ON``，否则级联与 SET NULL 都不会生效。
"""

from __future__ import annotations

import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.base import Base  # noqa: E402
from app.models.tool_example_inputs import ToolExampleInput  # noqa: E402
from app.models.tools import Tool, ToolVersion  # noqa: E402
from app.models.users import User  # noqa: E402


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


async def _create_tool_version(
    db_session: AsyncSession,
    *,
    slug: str = "example-tool",
    version: str = "1.0.0",
    username: str = "owner",
) -> tuple[User, Tool, ToolVersion]:
    owner = User(
        email=f"{username}@example.com",
        password_hash="hashed-password",
        username=username,
    )
    db_session.add(owner)
    await db_session.flush()
    tool = Tool(owner_id=owner.id, name=slug, slug=slug)
    db_session.add(tool)
    await db_session.flush()
    tool_version = ToolVersion(tool_id=tool.id, version=version, config={})
    db_session.add(tool_version)
    await db_session.flush()
    return owner, tool, tool_version


def _example(tool_version: ToolVersion, name: str, *, created_by: str | None = None) -> ToolExampleInput:
    return ToolExampleInput(
        tool_version_id=tool_version.id,
        name=name,
        description=f"{name} example",
        params={"threshold": 0.8},
        files=[
            {
                "field": "protein_pdb",
                "file_id": "file-1",
                "filename": "protein.pdb",
                "size_bytes": 1024,
                "sha256": "0" * 64,
                "content_type": "chemical/x-pdb",
            }
        ],
        created_by=created_by,
    )


@pytest.mark.asyncio
async def test_duplicate_name_in_same_version_is_rejected(db_session: AsyncSession) -> None:
    owner, _tool, tool_version = await _create_tool_version(db_session)
    db_session.add(_example(tool_version, "default", created_by=owner.id))
    await db_session.flush()

    db_session.add(_example(tool_version, "default", created_by=owner.id))
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()


@pytest.mark.asyncio
async def test_same_name_allowed_across_versions(db_session: AsyncSession) -> None:
    owner, tool, first_version = await _create_tool_version(db_session)
    second_version = ToolVersion(tool_id=tool.id, version="2.0.0", config={})
    db_session.add(second_version)
    await db_session.flush()

    db_session.add(_example(first_version, "default", created_by=owner.id))
    db_session.add(_example(second_version, "default", created_by=owner.id))
    await db_session.flush()

    names = (
        await db_session.execute(
            select(ToolExampleInput.name).where(ToolExampleInput.name == "default")
        )
    ).scalars().all()
    assert names == ["default", "default"]


@pytest.mark.asyncio
async def test_deleting_version_cascades_examples(db_session: AsyncSession) -> None:
    owner, _tool, tool_version = await _create_tool_version(db_session)
    example = _example(tool_version, "default", created_by=owner.id)
    db_session.add(example)
    await db_session.flush()
    example_id = example.id

    await db_session.execute(
        delete(ToolVersion).where(ToolVersion.id == tool_version.id)
    )
    await db_session.flush()
    db_session.expire_all()

    remaining = await db_session.get(ToolExampleInput, example_id)
    assert remaining is None


@pytest.mark.asyncio
async def test_deleting_creator_keeps_example_without_owner(
    db_session: AsyncSession,
) -> None:
    _owner, _tool, tool_version = await _create_tool_version(db_session)
    creator = User(
        email="creator@example.com",
        password_hash="hashed-password",
        username="creator",
    )
    db_session.add(creator)
    await db_session.flush()
    example = _example(tool_version, "default", created_by=creator.id)
    db_session.add(example)
    await db_session.flush()
    example_id = example.id

    await db_session.execute(delete(User).where(User.id == creator.id))
    await db_session.flush()
    db_session.expire_all()

    remaining = await db_session.get(ToolExampleInput, example_id)
    assert remaining is not None
    assert remaining.created_by is None


def test_migration_recreates_expected_schema_from_revision(tmp_path: Path) -> None:
    """降级到 _01 会让表消失，再升级必须由迁移（而不是 create_all）建出表。

    基线迁移按当前模型 ``create_all``，新库升级时本表已存在，迁移的建表分支
    永远不会执行。先降到 ``20261210_01`` 把表删掉，再升回来，才真正验证迁移
    DDL 的列、外键动作与唯一约束。
    """
    db_path = tmp_path / "tool_example_inputs_migration.db"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"

    def _run_alembic(*args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "alembic", "-c", "alembic.ini", *args],
            cwd=PROJECT_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=600,
        )

    upgrade = _run_alembic("upgrade", "head")
    assert upgrade.returncode == 0, upgrade.stderr or upgrade.stdout

    downgrade = _run_alembic("downgrade", "20261210_01")
    assert downgrade.returncode == 0, downgrade.stderr or downgrade.stdout
    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
    assert "tool_example_inputs" not in tables

    upgrade_again = _run_alembic("upgrade", "head")
    assert upgrade_again.returncode == 0, upgrade_again.stderr or upgrade_again.stdout

    with sqlite3.connect(db_path) as conn:
        columns = [
            row[1] for row in conn.execute("PRAGMA table_info('tool_example_inputs')")
        ]
        foreign_keys = {
            row[3]: (row[2], row[6])
            for row in conn.execute("PRAGMA foreign_key_list('tool_example_inputs')")
        }
        unique_columns = {
            tuple(
                info[2]
                for info in conn.execute(f"PRAGMA index_info('{index[1]}')")
            )
            for index in conn.execute("PRAGMA index_list('tool_example_inputs')")
            if index[2]
        }

    assert columns == [
        "id",
        "tool_version_id",
        "name",
        "description",
        "params",
        "files",
        "created_by",
        "created_at",
        "updated_at",
    ]
    assert foreign_keys["tool_version_id"] == ("tool_versions", "CASCADE")
    assert foreign_keys["created_by"] == ("users", "SET NULL")
    assert ("tool_version_id", "name") in unique_columns
