"""LDDM 契约暴露 ``linking`` 生成模式（片段连接）。

Revision ID: 20261201_02
Revises: 20261201_01
Create Date: 2026-12-01

上游 LDDM 没有独立的 linker 模式：``scripts/sample.py design --ligand <sdf>``
在同一条 SDF 记录里读到多个不连通片段时，会把所有片段原子标成 known，只在
片段之间生成新原子。平台的 ``lddm_platform.py`` 也早就把 ``linking`` 归一成
``fragment`` 并原样传给 ``--ligand``，但工具契约的 ``generation_mode`` 枚举里
没有 ``linking``，前端无法把“片段连接”作为一个正式模式暴露出来。

本迁移只给契约枚举补 ``linking``，同时推进补丁版本；不换镜像 digest，
也不需要重建 LDDM 镜像。LDDM 不在 ``platform_tool_seeding.py`` 的必备清单里，
新环境仍通过 ToolPackage v2 导入 ``example/lddm/tool-package/tool.yaml``
（该文件已同步到 1.0.2）；本迁移负责把已存在的库原地升级。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json

import sqlalchemy as sa
from alembic import op

revision = "20261201_02"
down_revision = "20261201_01"
branch_labels = None
depends_on = None

SLUG = "lddm-pocket-ligand-generation"
PREV_VERSION = "1.0.1-k8s-gpu"
NEW_VERSION = "1.0.2-k8s-gpu"
PREV_CHANGELOG = "Registered from Tool Package lddm-pocket-ligand-generation@1.0.1"
NEW_CHANGELOG = (
    "新增 linking 生成模式：同一条 SDF 记录内两个不连通片段之间生成连接子；"
    "适配器沿用 design --ligand 路径，镜像无需重建"
)
LINKING = "linking"


def _has_tables(bind) -> bool:
    names = set(sa.inspect(bind).get_table_names())
    return {"tools", "tool_versions"}.issubset(names)


def _load_config(raw) -> dict | None:
    if isinstance(raw, dict):
        return dict(raw)
    try:
        parsed = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _patch_schema(schema: object, *, forward: bool) -> bool:
    if not isinstance(schema, dict):
        return False
    props = schema.get("properties")
    if not isinstance(props, dict):
        return False
    mode = props.get("generation_mode")
    if not isinstance(mode, dict):
        return False
    enum = mode.get("enum")
    if not isinstance(enum, list):
        return False
    if forward:
        if LINKING in enum:
            return False
        # 放在 fragment 之后、dock 之前，保持“生长 → 连接 → 对接”的阅读顺序。
        insert_at = enum.index("fragment") + 1 if "fragment" in enum else len(enum)
        enum.insert(insert_at, LINKING)
        return True
    if LINKING not in enum:
        return False
    enum.remove(LINKING)
    return True


def _rewrite(bind, *, forward: bool) -> None:
    row = bind.execute(
        sa.text(
            "SELECT v.id, v.config FROM tools t "
            "JOIN tool_versions v ON v.id = t.current_version_id "
            "WHERE t.slug = :slug"
        ),
        {"slug": SLUG},
    ).first()
    if not row:
        return

    version_id = str(row[0])
    config = _load_config(row[1])
    if config is None:
        return

    changed = _patch_schema(config.get("parameters_schema"), forward=forward)
    manifest = config.get("tool_package_manifest")
    if isinstance(manifest, dict):
        changed = _patch_schema(manifest.get("parameters_schema"), forward=forward) or changed
    if not changed:
        return

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    config_expr = "CAST(:config AS json)" if bind.dialect.name == "postgresql" else ":config"
    bind.execute(
        sa.text(
            f"UPDATE tool_versions SET version = :version, changelog = :changelog, "
            f"config = {config_expr}, updated_at = :now WHERE id = :id"
        ),
        {
            "id": version_id,
            "version": NEW_VERSION if forward else PREV_VERSION,
            "changelog": NEW_CHANGELOG if forward else PREV_CHANGELOG,
            "config": json.dumps(config, ensure_ascii=False),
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
