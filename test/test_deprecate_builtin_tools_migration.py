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


def test_covers_all_legacy_builtin_slugs() -> None:
    module = _load()
    assert module.BUILTIN_SLUGS == (
        "builtin-ligand-preparation",
        "builtin-protein-preparation",
        "builtin-rdkit-conformer",
        "builtin-rdkit-properties",
        "builtin-sdf-to-pdb",
        "builtin-sdf-to-smiles-csv",
        "builtin-vina-docking",
    )
    assert module.down_revision == "20261211_02"
