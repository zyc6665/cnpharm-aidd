"""内置 Vina 契约补充对接盒中心/尺寸参数

Revision ID: 20261211_02
Revises: 20261211_01
Create Date: 2026-12-11

背景：
``builtin-vina-docking`` 原先没有 ``parameters_schema``/``input_schema``，对接盒只能由
配体坐标推断；多分子或配体未与受体对齐时会搜错口袋。代码侧已在
``app/services/aidd_builtin_tools.py`` 增加盒参数定义，但已安装实例的
``tool_versions.config`` 不会因升级自动更新，本迁移负责回填。
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op

revision = "20261211_02"
down_revision = "20261211_01"
branch_labels = None
depends_on = None

SLUG = "builtin-vina-docking"

BOX_SCHEMA: dict = {
    "type": "object",
    "description": "对接搜索盒：优先使用口袋中心/尺寸；未填中心时回退到配体坐标。",
    "properties": {
        "center_x": {"type": "number", "title": "口袋中心 X (Å)"},
        "center_y": {"type": "number", "title": "口袋中心 Y (Å)"},
        "center_z": {"type": "number", "title": "口袋中心 Z (Å)"},
        "size_x": {"type": "number", "title": "搜索盒边长 X (Å)", "minimum": 1, "maximum": 126, "default": 22},
        "size_y": {"type": "number", "title": "搜索盒边长 Y (Å)", "minimum": 1, "maximum": 126, "default": 22},
        "size_z": {"type": "number", "title": "搜索盒边长 Z (Å)", "minimum": 1, "maximum": 126, "default": 22},
    },
    "required": [],
    "additionalProperties": False,
    "allOf": [
        {
            "if": {
                "anyOf": [
                    {"required": ["center_x"]},
                    {"required": ["center_y"]},
                    {"required": ["center_z"]},
                ]
            },
            "then": {"required": ["center_x", "center_y", "center_z"]},
        }
    ],
}


def _load_config(value) -> dict | None:
    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def _backfill_config(value, *, forward: bool) -> tuple[dict | None, bool]:
    """返回 (新配置, 是否变化)；仅在字段缺失时补齐，回滚只删与自身完全一致的值。"""
    config = _load_config(value)
    if config is None or config.get("builtin_slug") != SLUG:
        return config, False
    changed = False
    for key in ("parameters_schema", "input_schema"):
        if forward:
            if not config.get(key):
                config[key] = json.loads(json.dumps(BOX_SCHEMA))
                changed = True
        elif config.get(key) == BOX_SCHEMA:
            config.pop(key, None)
            changed = True
    return config, changed


def _has_tables(bind) -> bool:
    names = set(sa.inspect(bind).get_table_names())
    return {"tools", "tool_versions"}.issubset(names)


def _tool_version_rows(bind) -> list[tuple[str, object]]:
    if not _has_tables(bind):
        return []
    rows = bind.execute(
        sa.text(
            "SELECT v.id, v.config FROM tool_versions v "
            "JOIN tools t ON t.id = v.tool_id WHERE t.slug = :slug"
        ),
        {"slug": SLUG},
    ).fetchall()
    return [(row[0], row[1]) for row in rows]


def upgrade() -> None:
    bind = op.get_bind()
    for version_id, raw_config in _tool_version_rows(bind):
        config, changed = _backfill_config(raw_config, forward=True)
        if changed and config is not None:
            bind.execute(
                sa.text("UPDATE tool_versions SET config = :config WHERE id = :id"),
                {"config": json.dumps(config, ensure_ascii=False), "id": version_id},
            )


def downgrade() -> None:
    bind = op.get_bind()
    for version_id, raw_config in _tool_version_rows(bind):
        config, changed = _backfill_config(raw_config, forward=False)
        if changed and config is not None:
            bind.execute(
                sa.text("UPDATE tool_versions SET config = :config WHERE id = :id"),
                {"config": json.dumps(config, ensure_ascii=False), "id": version_id},
            )
