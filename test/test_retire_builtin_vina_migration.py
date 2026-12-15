"""20261215_01：无条件下架 builtin-vina-docking 旧行。"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "backend"
    / "alembic"
    / "versions"
    / "20261215_01_retire_builtin_vina.py"
)


def _load():
    spec = importlib.util.spec_from_file_location("migration_20261215_01", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _make_engine(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'retire_vina.db'}")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE tools (id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), "
                "status VARCHAR(64), is_public BOOLEAN)"
            )
        )
    return engine


def test_migration_constants() -> None:
    module = _load()
    assert module.revision == "20261215_01"
    assert module.down_revision == "20261212_01"
    assert module.SLUG == "builtin-vina-docking"
    # 独立备份表，避免与 20261212_01 的 downgrade 互相删除备份。
    assert module.BACKUP_TABLE != "builtin_tool_deprecation_backup"


def test_upgrade_deprecates_unconditionally_even_without_replacement(tmp_path) -> None:
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-vina-docking','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["builtin-vina-docking"] == "deprecated:0"

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.downgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["builtin-vina-docking"] == "published:1"


def test_upgrade_is_idempotent_and_downgrade_restores_first_backup(tmp_path) -> None:
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-vina-docking','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        # 第二次 upgrade 时行已 deprecated，不应覆盖首次备份的 published 状态。
        module.upgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["builtin-vina-docking"] == "deprecated:0"

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.downgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["builtin-vina-docking"] == "published:1"


def test_upgrade_normalizes_null_is_public(tmp_path) -> None:
    """deprecated 且 is_public 为 NULL 的旧行也要归一为 false，downgrade 恢复原值。"""
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-vina-docking','deprecated',NULL)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        status, is_public = conn.exec_driver_sql(
            "SELECT status, is_public FROM tools WHERE slug = 'builtin-vina-docking'"
        ).one()
        assert status == "deprecated"
        assert is_public in (0, False)

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.downgrade()
        status, is_public = conn.exec_driver_sql(
            "SELECT status, is_public FROM tools WHERE slug = 'builtin-vina-docking'"
        ).one()
        assert status == "deprecated"
        assert is_public is None


def test_downgrade_restores_rows_retired_by_seeding(tmp_path) -> None:
    """完整回滚同时恢复播种期下架的旧行，避免半回滚。"""
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-vina-docking','published',1)"
        )
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('2','builtin-sdf-to-pdb','deprecated',0)"
        )
        conn.exec_driver_sql(
            "CREATE TABLE deprecated_builtin_tool_backup ("
            "id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), status VARCHAR(64), is_public BOOLEAN)"
        )
        conn.exec_driver_sql(
            "INSERT INTO deprecated_builtin_tool_backup VALUES "
            "('2','builtin-sdf-to-pdb','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.downgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["builtin-vina-docking"] == "published:1"
        assert rows["builtin-sdf-to-pdb"] == "published:1"


def test_downgrade_drops_seeding_backup_to_avoid_stale_replay(tmp_path) -> None:
    """恢复播种备份后丢弃它；再次升级/回滚不会用最早快照覆盖后来的 draft 状态。"""
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-vina-docking','published',1)"
        )
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('2','builtin-sdf-to-pdb','deprecated',0)"
        )
        conn.exec_driver_sql(
            "CREATE TABLE deprecated_builtin_tool_backup ("
            "id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), status VARCHAR(64), is_public BOOLEAN)"
        )
        conn.exec_driver_sql(
            "INSERT INTO deprecated_builtin_tool_backup VALUES "
            "('2','builtin-sdf-to-pdb','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.downgrade()
        assert "deprecated_builtin_tool_backup" not in sa.inspect(conn).get_table_names()
        # 管理员回滚后手工改为私有 draft。
        conn.exec_driver_sql(
            "UPDATE tools SET status='draft', is_public=0 WHERE slug='builtin-sdf-to-pdb'"
        )

    with engine.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        module.downgrade()
        status, is_public = conn.exec_driver_sql(
            "SELECT status, is_public FROM tools WHERE slug='builtin-sdf-to-pdb'"
        ).one()
        assert (status, is_public) in (("draft", 0), ("draft", False))


def test_missing_slug_is_noop(tmp_path) -> None:
    module = _load()
    engine = _make_engine(tmp_path)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','vina-docking','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["vina-docking"] == "published:1"
        assert module.BACKUP_TABLE not in sa.inspect(conn).get_table_names()
        module.downgrade()
        rows = dict(
            conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall()
        )
        assert rows["vina-docking"] == "published:1"
