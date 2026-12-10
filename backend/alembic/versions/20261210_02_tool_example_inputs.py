"""Create ``tool_example_inputs`` for uploaded tool example inputs (#312).

Revision ID: 20261210_02
Revises: 20261210_01

Tool examples used to be resolved from the repository ``example/`` directory at
runtime, but the backend image builds from ``backend/`` only, so the container
never saw that directory. #312 moves examples into object storage, uploaded by
an administrator for a specific tool version. This revision only adds the
metadata table; file bytes stay in ``files`` and the API piece lands separately.

幂等判断
--------
基线迁移 ``20260624_01`` 用 ``Base.metadata.create_all()`` 从**当前模型**建表，因此
新库在跑到本迁移前就已经有 ``tool_example_inputs``。在线执行时先探测表是否存在，
存在则跳过；离线 ``--sql``（DM8 交付要求）拿不到可 inspect 的连接，直接生成 DDL。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20261210_02"
down_revision = "20261210_01"
branch_labels = None
depends_on = None


TABLE_NAME = "tool_example_inputs"


def _is_offline() -> bool:
    """``--sql`` 模式下 ``op.get_bind()`` 是 MockConnection，不能 inspect。"""
    return bool(op.get_context().as_sql)


def _existing_tables() -> set[str]:
    if _is_offline():
        return set()
    return set(sa.inspect(op.get_bind()).get_table_names())


def _create_table() -> None:
    if TABLE_NAME in _existing_tables():
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("tool_version_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.String(length=36), nullable=True),
        # 与 TimestampMixin 保持一致：不写 server_default，时间戳由 ORM 写入。
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["tool_version_id"], ["tool_versions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "tool_version_id",
            "name",
            name="uq_tool_example_inputs_version_name",
        ),
    )


def upgrade() -> None:
    _create_table()


def downgrade() -> None:
    if not _is_offline() and TABLE_NAME not in _existing_tables():
        return
    op.drop_table(TABLE_NAME)
