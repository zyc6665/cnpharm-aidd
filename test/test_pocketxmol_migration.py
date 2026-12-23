"""20261222_01：PocketXMol 两个 ToolPackage 的迁移守护测试。"""

from __future__ import annotations

import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path

import sqlalchemy as sa
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory

PROJECT_ROOT = Path(__file__).resolve().parents[1]
MIGRATION = (
    PROJECT_ROOT
    / "backend"
    / "alembic"
    / "versions"
    / "20261222_01_pocketxmol_tools.py"
)
DIGEST = "sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730"


def _load():
    spec = importlib.util.spec_from_file_location("migration_20261222_01", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _create_schema(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT, status TEXT, "
                "created_at DATETIME)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE tools (id TEXT PRIMARY KEY, created_at DATETIME, "
                "updated_at DATETIME, owner_id TEXT, name TEXT, slug TEXT, "
                "description TEXT, category TEXT, category_id TEXT, status TEXT, "
                "is_public BOOLEAN, provider_type TEXT, review_status TEXT, "
                "current_version_id TEXT, gpu_required BOOLEAN, "
                "gpu_memory_mb INTEGER, timeout_sec INTEGER)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE tool_versions (id TEXT PRIMARY KEY, "
                "created_at DATETIME, updated_at DATETIME, tool_id TEXT, "
                "version TEXT, changelog TEXT, config TEXT, is_active BOOLEAN, "
                "deprecated BOOLEAN)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE tool_categories (id TEXT PRIMARY KEY, "
                "created_at DATETIME, updated_at DATETIME, name TEXT, slug TEXT, "
                "description TEXT, sort_order INTEGER, is_enabled BOOLEAN)"
            )
        )


def _add_admin(conn, user_id: str = "admin-1") -> None:
    conn.execute(
        sa.text(
            "INSERT INTO users (id, role, status, created_at) "
            "VALUES (:id, 'admin', 'active', :now)"
        ),
        {
            "id": user_id,
            "now": datetime.now(timezone.utc).replace(tzinfo=None),
        },
    )


def _run(module, conn, action: str) -> None:
    original = module.op
    module.op = Operations(MigrationContext.configure(conn))
    try:
        getattr(module, action)()
    finally:
        module.op = original


def _engine(tmp_path: Path, name: str):
    engine = sa.create_engine(f"sqlite:///{tmp_path / name}")
    _create_schema(engine)
    return engine


def test_migration_constants_and_single_head() -> None:
    module = _load()
    assert module.revision == "20261222_01"
    assert module.down_revision == "20261215_01"
    assert module.POCKETXMOL_SLUGS == (
        "pocketxmol-pocket-ligand-generation",
        "pocketxmol-peptide-design",
    )
    config = Config(str(PROJECT_ROOT / "alembic.ini"))
    script = ScriptDirectory.from_config(config)
    assert script.get_heads() == ["20261222_01"]
    revision = script.get_revision("20261222_01")
    assert revision is not None
    assert revision.down_revision == "20261215_01"


def test_upgrade_upserts_both_tools_as_published_and_is_idempotent(tmp_path) -> None:
    module = _load()
    engine = _engine(tmp_path, "pxm_upgrade.db")
    with engine.begin() as conn:
        _add_admin(conn)
        _run(module, conn, "upgrade")

        rows = conn.execute(
            sa.text(
                "SELECT t.slug, t.status, t.is_public, t.category, "
                "t.current_version_id, v.version, v.changelog, v.config, "
                "c.slug FROM tools t JOIN tool_versions v "
                "ON v.id = t.current_version_id LEFT JOIN tool_categories c "
                "ON c.id = t.category_id ORDER BY t.slug"
            )
        ).all()
        assert len(rows) == 2
        by_slug = {row[0]: row for row in rows}
        expected = {
            "pocketxmol-pocket-ligand-generation": "molecule_generation",
            "pocketxmol-peptide-design": "peptide_design",
        }
        for slug, family in expected.items():
            row = by_slug[slug]
            assert row[1] == "published"
            assert bool(row[2]) is True
            assert row[3] == family
            assert row[5] == "1.0.0"
            assert row[8] == family
            config = json.loads(row[7])
            assert config["image"] == (
                f"10.202.2.228:30500/aidd/compute-pocketxmol@{DIGEST}"
            )
            assert config["timeout_sec"] == 720 * 60
            assert config["tool_package_manifest"]["metadata"]["slug"] == slug
            assert "registry.example" not in json.dumps(config)

        # 第二次 upgrade 幂等：不新增行，版本/状态保持
        _run(module, conn, "upgrade")
        count = conn.execute(sa.text("SELECT COUNT(*) FROM tools")).scalar_one()
        version_count = conn.execute(
            sa.text("SELECT COUNT(*) FROM tool_versions")
        ).scalar_one()
        assert count == 2
        assert version_count == 2
    engine.dispose()


def test_upgrade_noop_without_admin_or_tables(tmp_path) -> None:
    module = _load()
    engine = _engine(tmp_path, "pxm_no_admin.db")
    with engine.begin() as conn:
        _run(module, conn, "upgrade")
        assert conn.execute(sa.text("SELECT COUNT(*) FROM tools")).scalar_one() == 0
    engine.dispose()

    empty_engine = sa.create_engine(f"sqlite:///{tmp_path / 'pxm_empty.db'}")
    with empty_engine.begin() as conn:
        _run(module, conn, "upgrade")
        _run(module, conn, "downgrade")
    empty_engine.dispose()


def test_downgrade_removes_unreferenced_and_preserves_referenced(tmp_path) -> None:
    module = _load()
    engine = _engine(tmp_path, "pxm_downgrade.db")
    with engine.begin() as conn:
        _add_admin(conn)
        _run(module, conn, "upgrade")
        conn.execute(
            sa.text(
                "CREATE TABLE tasks (id TEXT PRIMARY KEY, tool_id TEXT, "
                "tool_version_id TEXT)"
            )
        )
        peptide = conn.execute(
            sa.text(
                "SELECT t.id, t.current_version_id FROM tools t WHERE t.slug = "
                "'pocketxmol-peptide-design'"
            )
        ).one()
        conn.execute(
            sa.text(
                "INSERT INTO tasks (id, tool_id, tool_version_id) "
                "VALUES ('task-1', :tool_id, :version_id)"
            ),
            {"tool_id": peptide[0], "version_id": peptide[1]},
        )

        # 只清理无引用的新工具（小分子），被任务引用的多肽保留
        _run(module, conn, "downgrade")
        remaining = [
            row[0]
            for row in conn.execute(
                sa.text("SELECT slug FROM tools ORDER BY slug")
            ).all()
        ]
        assert remaining == ["pocketxmol-peptide-design"]
        assert conn.execute(
            sa.text("SELECT COUNT(*) FROM tool_versions")
        ).scalar_one() == 1

        # 保留被引用行后直接再次 upgrade：已有工具保持原 id/version 幂等不变，已删工具重新落库
        _run(module, conn, "upgrade")
        peptide_after_reupgrade = conn.execute(
            sa.text(
                "SELECT id, current_version_id FROM tools "
                "WHERE slug = 'pocketxmol-peptide-design'"
            )
        ).one()
        assert peptide_after_reupgrade == peptide
        assert conn.execute(sa.text("SELECT COUNT(*) FROM tools")).scalar_one() == 2
        assert (
            conn.execute(sa.text("SELECT COUNT(*) FROM tool_versions")).scalar_one()
            == 2
        )

        # 删除任务引用后再降级：两个工具都清理干净
        conn.execute(sa.text("DELETE FROM tasks"))
        _run(module, conn, "downgrade")
        assert conn.execute(sa.text("SELECT COUNT(*) FROM tools")).scalar_one() == 0
        assert (
            conn.execute(sa.text("SELECT COUNT(*) FROM tool_versions")).scalar_one()
            == 0
        )

        # 再次升级：重新落库两个工具
        _run(module, conn, "upgrade")
        recovered = [
            row[0]
            for row in conn.execute(
                sa.text("SELECT slug FROM tools ORDER BY slug")
            ).all()
        ]
        assert recovered == [
            "pocketxmol-peptide-design",
            "pocketxmol-pocket-ligand-generation",
        ]
    engine.dispose()
