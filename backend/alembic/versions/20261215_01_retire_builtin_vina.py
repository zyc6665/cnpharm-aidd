"""下架 builtin-vina-docking 旧工具行

Revision ID: 20261215_01
Revises: 20261212_01
Create Date: 2026-12-15

PR #428（toolchain 拆分 4/5）删除了 builtin 执行器，`builtin-vina-docking` 的旧行
若继续 ``published``，前端对接页仍会以该 slug 判定「内置 Vina」可用，用户选中后
提交必得 422。20261212_01 当时刻意保留了该行等前端切换；但执行器已随本 PR 删除，
不能再留「UI 可选、提交必失败」的窗口。本迁移**无条件**下架该行（不依赖
``vina-docking`` 是否已发布），让前端落到未注册态（disabled + 提示）；正式入口
由 PR5 前端切到 ``vina-docking`` 后恢复。

与 20261212_01 使用独立的备份表，避免两段迁移的 downgrade 互相删除对方的备份。

回滚口径：``downgrade()`` 仅恢复工具行的 ``status``/``is_public`` 并清理备份表，
版本配置中的 ``config.type`` 仍是 ``builtin``。因此数据库回滚**仅在与代码同步回滚
到 #428 之前时持久有效**；若未回滚代码直接重启后端，启动期播种会自动再次下架
仍指向 retired builtin 的旧行（如需在当前代码版本临时保活，须显式设置环境变量
``AIDD_LEGACY_BUILTIN_RETIRE=false``）。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261215_01"
down_revision = "20261212_01"
branch_labels = None
depends_on = None

SLUG = "builtin-vina-docking"
BACKUP_TABLE = "builtin_vina_deprecation_backup"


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
    row = bind.execute(
        sa.text("SELECT id FROM tools WHERE slug = :slug"), {"slug": SLUG}
    ).first()
    if row is None:
        return
    bind.execute(
        sa.text(
            f"CREATE TABLE IF NOT EXISTS {BACKUP_TABLE} ("
            "id VARCHAR(64) PRIMARY KEY, slug VARCHAR(255), status VARCHAR(64), is_public BOOLEAN)"
        )
    )
    bind.execute(
        sa.text(
            f"INSERT INTO {BACKUP_TABLE} (id, slug, status, is_public) "
            "SELECT id, slug, status, is_public FROM tools WHERE slug = :slug "
            "ON CONFLICT (id) DO NOTHING"
        ),
        {"slug": SLUG},
    )
    bind.execute(
        sa.text(
            "UPDATE tools SET status = 'deprecated', is_public = false "
            "WHERE slug = :slug AND (status <> 'deprecated' OR is_public = true OR is_public IS NULL)"
        ),
        {"slug": SLUG},
    )


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tools(bind):
        return
    tables = set(sa.inspect(bind).get_table_names())
    # 启动播种下架的其余 builtin 行记录在独立备份表；完整回滚必须一并恢复，
    # 否则只回滚本迁移会出现「Vina 恢复、其他旧工具仍是 deprecated」的半回滚。
    if "deprecated_builtin_tool_backup" in tables:
        bind.execute(
            sa.text(
                "UPDATE tools SET "
                "status = (SELECT b.status FROM deprecated_builtin_tool_backup AS b WHERE b.id = tools.id), "
                "is_public = (SELECT b.is_public FROM deprecated_builtin_tool_backup AS b WHERE b.id = tools.id) "
                "WHERE EXISTS (SELECT 1 FROM deprecated_builtin_tool_backup AS b WHERE b.id = tools.id)"
            )
        )
        # 恢复后立即丢弃播种备份。若保留，下一次「升级→播种→回滚」会再次用最早
        # 的快照覆盖管理员后来手工改成的 draft/private，造成回滚幂等性错误。
        bind.execute(sa.text("DROP TABLE deprecated_builtin_tool_backup"))
    if BACKUP_TABLE not in tables:
        # 没有备份说明本次 upgrade 没有备份过任何行，不擅自改状态。
        return
    bind.execute(
        sa.text(
            "UPDATE tools SET "
            "status = (SELECT b.status FROM " + BACKUP_TABLE + " AS b WHERE b.id = tools.id), "
            "is_public = (SELECT b.is_public FROM " + BACKUP_TABLE + " AS b WHERE b.id = tools.id) "
            f"WHERE EXISTS (SELECT 1 FROM {BACKUP_TABLE} AS b WHERE b.id = tools.id)"
        )
    )
    bind.execute(sa.text(f"DROP TABLE {BACKUP_TABLE}"))
