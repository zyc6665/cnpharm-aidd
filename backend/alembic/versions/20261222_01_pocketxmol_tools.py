"""落库 PocketXMol 双工具包（小分子设计 / 多肽设计）。

Revision ID: 20261222_01
Revises: 20261215_01
Create Date: 2026-12-22

启动期 ``platform_tool_seeding`` 已把 PocketXMol 的两个 ToolPackage 纳入必备
slug，但存量库升级后尚未重启应用时仍需可直接看到这两个 ``published`` 工具。
本迁移复用 ``platform_tool_seeding`` 的同步核心，只针对两个新 slug 做幂等
upsert（复用其 ``_spec_from_model`` / ``_insert_tool`` / ``_update_tool``），
保持与启动期播种完全一致的 config / manifest / 时限 / 分类。

无 owner 时与其它种子迁移一致跳过（新建空库由启动期播种在建出首个 admin 后
补齐）。

``downgrade()`` 安全清理这两个新工具：仅当没有任务或制品版本引用它们时删除
工具版本与工具行；已有引用时保留不动，避免破坏历史任务外键。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261222_01"
down_revision = "20261215_01"
branch_labels = None
depends_on = None

POCKETXMOL_SLUGS = (
    "pocketxmol-pocket-ligand-generation",
    "pocketxmol-peptide-design",
)


def _table_names(bind) -> set[str]:
    return set(sa.inspect(bind).get_table_names())


def _has_seed_tables(bind) -> bool:
    return {"tools", "tool_versions", "users"}.issubset(_table_names(bind))


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_seed_tables(bind):
        return

    from app.common.time import utcnow
    from app.services.platform_tool_seeding import (
        _insert_tool,
        _is_up_to_date,
        _sync_model_family_categories,
        _update_tool,
        build_platform_tool_specs,
        resolve_owner_id,
    )

    owner_id = resolve_owner_id(bind)
    if owner_id is None:
        return

    specs = {
        spec.slug: spec
        for spec in build_platform_tool_specs()
        if spec.slug in POCKETXMOL_SLUGS
    }
    missing = [slug for slug in POCKETXMOL_SLUGS if slug not in specs]
    if missing:
        raise RuntimeError(f"PocketXMol tool specs missing from seeding: {missing}")

    now = utcnow()
    for slug in POCKETXMOL_SLUGS:
        spec = specs[slug]
        row = bind.execute(
            sa.text(
                "SELECT id, current_version_id, status, is_public FROM tools WHERE slug = :slug"
            ),
            {"slug": slug},
        ).first()
        if row is None:
            _insert_tool(bind, spec, owner_id, now)
            continue
        if _is_up_to_date(bind, spec, row):
            continue
        current_version_number = None
        if row[1]:
            version_row = bind.execute(
                sa.text("SELECT version FROM tool_versions WHERE id = :id"),
                {"id": str(row[1])},
            ).first()
            current_version_number = version_row[0] if version_row else None
        version_id = (
            str(row[1])
            if row[1] and current_version_number == spec.version
            else None
        )
        _update_tool(
            bind,
            spec,
            tool_id=str(row[0]),
            version_id=version_id,
            owner_id=owner_id,
            now=now,
        )
    _sync_model_family_categories(bind, now)


def _referenced_by_history(bind, tool_id: str, version_ids: list[str], tables: set[str]) -> bool:
    if "tasks" in tables:
        if version_ids:
            placeholders = ", ".join(f":v{index}" for index in range(len(version_ids)))
            params = {"tool_id": tool_id}
            params.update({f"v{index}": value for index, value in enumerate(version_ids)})
            row = bind.execute(
                sa.text(
                    f"SELECT 1 FROM tasks WHERE tool_id = :tool_id "
                    f"OR tool_version_id IN ({placeholders}) LIMIT 1"
                ),
                params,
            ).first()
        else:
            row = bind.execute(
                sa.text("SELECT 1 FROM tasks WHERE tool_id = :tool_id LIMIT 1"),
                {"tool_id": tool_id},
            ).first()
        if row is not None:
            return True
    if "artifact_versions" in tables and version_ids:
        placeholders = ", ".join(f":v{index}" for index in range(len(version_ids)))
        params = {f"v{index}": value for index, value in enumerate(version_ids)}
        row = bind.execute(
            sa.text(
                "SELECT 1 FROM artifact_versions "
                f"WHERE source_tool_version_id IN ({placeholders}) LIMIT 1"
            ),
            params,
        ).first()
        if row is not None:
            return True
    return False


def downgrade() -> None:
    bind = op.get_bind()
    tables = _table_names(bind)
    if "tools" not in tables:
        return
    for slug in POCKETXMOL_SLUGS:
        tool = bind.execute(
            sa.text("SELECT id FROM tools WHERE slug = :slug"), {"slug": slug}
        ).first()
        if tool is None:
            continue
        tool_id = str(tool[0])
        version_ids = [
            str(row[0])
            for row in bind.execute(
                sa.text("SELECT id FROM tool_versions WHERE tool_id = :tool_id"),
                {"tool_id": tool_id},
            ).all()
        ]
        if _referenced_by_history(bind, tool_id, version_ids, tables):
            # 已有历史任务/制品引用：保留工具与版本，避免破坏外键与审计链。
            continue
        for table, column in (
            ("tool_tag_map", "tool_id"),
            ("tool_workbench_group_mappings", "tool_id"),
            ("tool_favorites", "tool_id"),
            ("tool_statistics", "tool_id"),
            ("tool_capabilities", "tool_id"),
            ("tool_example_inputs", "tool_version_id"),
        ):
            if table not in tables:
                continue
            if column == "tool_id":
                bind.execute(
                    sa.text(f"DELETE FROM {table} WHERE tool_id = :tool_id"),
                    {"tool_id": tool_id},
                )
            elif version_ids:
                placeholders = ", ".join(
                    f":v{index}" for index in range(len(version_ids))
                )
                params = {
                    f"v{index}": value for index, value in enumerate(version_ids)
                }
                bind.execute(
                    sa.text(
                        f"DELETE FROM {table} "
                        f"WHERE {column} IN ({placeholders})"
                    ),
                    params,
                )
        bind.execute(
            sa.text("DELETE FROM tool_versions WHERE tool_id = :tool_id"),
            {"tool_id": tool_id},
        )
        bind.execute(
            sa.text("DELETE FROM tools WHERE id = :tool_id"),
            {"tool_id": tool_id},
        )
