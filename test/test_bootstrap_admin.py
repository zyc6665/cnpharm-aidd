"""环境变量幂等引导首个本地管理员账号的单元测试。"""

from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.auth.password import verify_password
from app.database.base import Base
from app.database.bootstrap_admin import BootstrapAdminError, ensure_bootstrap_admin
from app.models.users import AuthSource, User, UserRole, UserStatus


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


@pytest.mark.asyncio
async def test_bootstrap_admin_skips_when_env_unset(db_session: AsyncSession) -> None:
    created = await ensure_bootstrap_admin(db_session, env={})
    assert created is False
    users = (await db_session.scalars(select(User))).all()
    assert users == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad_env",
    [
        {"BOOTSTRAP_ADMIN_USERNAME": "admin"},
        {"BOOTSTRAP_ADMIN_PASSWORD": "StrongPassword123!"},
        {"BOOTSTRAP_ADMIN_USERNAME": "admin", "BOOTSTRAP_ADMIN_PASSWORD": "12345678901"},  # 11 位不足 12 位
        {"BOOTSTRAP_ADMIN_USERNAME": "admin", "BOOTSTRAP_ADMIN_PASSWORD": "a" * 73},  # 超过 72 字节 bcrypt 上限
        {"BOOTSTRAP_ADMIN_USERNAME": "bad user!", "BOOTSTRAP_ADMIN_PASSWORD": "StrongPassword123!"},
    ],
)
async def test_bootstrap_admin_rejects_invalid_config(
    db_session: AsyncSession, bad_env: dict[str, str]
) -> None:
    with pytest.raises(BootstrapAdminError):
        await ensure_bootstrap_admin(db_session, env=bad_env)
    users = (await db_session.scalars(select(User))).all()
    assert users == []


@pytest.mark.asyncio
async def test_bootstrap_admin_creates_and_is_idempotent(
    db_session: AsyncSession,
) -> None:
    env = {
        "BOOTSTRAP_ADMIN_USERNAME": "Admin",
        "BOOTSTRAP_ADMIN_PASSWORD": "InitPassword123!",
        "BOOTSTRAP_ADMIN_EMAIL": "Admin@Example.com",
        "BOOTSTRAP_ADMIN_DISPLAY_NAME": "初始化管理员",
    }
    first = await ensure_bootstrap_admin(db_session, env=env)
    assert first is True

    user = (
        await db_session.execute(select(User).where(User.username == "admin"))
    ).scalar_one()
    assert user.role == UserRole.ADMIN.value
    assert user.status == UserStatus.ACTIVE.value
    assert user.auth_source == AuthSource.LOCAL.value
    assert user.email == "admin@example.com"
    assert user.display_name == "初始化管理员"
    assert user.password_hash is not None
    assert verify_password("InitPassword123!", user.password_hash)

    # 重复执行（即使换了密码）也必须跳过，绝不覆盖已有账号密码
    second = await ensure_bootstrap_admin(
        db_session,
        env={
            "BOOTSTRAP_ADMIN_USERNAME": "admin",
            "BOOTSTRAP_ADMIN_PASSWORD": "AnotherPassword999!",
        },
    )
    assert second is False
    await db_session.refresh(user)
    assert verify_password("InitPassword123!", user.password_hash)
    assert not verify_password("AnotherPassword999!", user.password_hash)


@pytest.mark.asyncio
async def test_bootstrap_admin_fails_when_email_taken_by_other_user(
    db_session: AsyncSession,
) -> None:
    existing = User(
        username="alice",
        email="ops@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
        auth_source=AuthSource.LOCAL.value,
    )
    db_session.add(existing)
    await db_session.commit()

    with pytest.raises(BootstrapAdminError, match="alice"):
        await ensure_bootstrap_admin(
            db_session,
            env={
                "BOOTSTRAP_ADMIN_USERNAME": "admin",
                "BOOTSTRAP_ADMIN_PASSWORD": "StrongPassword123!",
                "BOOTSTRAP_ADMIN_EMAIL": "OPS@example.com",
            },
        )


@pytest.mark.asyncio
async def test_bootstrap_admin_handles_concurrent_unique_conflict_idempotently(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """模拟多副本并发首启：INSERT 触发 IntegrityError 时回滚并幂等返回 False。"""
    original_commit = db_session.commit

    async def raced_commit():
        # 模拟另一副本已在间隙写入同名 admin，本事务触发唯一约束冲突
        await db_session.rollback()
        db_session.add(
            User(
                username="admin",
                password_hash="other-replica-hash",
                role=UserRole.ADMIN.value,
                status=UserStatus.ACTIVE.value,
                auth_source=AuthSource.LOCAL.value,
            )
        )
        await original_commit()
        raise IntegrityError("INSERT INTO users ...", {}, Exception("UNIQUE constraint failed"))

    monkeypatch.setattr(db_session, "commit", raced_commit)

    created = await ensure_bootstrap_admin(
        db_session,
        env={
            "BOOTSTRAP_ADMIN_USERNAME": "admin",
            "BOOTSTRAP_ADMIN_PASSWORD": "StrongPassword123!",
        },
    )
    assert created is False
