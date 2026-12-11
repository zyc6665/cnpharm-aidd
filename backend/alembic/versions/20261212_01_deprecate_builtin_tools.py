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

BUILTIN_SLUGS = (
    "builtin-ligand-preparation",
    "builtin-protein-preparation",
    "builtin-rdkit-conformer",
    "builtin-rdkit-properties",
    "builtin-sdf-to-pdb",
    "builtin-sdf-to-smiles-csv",
    "builtin-vina-docking",
)


def _has_tools(bind) -> bool:
    return "tools" in set(sa.inspect(bind).get_table_names())


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_tools(bind):
        return
    bind.execute(
        sa.text(
            "UPDATE tools SET status = 'deprecated', is_public = false "
            "WHERE slug IN :slugs"
        ).bindparams(sa.bindparam("slugs", expanding=True)),
        {"slugs": list(BUILTIN_SLUGS)},
    )


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tools(bind):
        return
    bind.execute(
        sa.text(
            "UPDATE tools SET status = 'published', is_public = true "
            "WHERE slug IN :slugs"
        ).bindparams(sa.bindparam("slugs", expanding=True)),
        {"slugs": list(BUILTIN_SLUGS)},
    )
