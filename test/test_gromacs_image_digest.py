"""GROMACS / gmx_MMPBSA 镜像 digest 与契约守护（`docs/26` H-1/H-3 及 1.1.0 复合物 MD 扩展）。

digest 与输入/参数契约同时出现在迁移文件（`20261110_01` / `20261127_01`）与启动期
种数据中，这里把两处对齐关系钉成断言。
"""

from __future__ import annotations

import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

from app.services.platform_tool_seeding import build_platform_tool_specs

_VERSIONS_DIR = Path(__file__).resolve().parents[1] / "backend" / "alembic" / "versions"


def _load_migration_module(filename: str):
    spec = importlib.util.spec_from_file_location(f"_digest_guard_{filename}", _VERSIONS_DIR / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _spec_by_slug() -> dict:
    return {spec.slug: spec for spec in build_platform_tool_specs()}


def test_seeded_configs_pin_the_rebuilt_digests() -> None:
    mmpbsa_mod = _load_migration_module("20261110_01_gromacs_image_refresh.py")
    gromacs_mod = _load_migration_module("20261127_01_gromacs_complex_interactions.py")
    specs = _spec_by_slug()

    expected = {
        "gmx-mmpbsa": mmpbsa_mod.NEW_DIGESTS["gmx-mmpbsa"][1],
        "gromacs-md": gromacs_mod.NEW_DIGEST,
    }
    for slug, new_digest in expected.items():
        config = specs[slug].config
        assert config["image"].endswith(f"@{new_digest}"), f"{slug} 的 image 未指向新 digest"
        manifest = config["tool_package_manifest"]
        for slot in ("primary", "fallback"):
            entry = manifest["runtime"]["artifacts"][slot]
            assert entry["image_digest"] == new_digest, f"{slug}.{slot} 仍钉旧 digest"
            assert entry["image"].endswith(f"@{new_digest}")
        for variant in manifest["variants"]:
            if variant.get("image"):
                assert variant["image"].endswith(f"@{new_digest}"), f"{slug} variant 仍钉旧 digest"


def test_seeded_versions_match_the_migration_changelog() -> None:
    mmpbsa_mod = _load_migration_module("20261110_01_gromacs_image_refresh.py")
    gromacs_mod = _load_migration_module("20261127_01_gromacs_complex_interactions.py")
    long_run_mod = _load_migration_module("20261130_02_gromacs_md_long_run_limits.py")
    specs = _spec_by_slug()

    assert specs["gmx-mmpbsa"].version == mmpbsa_mod.NEW_VERSION
    assert specs["gmx-mmpbsa"].changelog == mmpbsa_mod.NEW_CHANGELOG
    assert specs["gromacs-md"].version == gromacs_mod.NEW_VERSION
    assert specs["gromacs-md"].changelog == gromacs_mod.NEW_CHANGELOG
    # 种数据在 1.1.0 schema 之上折叠了 20261130_02（200 ns 上限 + output_interval）。
    expected_schema = copy.deepcopy(gromacs_mod.NEW_SCHEMA)
    assert long_run_mod.patch_gromacs_long_run_schema(expected_schema, forward=True)
    manifest = specs["gromacs-md"].config["tool_package_manifest"]
    assert manifest["artifacts"]["inputs"] == gromacs_mod.NEW_INPUTS
    assert manifest["parameters_schema"] == expected_schema
    assert specs["gromacs-md"].config["parameters_schema"] == expected_schema


def test_seeded_gromacs_md_supports_200ns_runs() -> None:
    schema = _spec_by_slug()["gromacs-md"].config["parameters_schema"]
    manifest_schema = _spec_by_slug()["gromacs-md"].config["tool_package_manifest"]["parameters_schema"]
    for candidate in (schema, manifest_schema):
        assert candidate["properties"]["nsteps"]["maximum"] == 100000000
        assert candidate["properties"]["output_interval"]["default"] == 500
        assert candidate["properties"]["output_interval"]["maximum"] == 100000


def test_long_run_migration_patch_round_trips() -> None:
    gromacs_mod = _load_migration_module("20261127_01_gromacs_complex_interactions.py")
    long_run_mod = _load_migration_module("20261130_02_gromacs_md_long_run_limits.py")
    schema = copy.deepcopy(gromacs_mod.NEW_SCHEMA)

    assert long_run_mod.patch_gromacs_long_run_schema(schema, forward=True)
    assert schema["properties"]["nsteps"]["maximum"] == long_run_mod.NEW_NSTEPS_MAX
    assert long_run_mod.patch_gromacs_long_run_schema(schema, forward=False)
    assert schema == gromacs_mod.NEW_SCHEMA


class _FakeResult:
    def __init__(self, rows: list) -> None:
        self._rows = rows

    def all(self) -> list:
        return self._rows


class _FakeBind:
    """Just enough of a SQLAlchemy bind to exercise the migration helpers."""

    dialect = SimpleNamespace(name="sqlite")

    def __init__(self, rows: list) -> None:
        self._rows = rows
        self.updates: list[dict] = []

    def execute(self, statement, params=None):
        if str(statement).lstrip().upper().startswith("SELECT"):
            return _FakeResult(self._rows)
        self.updates.append(dict(params or {}))
        return None


def _config_json(schema: dict) -> str:
    return json.dumps(
        {
            "type": "k8s_job",
            "parameters_schema": copy.deepcopy(schema),
            "tool_package_manifest": {"parameters_schema": copy.deepcopy(schema)},
        },
        ensure_ascii=False,
    )


def test_long_run_downgrade_reverts_every_upgraded_version() -> None:
    """升级后若又发布了新版本，回滚仍要还原真正被升级过的旧版本。"""
    gromacs_mod = _load_migration_module("20261127_01_gromacs_complex_interactions.py")
    long_run_mod = _load_migration_module("20261130_02_gromacs_md_long_run_limits.py")
    upgraded = copy.deepcopy(gromacs_mod.NEW_SCHEMA)
    assert long_run_mod.patch_gromacs_long_run_schema(upgraded, forward=True)
    custom = copy.deepcopy(gromacs_mod.NEW_SCHEMA)
    custom["properties"]["nsteps"]["maximum"] = 12345
    custom["properties"]["output_interval"] = {"type": "integer", "minimum": 2}

    bind = _FakeBind(
        [
            ("version-old", _config_json(upgraded)),
            ("version-new", _config_json(upgraded)),
            ("version-custom", _config_json(custom)),
        ]
    )
    long_run_mod._rewrite_versions(
        bind, long_run_mod.SLUG, long_run_mod.patch_gromacs_long_run_schema, forward=False
    )

    updated_ids = {update["id"] for update in bind.updates}
    assert updated_ids == {"version-old", "version-new"}
    for update in bind.updates:
        config = json.loads(update["config"])
        assert config["parameters_schema"] == gromacs_mod.NEW_SCHEMA
        assert config["tool_package_manifest"]["parameters_schema"] == gromacs_mod.NEW_SCHEMA


def test_long_run_downgrade_leaves_custom_values_untouched() -> None:
    gromacs_mod = _load_migration_module("20261127_01_gromacs_complex_interactions.py")
    long_run_mod = _load_migration_module("20261130_02_gromacs_md_long_run_limits.py")
    custom = copy.deepcopy(gromacs_mod.NEW_SCHEMA)
    custom["properties"]["nsteps"]["maximum"] = 12345
    custom["properties"]["nsteps"]["description"] = "custom limit"
    custom["properties"]["output_interval"] = {
        "type": "integer",
        "minimum": 2,
        "default": 1000,
    }
    bind = _FakeBind([("version-custom", _config_json(custom))])

    long_run_mod._rewrite_versions(
        bind, long_run_mod.SLUG, long_run_mod.patch_gromacs_long_run_schema, forward=False
    )

    assert bind.updates == []


def test_gromacs_and_mmpbsa_point_at_different_images() -> None:
    specs = _spec_by_slug()
    gromacs = specs["gromacs-md"].config["image"]
    mmpbsa = specs["gmx-mmpbsa"].config["image"]

    assert "/aidd/compute-gromacs@" in gromacs
    assert "/aidd/compute-gmx-mmpbsa@" in mmpbsa
