"""Raise GROMACS MD step limit to 200 ns and add a trajectory output interval.

Revision ID: 20261130_01
Revises: 20261127_02
Create Date: 2026-11-30

``gromacs-md`` 的 ``nsteps.maximum`` 自 1.1.0 起一直是 500000（2 fs 下仅 1 ns），
而生产模拟常用 100~200 ns；API 建任务又不校验 schema，UI 上限与实际可跑时长长期
矛盾。本迁移把上限提到 100000000 步（2 fs 下 200 ns），并补一个 ``output_interval``
参数（默认 500 步，与历史 ``nstxout-compressed`` 一致），让长时程模拟能主动调大
输出间隔，避免轨迹文件按默认频率膨胀到上百 GB。

Downgrade 对称恢复 500000 步上限并移除 ``output_interval``。
"""

from __future__ import annotations

import copy
from datetime import datetime, timezone
import json

import sqlalchemy as sa
from alembic import op

revision = "20261130_01"
down_revision = "20261127_02"
branch_labels = None
depends_on = None

SLUG = "gromacs-md"
OLD_NSTEPS_MAX = 500000
NEW_NSTEPS_MAX = 100000000
OLD_NSTEPS_DESC = "2 fs/步；默认 2500 步 = 5 ps。"
NEW_NSTEPS_DESC = "2 fs/步；默认 2500 步 = 5 ps；上限 100000000 步 = 200 ns。"

OUTPUT_INTERVAL_PROPERTY = {
    "type": "integer",
    "minimum": 1,
    "maximum": 100000,
    "default": 500,
    "title": "轨迹输出间隔（步）",
    "description": (
        "每隔多少步写一帧轨迹与能量（默认 500 步，2 fs 下 1 ps/帧）。"
        "长时程模拟建议调大，避免轨迹文件膨胀到上百 GB。"
    ),
}


def _has_tables(bind) -> bool:
    names = set(sa.inspect(bind).get_table_names())
    return {"tools", "tool_versions"}.issubset(names)


def _load_config(raw) -> dict | None:
    if isinstance(raw, dict):
        return copy.deepcopy(raw)
    try:
        parsed = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def patch_gromacs_long_run_schema(schema: object, *, forward: bool) -> bool:
    """Apply the 200 ns step limit and output interval to one parameters_schema."""
    if not isinstance(schema, dict):
        return False
    props = schema.get("properties")
    if not isinstance(props, dict):
        return False
    changed = False
    nsteps = props.get("nsteps")
    if isinstance(nsteps, dict):
        if forward:
            if nsteps.get("maximum") != NEW_NSTEPS_MAX:
                nsteps["maximum"] = NEW_NSTEPS_MAX
                changed = True
            if nsteps.get("description") != NEW_NSTEPS_DESC:
                nsteps["description"] = NEW_NSTEPS_DESC
                changed = True
        else:
            if nsteps.get("maximum") != OLD_NSTEPS_MAX:
                nsteps["maximum"] = OLD_NSTEPS_MAX
                changed = True
            if nsteps.get("description") != OLD_NSTEPS_DESC:
                nsteps["description"] = OLD_NSTEPS_DESC
                changed = True
    if forward:
        if props.get("output_interval") != OUTPUT_INTERVAL_PROPERTY:
            props["output_interval"] = copy.deepcopy(OUTPUT_INTERVAL_PROPERTY)
            changed = True
    elif "output_interval" in props:
        props.pop("output_interval")
        changed = True
    return changed


def _rewrite_slug(bind, slug: str, patcher, *, forward: bool) -> None:
    row = bind.execute(
        sa.text(
            "SELECT v.id, v.config FROM tools t "
            "JOIN tool_versions v ON v.id = t.current_version_id "
            "WHERE t.slug = :slug"
        ),
        {"slug": slug},
    ).first()
    if not row:
        return

    version_id = str(row[0])
    config = _load_config(row[1])
    if config is None:
        return

    changed = patcher(config.get("parameters_schema"), forward=forward)
    manifest = config.get("tool_package_manifest")
    if isinstance(manifest, dict):
        changed = patcher(manifest.get("parameters_schema"), forward=forward) or changed
    if not changed:
        return

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    config_expr = "CAST(:config AS json)" if bind.dialect.name == "postgresql" else ":config"
    bind.execute(
        sa.text(f"UPDATE tool_versions SET config = {config_expr}, updated_at = :now WHERE id = :id"),
        {"id": version_id, "config": json.dumps(config, ensure_ascii=False), "now": now},
    )


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite_slug(bind, SLUG, patch_gromacs_long_run_schema, forward=True)


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite_slug(bind, SLUG, patch_gromacs_long_run_schema, forward=False)
