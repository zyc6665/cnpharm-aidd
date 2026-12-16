"""通过环境变量幂等引导首个本地管理员账号（用于全新空库首次上线）。

使用方式（仅首次上线时临时配置，建好后删除环境变量）：
    BOOTSTRAP_ADMIN_USERNAME=admin
    BOOTSTRAP_ADMIN_PASSWORD=<至少 12 位、不超过 72 UTF-8 字节的强密码>
    BOOTSTRAP_ADMIN_EMAIL=admin@example.com        # 可选
    BOOTSTRAP_ADMIN_DISPLAY_NAME=平台管理员          # 可选

执行：
    python -m app.database.bootstrap_admin

安全与幂等约束：
- 两个必填变量都未配置时静默退出（退出码 0）；
- 只配置其一、用户名不合法或口令不满足 ``app.pwdpolicy`` 策略（>=12 位且 <=72 字节）
  时报错退出（退出码 2）；
- 若同名账号已存在（含多副本并发首启命中唯一索引），幂等跳过，绝不覆盖已有密码或角色；
- 若同名账号不存在但 ``BOOTSTRAP_ADMIN_EMAIL`` 已被其他账号占用，打印告警并报错退出；
- 全程绝不打印明文密码。
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import sys
from collections.abc import Mapping

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.password import hash_password
from app.config import settings
from app.models.users import AuthSource, User, UserRole, UserStatus
from app.pwdpolicy import validate_password_policy

logger = logging.getLogger(__name__)

_USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class BootstrapAdminError(ValueError):
    """引导环境变量非法或冲突。"""


def _read_config(
    env: Mapping[str, str],
) -> tuple[str, str, str | None, str] | None:
    raw_username = (env.get("BOOTSTRAP_ADMIN_USERNAME") or "").strip()
    raw_password = env.get("BOOTSTRAP_ADMIN_PASSWORD") or ""
    if not raw_username and not raw_password:
        return None
    if not raw_username or not raw_password:
        raise BootstrapAdminError(
            "BOOTSTRAP_ADMIN_USERNAME 与 BOOTSTRAP_ADMIN_PASSWORD 必须同时配置"
        )
    username = raw_username.lower()
    if not _USERNAME_PATTERN.fullmatch(username):
        raise BootstrapAdminError(
            "BOOTSTRAP_ADMIN_USERNAME 仅允许字母、数字、点、下划线和连字符（1~64 位）"
        )
    try:
        validate_password_policy(raw_password)
    except ValueError as exc:
        raise BootstrapAdminError(f"BOOTSTRAP_ADMIN_PASSWORD 不符合口令策略: {exc}") from None
    raw_email = (env.get("BOOTSTRAP_ADMIN_EMAIL") or "").strip().lower() or None
    display_name = (
        (env.get("BOOTSTRAP_ADMIN_DISPLAY_NAME") or "").strip() or "平台管理员"
    )[:100]
    return username, raw_password, raw_email, display_name


async def ensure_bootstrap_admin(
    db: AsyncSession,
    *,
    env: Mapping[str, str] | None = None,
) -> bool:
    """幂等引导首个本地管理员；实际创建返回 True，幂等跳过返回 False。"""
    source_env = os.environ if env is None else env
    config = _read_config(source_env)
    if config is None:
        return False

    if not settings.AUTH_PASSWORD_LOGIN_ENABLED:
        logger.warning(
            "当前 AUTH_PASSWORD_LOGIN_ENABLED=false（纯 SSO 模式），引导创建的本地管理员无法通过口令登录"
        )

    username, password, email, display_name = config

    existing_by_username = (
        await db.execute(
            select(User).where(func.lower(User.username) == username).limit(1)
        )
    ).scalar_one_or_none()
    if existing_by_username is not None:
        logger.info(
            "引导管理员账号已存在（username=%s），跳过创建",
            existing_by_username.username,
        )
        return False

    if email is not None:
        existing_by_email = (
            await db.execute(
                select(User).where(func.lower(User.email) == email).limit(1)
            )
        ).scalar_one_or_none()
        if existing_by_email is not None:
            logger.warning(
                "引导管理员邮箱已被其他账号占用（existing_username=%s），未创建引导管理员",
                existing_by_email.username,
            )
            raise BootstrapAdminError(
                f"BOOTSTRAP_ADMIN_EMAIL 已被账号 {existing_by_email.username} 占用，未创建引导管理员"
            )

    admin = User(
        username=username,
        email=email,
        password_hash=hash_password(password),
        display_name=display_name,
        role=UserRole.ADMIN.value,
        status=UserStatus.ACTIVE.value,
        auth_source=AuthSource.LOCAL.value,
    )
    db.add(admin)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raced = (
            await db.execute(
                select(User).where(func.lower(User.username) == username).limit(1)
            )
        ).scalar_one_or_none()
        if raced is not None:
            logger.info(
                "并发首启命中唯一索引，引导管理员账号已存在（username=%s），幂等跳过",
                raced.username,
            )
            return False
        raise BootstrapAdminError(
            "引导管理员创建时触发唯一约束冲突（可能邮箱已被占用），未创建引导管理员"
        ) from None

    logger.info("已引导创建首个本地管理员账号（username=%s）", username)
    return True


async def _run_from_env() -> int:
    from app.database.session import async_session_factory, engine

    try:
        async with async_session_factory() as session:
            created = await ensure_bootstrap_admin(session)
        if created:
            print("Bootstrap admin created successfully.")
        return 0
    except BootstrapAdminError as exc:
        print(f"Bootstrap admin configuration error: {exc}", file=sys.stderr)
        return 2
    finally:
        await engine.dispose()


def main() -> int:
    return asyncio.run(_run_from_env())


if __name__ == "__main__":
    raise SystemExit(main())
