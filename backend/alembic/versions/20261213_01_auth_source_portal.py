"""扩展 users.auth_source 约束以支持统一身份认证（oidc / portal）。

背景
----
1. 标准 OIDC 回调写入 ``auth_source='oidc'``（PR #390 已实现），但
   ``ck_users_auth_source`` 仍只允许 ``local`` / ``ldap``，首次单点登录会被数据库
   直接拒绝。
2. 甲方统一认证门户（UAA OAuth2 变体）回调写入 ``auth_source='portal'``。

本迁移只扩展约束，不新增列：两种 SSO 身份都以 ``ldap_dn`` 作为外部键命名空间
（``oidc:{issuer 指纹}:{sub}`` / ``portal:{issuer 指纹}:{subject}``），已有的
部分唯一索引 ``uq_users_ldap_dn`` 足以保证一个门户身份只绑定一个账号。

downgrade
---------
把约束收窄回 ``('local','ldap')``。若库中仍有 ``oidc`` / ``portal`` 用户，收窄会让
这些账号无法登录，因此先检查并以可操作的错误拒绝回滚（不静默删数据，也不让
alembic_version 与真实 schema 不一致）。运维需先迁移/清理 SSO 账号再重试。

Revision ID: 20261213_01
Revises: 20261211_02
Create Date: 2026-12-13

迁移链协作
----------
#419 的 ``20261212_01_deprecate_builtin_tools`` 已改为挂在本迁移 ``20261213_01``
之下；本迁移是当前 main 头，后合只需保持单头，不要再把 #419 接回 ``20261211_02``。
"""

from __future__ import annotations

import re

import sqlalchemy as sa
from alembic import op


revision = "20261213_01"
down_revision = "20261211_02"
branch_labels = None
depends_on = None

USERS = "users"
AUTH_SOURCE_CHECK = "ck_users_auth_source"
AUTH_SOURCE_WIDE = "auth_source IN ('local', 'ldap', 'oidc', 'portal')"
AUTH_SOURCE_NARROW = "auth_source IN ('local', 'ldap')"

#: SQLite 的 batch 重建不保留自定义表达式索引，重建后按原定义补回。
EXPRESSION_INDEXES = (
    (
        "uq_users_username_lower",
        'CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_username_lower" '
        'ON "users" (lower(username))',
        'CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_username_lower" '
        'ON "users" (username COLLATE NOCASE)',
    ),
    (
        "uq_users_ldap_dn",
        'CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_ldap_dn" '
        'ON "users" (ldap_dn) WHERE ldap_dn IS NOT NULL',
        'CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_ldap_dn" '
        'ON "users" (ldap_dn) WHERE ldap_dn IS NOT NULL',
    ),
)

def _bind():
    return op.get_bind()


def _dialect() -> str:
    return _bind().dialect.name


def _is_offline() -> bool:
    """``alembic upgrade --sql`` 模式下没有真实连接，不能反射表结构。"""
    return bool(getattr(op.get_context(), "as_sql", False))


def _table_names() -> set[str]:
    return set(sa.inspect(_bind()).get_table_names())


def _column_names(table: str) -> set[str]:
    if table not in _table_names():
        return set()
    return {column["name"] for column in sa.inspect(_bind()).get_columns(table)}


def _index_names(table: str) -> set[str]:
    if table not in _table_names():
        return set()
    return {
        index["name"]
        for index in sa.inspect(_bind()).get_indexes(table)
        if index.get("name")
    }


def _check_sql(table: str) -> str | None:
    if table not in _table_names():
        return None
    for item in sa.inspect(_bind()).get_check_constraints(table):
        if item.get("name") == AUTH_SOURCE_CHECK:
            return " ".join(str(item.get("sqltext") or "").split())
    return None


def _recreate_expression_indexes() -> None:
    is_sqlite = _dialect() != "postgresql"
    existing = _index_names(USERS)
    for name, pg_sql, sqlite_sql in EXPRESSION_INDEXES:
        if name in existing:
            continue
        op.execute(sqlite_sql if is_sqlite else pg_sql)
    if "ix_users_username" not in _index_names(USERS):
        op.create_index("ix_users_username", USERS, ["username"])


def _set_check_pg(sql: str) -> None:
    op.execute(
        f'ALTER TABLE "{USERS}" DROP CONSTRAINT IF EXISTS "{AUTH_SOURCE_CHECK}"'
    )
    op.execute(
        f'ALTER TABLE "{USERS}" ADD CONSTRAINT "{AUTH_SOURCE_CHECK}" CHECK ({sql})'
    )


def _set_check_sqlite(sql: str) -> None:
    with op.batch_alter_table(USERS) as batch:
        batch.drop_constraint(AUTH_SOURCE_CHECK, type_="check")
        batch.create_check_constraint(AUTH_SOURCE_CHECK, sql)
    # batch 重建会丢表达式索引，必须补回。
    _recreate_expression_indexes()


def _check_values(definition: str | None) -> set[str] | None:
    """从 CHECK 定义里解析允许值集合。

    PostgreSQL 反射会改写成 ``auth_source = ANY (ARRAY['local'::character
    varying, ...])``，与迁移里的字面量永远不相等；按值集合比较才能避免每次
    upgrade 都无谓地 drop/add 约束。
    """
    if not definition:
        return None
    values = set(re.findall(r"'([^']*)'", definition))
    return values or None


def _apply_check(sql: str) -> None:
    current = _check_sql(USERS)
    desired = _check_values(sql)
    if current == " ".join(sql.split()):
        return
    if desired and _check_values(current) == desired:
        return
    if _dialect() == "postgresql":
        _set_check_pg(sql)
        return
    if current is None:
        # 精简基线库可能没有该约束：直接新增，不必重建整表。
        with op.batch_alter_table(USERS) as batch:
            batch.create_check_constraint(AUTH_SOURCE_CHECK, sql)
        _recreate_expression_indexes()
        return
    _set_check_sqlite(sql)


def _sso_user_count() -> int:
    if "auth_source" not in _column_names(USERS):
        return 0
    return int(
        _bind()
        .execute(
            sa.text(
                f"SELECT count(*) FROM {USERS} "
                "WHERE auth_source IN ('oidc', 'portal')"
            )
        )
        .scalar()
        or 0
    )


def upgrade() -> None:
    if _is_offline():
        # 离线只支持生成 PostgreSQL DDL；SQLite 的 batch 重建需要反射源表。
        if _dialect() != "postgresql":
            raise RuntimeError(
                "20261213_01 的 --sql 离线生成仅支持 PostgreSQL；"
                "SQLite 请连接真实库执行 upgrade"
            )
        _set_check_pg(AUTH_SOURCE_WIDE)
        return
    if USERS not in _table_names():
        # 精简基线库可能从未建过 users；其它迁移负责建表，这里安全跳过。
        return
    _apply_check(AUTH_SOURCE_WIDE)


def downgrade() -> None:
    if _is_offline():
        raise RuntimeError(
            "20261213_01 的 downgrade 需要联网检查是否仍有 oidc/portal 账号，"
            "不支持 --sql 离线生成"
        )
    if USERS not in _table_names():
        return
    if _sso_user_count() > 0:
        # 约束收窄会让这些账号无法登录，但静默保留宽松约束又会让版本号与真实
        # schema 不一致；这里直接失败，由运维先迁移/清理 SSO 账号再回滚。
        raise RuntimeError(
            "users 表仍有 oidc/portal 用户，已拒绝把 ck_users_auth_source 收窄为 "
            "local/ldap。请先把这些账号迁移为 local（重置口令）或删除，再执行回滚。"
        )
    _apply_check(AUTH_SOURCE_NARROW)
