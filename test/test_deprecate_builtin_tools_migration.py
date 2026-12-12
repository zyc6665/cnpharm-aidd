"""20261212_01：旧 builtin 工具下架迁移。"""

from __future__ import annotations

import importlib.util
from pathlib import Path

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "backend"
    / "alembic"
    / "versions"
    / "20261212_01_deprecate_builtin_tools.py"
)


def _load():
    spec = importlib.util.spec_from_file_location("migration_20261212_01", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_deprecates_six_slugs_but_keeps_builtin_vina_until_frontend_switch() -> None:
    module = _load()
    assert module.DEPRECATED_BUILTIN_SLUGS == (
        "builtin-ligand-preparation",
        "builtin-protein-preparation",
        "builtin-rdkit-conformer",
        "builtin-rdkit-properties",
        "builtin-sdf-to-pdb",
        "builtin-sdf-to-smiles-csv",
    )
    assert "builtin-vina-docking" not in module.DEPRECATED_BUILTIN_SLUGS
    assert module.BACKUP_TABLE == "builtin_tool_deprecation_backup"
    assert module.down_revision == "20261211_02"


def test_upgrade_keeps_builtin_vina_and_downgrade_restores_original_status(tmp_path) -> None:
    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    module = _load()
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'deprecate.db'}")
    with engine.begin() as conn:
        conn.execute(sa.text(
            "CREATE TABLE tools (id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), "
            "status VARCHAR(64), is_public BOOLEAN)"
        ))
        conn.exec_driver_sql(
            "INSERT INTO tools VALUES ('1','builtin-sdf-to-pdb','published',1),"
            "('2','builtin-vina-docking','published',1),"
            "('3','sdf-to-pdb','published',1)"
        )
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        rows = dict(conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall())
        assert rows["builtin-sdf-to-pdb"] == "deprecated:0"
        assert rows["builtin-vina-docking"] == "published:1"

        module.downgrade()
        rows = dict(conn.exec_driver_sql("SELECT slug, status || ':' || is_public FROM tools").fetchall())
        assert rows["builtin-sdf-to-pdb"] == "published:1"
        assert rows["builtin-vina-docking"] == "published:1"
