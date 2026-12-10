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
新库在跑到本迁移前就已经有 ``tool_example_inputs``。``_existing_tables()`` /
``_index_names()`` 保证表/索引已存在时跳过，与 ``20261028_03`` 等迁移同一口径。
downgrade 逆序 drop 索引再 drop 表。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20261210_02"
down_revision = "20261210_01"
branch_labels = None
depends_on = None


TABLE_NAME = "tool_example_inputs"
TOOL_INDEX = "ix_tool_example_inputs_tool_id"


def _existing_tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _index_names(table_name: str) -> set[str]:
    if table_name not in _existing_tables():
        return set()
    return {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(table_name)}


def _create_table() -> None:
    if TABLE_NAME in _existing_tables():
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("tool_id", sa.String(length=36), nullable=False),
        sa.Column("tool_version_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.String(length=36), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(["tool_id"], ["tools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["tool_version_id"], ["tool_versions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "tool_version_id",
            "name",
            name="uq_tool_example_inputs_version_name",
        ),
    )


def upgrade() -> None:
    _create_table()
    if TOOL_INDEX not in _index_names(TABLE_NAME):
        op.create_index(TOOL_INDEX, TABLE_NAME, ["tool_id"], unique=False)


def downgrade() -> None:
    if TABLE_NAME not in _existing_tables():
        return
    if TOOL_INDEX in _index_names(TABLE_NAME):
        op.drop_index(TOOL_INDEX, table_name=TABLE_NAME)
    op.drop_table(TABLE_NAME)
