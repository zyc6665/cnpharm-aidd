"""20261210_01 迁移守卫：gromacs-md 与 autodock-vina-docking 镜像摘要升级与回滚。"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

from sqlalchemy import create_engine, text

from app.services.platform_tool_seeding import build_platform_tool_specs

_MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "backend"
    / "alembic"
    / "versions"
    / "20261210_01_refresh_gromacs_and_vina_digests.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location("m20261210_01", _MIGRATION_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_seeded_gromacs_and_vina_pin_latest_digests() -> None:
    mod = _load_migration()
    specs = {spec.slug: spec for spec in build_platform_tool_specs()}

    for slug, info in mod.UPDATES.items():
        spec = specs[slug]
        assert spec.version == info["new_version"]
        new_digest = str(info["new_digest"])
        assert spec.config["image"].endswith(f"@{new_digest}")
        manifest = spec.config["tool_package_manifest"]
        for slot in ("primary", "fallback"):
            entry = manifest["runtime"]["artifacts"][slot]
            assert entry["image_digest"] == new_digest
            assert entry["image"].endswith(f"@{new_digest}")
        for variant in manifest["variants"]:
            if variant.get("image"):
                assert variant["image"].endswith(f"@{new_digest}")


def test_refresh_digests_migration_round_trip() -> None:
    mod = _load_migration()
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE tools (id TEXT PRIMARY KEY, slug TEXT, current_version_id TEXT)"))
        conn.execute(
            text(
                "CREATE TABLE tool_versions ("
                "id TEXT PRIMARY KEY, tool_id TEXT, version TEXT, changelog TEXT, "
                "config TEXT, updated_at TEXT)"
            )
        )
        for idx, (slug, info) in enumerate(mod.UPDATES.items(), start=1):
            tid = f"tool-{idx}"
            vid = f"ver-{idx}"
            old_digest = str(info["old_digest"])
            cfg = {
                "image": f"10.202.2.228:30500/aidd/compute-{slug}@{old_digest}",
                "tool_package_manifest": {
                    "runtime": {
                        "artifacts": {
                            "primary": {"image": f"repo@{old_digest}", "image_digest": old_digest},
                            "fallback": {"image": f"repo@{old_digest}", "image_digest": old_digest},
                        }
                    },
                    "variants": [{"image": f"repo@{old_digest}"}],
                },
            }
            conn.execute(
                text("INSERT INTO tools (id, slug, current_version_id) VALUES (:id, :slug, :vid)"),
                {"id": tid, "slug": slug, "vid": vid},
            )
            conn.execute(
                text(
                    "INSERT INTO tool_versions (id, tool_id, version, changelog, config, updated_at) "
                    "VALUES (:id, :tid, :ver, :cl, :cfg, '2026-12-01')"
                ),
                {
                    "id": vid,
                    "tid": tid,
                    "ver": info["old_version"],
                    "cl": info["old_changelog"] or "initial",
                    "cfg": json.dumps(cfg),
                },
            )

        mod._rewrite(conn, forward=True)
        for idx, (slug, info) in enumerate(mod.UPDATES.items(), start=1):
            row = conn.execute(
                text("SELECT version, changelog, config FROM tool_versions WHERE id = :id"),
                {"id": f"ver-{idx}"},
            ).first()
            assert row is not None
            assert row[0] == info["new_version"]
            if info["new_changelog"] is not None:
                assert row[1] == info["new_changelog"]
            assert str(info["new_digest"]) in row[2]
            assert str(info["old_digest"]) not in row[2]

        mod._rewrite(conn, forward=False)
        for idx, (slug, info) in enumerate(mod.UPDATES.items(), start=1):
            row = conn.execute(
                text("SELECT version, changelog, config FROM tool_versions WHERE id = :id"),
                {"id": f"ver-{idx}"},
            ).first()
            assert row is not None
            assert row[0] == info["old_version"]
            if info["old_changelog"] is not None:
                assert row[1] == info["old_changelog"]
            assert str(info["old_digest"]) in row[2]
            assert str(info["new_digest"]) not in row[2]


def test_seeding_skips_version_update_when_digest_already_customized() -> None:
    mod = _load_migration()
    custom_digest = "sha256:" + "f" * 64
    model = {
        "version": "1.1.0",
        "changelog": "custom changelog",
        "config": {
            "image": f"10.202.2.228:30500/aidd/compute-vina@{custom_digest}",
        },
    }
    spec = mod.UPDATES["autodock-vina-docking"]
    updated_cfg_text, changed = mod._replace_digest_in_config(
        json.dumps(model["config"], ensure_ascii=False),
        str(spec["old_digest"]),
        str(spec["new_digest"]),
    )
    assert changed is False
    if changed:
        model["config"] = json.loads(updated_cfg_text)
        if spec.get("new_version"):
            model["version"] = spec["new_version"]
        if spec.get("new_changelog") is not None:
            model["changelog"] = spec["new_changelog"]
    assert model["version"] == "1.1.0"
    assert model["changelog"] == "custom changelog"
