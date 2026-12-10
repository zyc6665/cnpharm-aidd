"""刷新 gromacs-md 与 autodock-vina-docking 的默认镜像摘要

Revision ID: 20261210_01
Revises: 20261209_03
Create Date: 2026-12-10

背景：
1. ``gromacs-md``（``compute-gromacs:1.1.0``）已在内网 registry 升级为
   ``sha256:1da55480...``（包含多步 PBC ``whole→nojump→center``、3D 轨迹
   ``rot+trans`` 叠合以及 MDTraj ``n_atoms`` 修复），但 ``20261127_01`` 与
   ``platform_tool_seeding`` 仍钉在旧摘要 ``sha256:24ebbfdd...``，导致后端重启
   seeding 时会把数据库中的摘要覆写回旧版。
2. ``autodock-vina-docking``（``compute-vina:1.2.0``）已在 #281 合入参考配体 3D
   药效团过滤支持并推送 ``sha256:775f9b7d...``，但数据库与 seeding 仍停在
   ``1.1.0``（``sha256:0b56ecb...``）。

本迁移与 ``platform_tool_seeding.py`` 同步将两个工具的默认摘要升级到最新稳定版，
并保留对称 ``downgrade()`` 以便回滚。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json

import sqlalchemy as sa
from alembic import op

revision = "20261210_01"
down_revision = "20261209_03"
branch_labels = None
depends_on = None

UPDATES: dict[str, dict[str, str | None]] = {
    "gromacs-md": {
        "old_version": "1.1.0",
        "new_version": "1.1.0",
        "old_digest": "sha256:24ebbfdd094a08f00f02bfca1147f3430ebf6e0a146b82e62b7943095794ae68",
        "new_digest": "sha256:1da55480a19a8ceec127b3456156d10cd0032b92ea454f49a63a27d5c32c73d5",
        "old_changelog": (
            "镜像 1.1.0：内置 AmberTools/acpype 与 ProLIF/MDAnalysis/MDTraj，"
            "支持蛋白-小分子复合物 MD 与轨迹相互作用分析（contacts.csv / interactions.json）"
        ),
        "new_changelog": (
            "1.1.0 镜像重建：多步 PBC（whole→nojump→center）+ 3D 轨迹 rot+trans 叠合及 MDTraj n_atoms 修复"
        ),
    },
    "autodock-vina-docking": {
        "old_version": "1.1.0",
        "new_version": "1.2.0",
        "old_digest": "sha256:0b56ecb14a17556927bbfdc222366391799729154a1e4c41d9c11a0aa0cf052b",
        "new_digest": "sha256:775f9b7d6c1da5c728bc316f196815971f5a1c9c6a81754dbd9a5c35f7285ed0",
        "old_changelog": "真实 Vina 筛选漏斗（支持药效团特征下限与打分过滤、CSV/SDF 双配体输入）",
        "new_changelog": "Vina 1.2.0：支持参考配体 3D 药效团过滤（pharmacophore_filter）",
    },
}


def _as_json_text(value) -> str:
    if value is None:
        return "{}"
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _has_tables(bind) -> bool:
    names = set(sa.inspect(bind).get_table_names())
    return {"tools", "tool_versions"}.issubset(names)


def _replace_digest_in_config(config_text: str, source: str, target: str) -> tuple[str, bool]:
    """只替换已知镜像引用字段里的 digest，不碰描述等自由文本。"""
    try:
        config = json.loads(config_text)
    except (TypeError, ValueError):
        return config_text, False
    if not isinstance(config, dict):
        return config_text, False

    changed = False

    def swap(value):
        nonlocal changed
        if isinstance(value, str) and source in value:
            changed = True
            return value.replace(source, target)
        return value

    if "image" in config:
        config["image"] = swap(config["image"])

    manifest = config.get("tool_package_manifest")
    if isinstance(manifest, dict):
        runtime = manifest.get("runtime")
        if isinstance(runtime, dict):
            artifacts = runtime.get("artifacts")
            if isinstance(artifacts, dict):
                for slot in ("primary", "fallback"):
                    entry = artifacts.get(slot)
                    if isinstance(entry, dict):
                        for key in ("image", "image_digest"):
                            if key in entry:
                                entry[key] = swap(entry[key])
        variants = manifest.get("variants")
        if isinstance(variants, list):
            for variant in variants:
                if isinstance(variant, dict):
                    for key in ("image", "image_digest"):
                        if key in variant:
                            variant[key] = swap(variant[key])

    if not changed:
        return config_text, False
    return json.dumps(config, ensure_ascii=False), True


def _rewrite(bind, *, forward: bool) -> None:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    config_expr = "CAST(:config AS json)" if bind.dialect.name == "postgresql" else ":config"

    for slug, spec in UPDATES.items():
        row = bind.execute(
            sa.text(
                "SELECT v.id, v.config FROM tools t "
                "JOIN tool_versions v ON v.id = t.current_version_id "
                "WHERE t.slug = :slug"
            ),
            {"slug": slug},
        ).first()
        if not row:
            continue

        version_id = str(row[0])
        source = str(spec["old_digest"] if forward else spec["new_digest"])
        target = str(spec["new_digest"] if forward else spec["old_digest"])
        config, changed = _replace_digest_in_config(_as_json_text(row[1]), source, target)
        if not changed:
            continue

        new_version = spec["new_version"] if forward else spec["old_version"]
        new_changelog = spec["new_changelog"] if forward else spec["old_changelog"]

        if new_changelog is not None:
            bind.execute(
                sa.text(
                    f"UPDATE tool_versions SET version = :version, changelog = :changelog, "
                    f"config = {config_expr}, updated_at = :now WHERE id = :id"
                ),
                {
                    "id": version_id,
                    "version": new_version,
                    "changelog": new_changelog,
                    "config": config,
                    "now": now,
                },
            )
        else:
            bind.execute(
                sa.text(
                    f"UPDATE tool_versions SET version = :version, "
                    f"config = {config_expr}, updated_at = :now WHERE id = :id"
                ),
                {
                    "id": version_id,
                    "version": new_version,
                    "config": config,
                    "now": now,
                },
            )


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite(bind, forward=True)


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite(bind, forward=False)
