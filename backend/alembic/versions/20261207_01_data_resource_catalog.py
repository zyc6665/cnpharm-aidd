"""专业数据资源目录（DATA-04 / H-02 / D-06）

Revision ID: 20261207_01
Revises: 20261202_01
Create Date: 2026-12-07

新增两张对齐《附件2-数据库设计方案》的表：

* ``data_resource``：平台级专业研发数据资源统一编目（来源、版本、更新状态、
  使用范围与限制、可见性、软删除、乐观锁）；
* ``data_resource_ref``：资源与项目/靶点/候选物/化合物/数据集的关联。

跨方言口径：只使用 ``String`` / ``Text`` / ``DateTime`` / ``Integer`` 通用类型与
``CURRENT_TIMESTAMP`` 默认值，PostgreSQL、SQLite、达梦 8 均可直接执行；不引入
JSONB / UUID / ARRAY 等 PG 专有类型。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20261207_01"
down_revision = "20261202_01"
branch_labels = None
depends_on = None


def _table_names(bind) -> set[str]:
    return set(sa.inspect(bind).get_table_names())


def _create_data_resource(bind) -> None:
    if "data_resource" in _table_names(bind):
        return
    op.create_table(
        "data_resource",
        sa.Column("resource_id", sa.String(length=40), nullable=False),
        sa.Column("resource_code", sa.String(length=64), nullable=False),
        sa.Column("resource_name", sa.String(length=200), nullable=False),
        sa.Column("resource_type", sa.String(length=32), nullable=False),
        sa.Column("source_org", sa.String(length=200), nullable=True),
        sa.Column("source_url", sa.String(length=1000), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("resource_version", sa.String(length=64), nullable=True),
        sa.Column(
            "update_status",
            sa.String(length=16),
            nullable=False,
            server_default="CURRENT",
        ),
        sa.Column("update_frequency", sa.String(length=64), nullable=True),
        sa.Column("scope_description", sa.Text(), nullable=True),
        sa.Column("usage_restriction", sa.Text(), nullable=True),
        sa.Column("license_note", sa.String(length=1000), nullable=True),
        sa.Column(
            "visibility",
            sa.String(length=16),
            nullable=False,
            server_default="PLATFORM",
        ),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default="ACTIVE",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.PrimaryKeyConstraint("resource_id", name="pk_data_resource"),
    )
    op.create_index(
        "idx_data_resource_resource_code",
        "data_resource",
        ["resource_code"],
        unique=True,
    )
    op.create_index(
        "idx_data_resource_resource_type_status",
        "data_resource",
        ["resource_type", "status"],
        unique=False,
    )
    op.create_index(
        "idx_data_resource_resource_name",
        "data_resource",
        ["resource_name"],
        unique=False,
    )


def _create_data_resource_ref(bind) -> None:
    if "data_resource_ref" in _table_names(bind):
        return
    op.create_table(
        "data_resource_ref",
        sa.Column("resource_ref_id", sa.String(length=40), nullable=False),
        sa.Column("resource_id", sa.String(length=40), nullable=False),
        sa.Column("ref_type", sa.String(length=16), nullable=False),
        sa.Column("ref_id", sa.String(length=40), nullable=False),
        sa.Column("project_id", sa.String(length=40), nullable=True),
        sa.Column("usage_note", sa.String(length=1000), nullable=True),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(
            ["resource_id"],
            ["data_resource.resource_id"],
            name="fk_data_resource_ref_resource_id",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name="fk_data_resource_ref_project_id",
        ),
        sa.PrimaryKeyConstraint("resource_ref_id", name="pk_data_resource_ref"),
        sa.UniqueConstraint(
            "resource_id",
            "ref_type",
            "ref_id",
            name="uq_data_resource_ref_resource_type_ref",
        ),
    )
    # ``resource_id`` 的查询走唯一约束 ``(resource_id, ref_type, ref_id)`` 的
    # 前导列即可，不再建单列索引，避免冗余索引被索引治理守护测试拦截。
    op.create_index(
        "ix_data_resource_ref_project_id",
        "data_resource_ref",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "ix_data_resource_ref_ref_type_ref_id",
        "data_resource_ref",
        ["ref_type", "ref_id"],
        unique=False,
    )


def upgrade() -> None:
    bind = op.get_bind()
    _create_data_resource(bind)
    _create_data_resource_ref(bind)


def downgrade() -> None:
    bind = op.get_bind()
    tables = _table_names(bind)
    if "data_resource_ref" in tables:
        op.drop_table("data_resource_ref")
    if "data_resource" in tables:
        op.drop_table("data_resource")
