"""蛋白结构表增加可空展示名 display_name。

Revision ID: 20261228_01
Revises: 20261222_01
Create Date: 2026-12-28

用于全站统一下拉框与项目数据空间的蛋白结构展示名称（物理文件名与 SHA-256
保持不可变）；``display_name`` 为空时由接口联查 ``files.filename`` 或前端默认回退。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261228_01"
down_revision = "20261222_01"
branch_labels = None
depends_on = None


def _has_table(bind, table_name: str) -> bool:
    return table_name in sa.inspect(bind).get_table_names()


def _has_column(bind, table_name: str, column_name: str) -> bool:
    inspector = sa.inspect(bind)
    if table_name not in inspector.get_table_names():
        return False
    return any(col["name"] == column_name for col in inspector.get_columns(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_table(bind, "protein_structures"):
        return
    if _has_column(bind, "protein_structures", "display_name"):
        return
    with op.batch_alter_table("protein_structures") as batch_op:
        batch_op.add_column(sa.Column("display_name", sa.String(length=255), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_table(bind, "protein_structures"):
        return
    if not _has_column(bind, "protein_structures", "display_name"):
        return
    with op.batch_alter_table("protein_structures") as batch_op:
        batch_op.drop_column("display_name")
