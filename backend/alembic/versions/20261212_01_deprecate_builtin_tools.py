"""下架旧 builtin 工具，改用标准 toolchain 工具

Revision ID: 20261212_01
Revises: 20261211_02
Create Date: 2026-12-12

平台不再保留「内置工具」：7 个 ``builtin-*`` 工具由通用 toolchain 镜像的
标准 Tool Package 取代（新 slug 不带 ``builtin-`` 前缀，由 seeding 建立）。
历史任务仍通过 ``tool_id`` 引用旧行，因此本迁移**不删除**旧工具，只置为
``deprecated`` 且不公开，避免它们继续出现在工具列表和选择器中。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261212_01"
down_revision = "20261211_02"
branch_labels = None
depends_on = None

# `builtin-vina-docking` 暂不下架：前端对接页仍以该 slug 判定内置 Vina 可用，
# 等 PR5 前端切到 `vina-docking` 后再单独下架，避免 #418/#419 合入后 UI 空窗。
DEPRECATED_BUILTIN_SLUGS = (
    "builtin-ligand-preparation",
    "builtin-protein-preparation",
    "builtin-rdkit-conformer",
    "builtin-rdkit-properties",
    "builtin-sdf-to-pdb",
    "builtin-sdf-to-smiles-csv",
)

# 只有对应的新标准工具已发布时才下架旧行，避免“新工具还不可用、旧工具已消失”的空窗。
REPLACEMENTS = {
    "builtin-ligand-preparation": "ligand-preparation",
    "builtin-protein-preparation": "protein-preparation",
    "builtin-rdkit-conformer": "rdkit-conformer",
    "builtin-rdkit-properties": "rdkit-properties",
    "builtin-sdf-to-pdb": "sdf-to-pdb",
    "builtin-sdf-to-smiles-csv": "sdf-to-smiles-csv",
}

BACKUP_TABLE = "builtin_tool_deprecation_backup"


def _has_tools(bind) -> bool:
    tables = set(sa.inspect(bind).get_table_names())
    if "tools" not in tables:
        return False
    columns = {column["name"] for column in sa.inspect(bind).get_columns("tools")}
    return {"status", "is_public"} <= columns


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_tools(bind):
        return
    bind.execute(
        sa.text(
            f"CREATE TABLE IF NOT EXISTS {BACKUP_TABLE} ("
            "id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), status VARCHAR(64), is_public BOOLEAN)"
        )
    )
    for old_slug, new_slug in REPLACEMENTS.items():
        replacement_ready = bind.execute(
            sa.text(
                "SELECT 1 FROM tools WHERE slug = :slug AND status = 'published' AND is_public = true"
            ),
            {"slug": new_slug},
        ).first()
        if replacement_ready is None:
            continue
        bind.execute(
            sa.text(
                f"INSERT INTO {BACKUP_TABLE} (id, slug, status, is_public) "
                "SELECT id, slug, status, is_public FROM tools WHERE slug = :slug "
                "ON CONFLICT (id) DO NOTHING"
            ),
            {"slug": old_slug},
        )
        bind.execute(
            sa.text(
                "UPDATE tools SET status = 'deprecated', is_public = false WHERE slug = :slug"
            ),
            {"slug": old_slug},
        )


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tools(bind):
        return
    backup_exists = BACKUP_TABLE in set(sa.inspect(bind).get_table_names())
    if backup_exists:
        bind.execute(
            sa.text(
                "UPDATE tools SET "
                "status = (SELECT b.status FROM " + BACKUP_TABLE + " AS b WHERE b.id = tools.id), "
                "is_public = (SELECT b.is_public FROM " + BACKUP_TABLE + " AS b WHERE b.id = tools.id) "
                f"WHERE EXISTS (SELECT 1 FROM {BACKUP_TABLE} AS b WHERE b.id = tools.id)"
            )
        )
        bind.execute(sa.text(f"DROP TABLE {BACKUP_TABLE}"))
    else:
        # 没有备份说明本次 upgrade 没有实际下架任何行，不擅自改状态。
        return
