"""20261211_02：内置 Vina 对接盒 schema 回填迁移。"""

from __future__ import annotations

import importlib.util
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
MIGRATION = (
    PROJECT_ROOT
    / "backend"
    / "alembic"
    / "versions"
    / "20261211_02_builtin_vina_box_schema.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location("migration_20261211_02", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_backfill_adds_schema_for_old_vina_config() -> None:
    migration = _load_migration()
    old_config = {"type": "builtin", "builtin_slug": "builtin-vina-docking"}

    config, changed = migration._backfill_config(old_config, forward=True)

    assert changed is True
    assert config is not None
    assert config["input_schema"]["properties"]["center_x"]["type"] == "number"
    assert config["parameters_schema"] == config["input_schema"]
    assert config["_builtin_vina_box_schema_backfilled"] == {
        "parameters_schema": {"present": False, "value": None},
        "input_schema": {"present": False, "value": None},
    }


def test_backfill_keeps_existing_schema() -> None:
    migration = _load_migration()
    custom = {"type": "object", "properties": {"custom": {"type": "string"}}}
    existing = {
        "builtin_slug": "builtin-vina-docking",
        "input_schema": custom,
        "parameters_schema": custom,
    }

    config, changed = migration._backfill_config(existing, forward=True)

    assert changed is False
    assert config == existing


def test_downgrade_removes_only_known_schema() -> None:
    migration = _load_migration()
    upgraded = {
        "builtin_slug": "builtin-vina-docking",
        "input_schema": migration.BOX_SCHEMA,
        "parameters_schema": migration.BOX_SCHEMA,
        migration.MARKER: {
            "parameters_schema": {"present": False, "value": None},
            "input_schema": {"present": False, "value": None},
        },
    }

    config, changed = migration._backfill_config(upgraded, forward=False)

    assert changed is True
    assert config == {"builtin_slug": "builtin-vina-docking"}


def test_downgrade_restores_explicit_null_schema() -> None:
    migration = _load_migration()
    upgraded = {
        "builtin_slug": "builtin-vina-docking",
        "input_schema": migration.BOX_SCHEMA,
        "parameters_schema": migration.BOX_SCHEMA,
        migration.MARKER: {
            "input_schema": {"present": True, "value": None},
            "parameters_schema": {"present": False, "value": None},
        },
    }

    config, changed = migration._backfill_config(upgraded, forward=False)

    assert changed is True
    assert "input_schema" in config and config["input_schema"] is None
    assert "parameters_schema" not in config


def test_backfill_ignores_other_builtins() -> None:
    migration = _load_migration()

    config, changed = migration._backfill_config(
        {"builtin_slug": "builtin-sdf-to-pdb"}, forward=True
    )

    assert changed is False
    assert "input_schema" not in config
