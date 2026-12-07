"""达梦 8（DM8）方言适配与异步会话兼容层测试。

本文件覆盖 Phase 1 的三块能力：

1. ``app.config`` 的 DM8 URL 识别/规范化与生产环境校验；
2. ``app.database.types`` 的跨方言类型（PG DDL 不变、DM8/SQLite 可用）；
3. ``app.database.dm8_async`` 的同步驱动异步代理（用同步 SQLite 引擎等价验证）。

不依赖真实 DM8 客户端库，CI 与普通开发机可直接运行。
"""

from __future__ import annotations

import sys
import uuid
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import (
    JSON,
    Column,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
    func,
    inspect,
    select,
    text,
)
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateTable


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import (  # noqa: E402
    Settings,
    is_dm8_url,
    is_postgresql_url,
    resolve_database_url,
)
from app.database import session as session_module  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.dm8_async import (  # noqa: E402
    Dm8AsyncConnectionAdapter,
    Dm8AsyncEngineAdapter,
    Dm8AsyncSessionAdapter,
)
from app.database.types import (  # noqa: E402
    PortableJSON,
    PortableStringArray,
    PortableUUID,
)
import app.models  # noqa: F401,E402  # 注册全部 59 张 ORM 表
from app.models.compounds import Candidate  # noqa: E402


class _MockDm8Dialect(sqlite.dialect):
    """最小 DM8 方言替身：只改 dialect name，用于验证类型编译分支。"""

    name = "dm"


def _production_settings(**overrides: Any) -> Settings:
    """生产环境最小合法配置；仅覆盖 DATABASE_URL 时复用。"""
    kwargs: dict[str, Any] = {
        "ENVIRONMENT": "production",
        "DEBUG": False,
        "CORS_ORIGINS": ["https://aidd.example.com"],
        "JWT_SECRET_KEY": "j" * 40,
        "SETTINGS_ENCRYPTION_KEY": "e" * 40,
        "DATABASE_URL": "postgresql+asyncpg://scitool:secret@postgres:5432/scitool",
        "STORAGE_BACKEND": "minio",
        "MINIO_ENDPOINT": "minio:9000",
        "MINIO_ACCESS_KEY": "minio-user",
        "MINIO_SECRET_KEY": "minio-password",
        "CACHE_BACKEND": "redis",
        "REDIS_HOST": "redis",
        "REDIS_PASSWORD": "redis-password",
        "CELERY_BROKER_URL": "redis://:redis-password@redis:6379/1",
        "CELERY_RESULT_BACKEND": "redis://:redis-password@redis:6379/2",
        "TASK_EXECUTION_BACKEND": "celery",
        "COOKIE_SECURE": True,
        "ALLOWED_HOSTS": ["aidd.example.com"],
    }
    kwargs.update(overrides)
    return Settings(**kwargs)


# ---------------------------------------------------------------------------
# 1. URL 识别 / 规范化 / 生产环境校验
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "dm+dmPython://user:password@10.0.0.8:5236/DRP",
        "dm://user:password@10.0.0.8:5236/DRP",
        "dameng://user:password@10.0.0.8:5236/DRP",
        "DM+DMPYTHON://user:password@10.0.0.8:5236/DRP",
    ],
)
def test_is_dm8_url_supports_dm_schemes(url: str) -> None:
    assert is_dm8_url(url) is True
    assert is_postgresql_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://user:password@localhost:5432/scitool",
        "postgresql+asyncpg://user:password@localhost:5432/scitool",
        "sqlite+aiosqlite:///:memory:",
        "sqlite:///./storage/scitool.db",
        "mysql://user:password@localhost/db",
        "",
    ],
)
def test_is_dm8_url_rejects_non_dm_urls(url: str) -> None:
    assert is_dm8_url(url) is False


def test_is_postgresql_url_recognizes_sync_and_async_drivers() -> None:
    assert is_postgresql_url("postgresql://u:password@h/db") is True
    assert is_postgresql_url("postgresql+asyncpg://u:password@h/db") is True
    assert is_postgresql_url("sqlite:///./x.db") is False


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (
            "dm+dmPython://u:password@h:5236/DRP",
            "dm+dmPython://u:password@h:5236/DRP",
        ),
        (
            "dm://u:password@h:5236/DRP",
            "dm+dmPython://u:password@h:5236/DRP",
        ),
        (
            "dameng://u:password@h:5236/DRP",
            "dm+dmPython://u:password@h:5236/DRP",
        ),
        (
            "DM://u:password@h:5236/DRP",
            "dm+dmPython://u:password@h:5236/DRP",
        ),
        (
            "postgresql://u:password@h:5432/db",
            "postgresql+asyncpg://u:password@h:5432/db",
        ),
        (
            "postgresql+asyncpg://u:password@h:5432/db",
            "postgresql+asyncpg://u:password@h:5432/db",
        ),
        ("sqlite+aiosqlite:///:memory:", "sqlite+aiosqlite:///:memory:"),
    ],
)
def test_resolve_database_url_normalizes_dialect_schemes(
    raw: str, expected: str
) -> None:
    assert resolve_database_url(raw) == expected


def test_resolve_database_url_still_anchors_relative_sqlite_path() -> None:
    resolved = resolve_database_url("sqlite+aiosqlite:///./storage/scitool.db")
    expected_path = (BACKEND_ROOT / "storage" / "scitool.db").resolve()
    assert resolved == f"sqlite+aiosqlite:///{expected_path.as_posix()}"


def test_production_settings_accept_postgresql_url() -> None:
    settings = _production_settings()
    assert settings.DATABASE_URL.startswith("postgresql")


@pytest.mark.parametrize(
    "database_url",
    [
        "dm+dmPython://scitool:secret@dm8:5236/DRP",
        "dm://scitool:secret@dm8:5236/DRP",
        "dameng://scitool:secret@dm8:5236/DRP",
    ],
)
def test_production_settings_accept_dm8_url(database_url: str) -> None:
    settings = _production_settings(DATABASE_URL=database_url)
    assert settings.DATABASE_URL == database_url


@pytest.mark.parametrize(
    "database_url",
    [
        "sqlite+aiosqlite:///./storage/scitool.db",
        "sqlite:///:memory:",
        "mysql://scitool:secret@mysql:3306/scitool",
    ],
)
def test_production_settings_reject_unsupported_database_url(
    database_url: str,
) -> None:
    with pytest.raises(ValueError, match="PostgreSQL or DM8"):
        _production_settings(DATABASE_URL=database_url)


# ---------------------------------------------------------------------------
# 2. Portable 跨方言类型
# ---------------------------------------------------------------------------


def _portable_table() -> Table:
    metadata = MetaData()
    return Table(
        "portable_types",
        metadata,
        Column("id", Integer, primary_key=True),
        Column("payload", PortableJSON()),
        Column("tags", PortableStringArray()),
        Column("external_id", PortableUUID()),
    )


def test_portable_types_compile_to_pg_native_types() -> None:
    ddl = str(CreateTable(_portable_table()).compile(dialect=postgresql.dialect()))
    assert "payload JSONB" in ddl
    assert "tags VARCHAR[]" in ddl
    assert "external_id UUID" in ddl


def test_portable_types_compile_to_sqlite_fallback_types() -> None:
    ddl = str(CreateTable(_portable_table()).compile(dialect=sqlite.dialect()))
    assert "payload JSON" in ddl
    assert "tags TEXT" in ddl
    assert "external_id VARCHAR(36)" in ddl


def test_portable_types_compile_to_dm8_fallback_types() -> None:
    ddl = str(CreateTable(_portable_table()).compile(dialect=_MockDm8Dialect()))
    assert "payload TEXT" in ddl
    assert "tags TEXT" in ddl
    assert "external_id VARCHAR(36)" in ddl


def test_legacy_generic_json_compiles_to_clob_on_dm8() -> None:
    """历史模型里的通用 ``sa.JSON`` 在 DM8 下必须编译为 CLOB。"""
    legacy = Table("legacy_json", MetaData(), Column("payload", JSON))
    ddl = str(CreateTable(legacy).compile(dialect=_MockDm8Dialect()))
    assert "payload CLOB" in ddl


def test_portable_json_bind_and_result_on_dm8() -> None:
    portable = PortableJSON()
    dialect = _MockDm8Dialect()

    serialized = portable.process_bind_param(
        {"name": "阿司匹林", "values": [1, 2, 3]}, dialect
    )
    assert isinstance(serialized, str)
    # 中文不转义，便于 DBA 直接查看 CLOB 内容
    assert "阿司匹林" in serialized
    assert portable.process_result_value(serialized, dialect) == {
        "name": "阿司匹林",
        "values": [1, 2, 3],
    }
    assert portable.process_bind_param(None, dialect) == "null"
    assert portable.process_result_value(None, dialect) is None
    # dmPython 返回 bytes 时也要能解码
    assert portable.process_result_value(serialized.encode("utf-8"), dialect) == {
        "name": "阿司匹林",
        "values": [1, 2, 3],
    }


def test_portable_string_array_bind_and_result_on_dm8() -> None:
    portable = PortableStringArray()
    dialect = _MockDm8Dialect()

    serialized = portable.process_bind_param(["a", "中文"], dialect)
    assert isinstance(serialized, str)
    assert portable.process_result_value(serialized, dialect) == ["a", "中文"]
    assert portable.process_bind_param(None, dialect) is None
    assert portable.process_result_value(None, dialect) is None


def test_portable_types_sqlite_round_trip() -> None:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    table = _portable_table()
    external_id = str(uuid.uuid4())

    with engine.begin() as conn:
        table.metadata.create_all(conn)
        conn.execute(
            table.insert().values(
                id=1,
                payload={"key": "中文", "nested": [1, 2]},
                tags=["alpha", "beta"],
                external_id=external_id,
            )
        )

    with engine.connect() as conn:
        row = conn.execute(select(table)).one()

    assert row.payload == {"key": "中文", "nested": [1, 2]}
    assert row.tags == ["alpha", "beta"]
    assert row.external_id == external_id
    engine.dispose()


def test_models_have_no_raw_postgresql_only_column_types() -> None:
    pg_only_types = (postgresql.JSONB, postgresql.ARRAY, postgresql.UUID)
    offenders: list[str] = []
    for table in Base.metadata.tables.values():
        for column in table.columns:
            if isinstance(column.type, pg_only_types):
                offenders.append(f"{table.name}.{column.name}:{column.type}")
    assert offenders == []

    # 唯一的 PG 专有 JSONB 列已收敛到 PortableJSON，PG DDL 仍是 JSONB。
    assert isinstance(Candidate.__table__.c.attrs.type, PortableJSON)
    pg_ddl = str(
        CreateTable(Candidate.__table__).compile(dialect=postgresql.dialect())
    )
    assert "attrs JSONB NOT NULL" in pg_ddl


# ---------------------------------------------------------------------------
# 3. DM8 同步驱动的异步代理（同步 SQLite 引擎等价验证）
# ---------------------------------------------------------------------------


class _AdapterTestBase(DeclarativeBase):
    pass


class _Widget(_AdapterTestBase):
    __tablename__ = "dm8_adapter_widgets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(32), nullable=False)
    payload: Mapped[dict] = mapped_column(PortableJSON(), nullable=False, default=dict)


@pytest_asyncio.fixture
async def dm8_engine() -> AsyncEngine:
    sync_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    _AdapterTestBase.metadata.create_all(sync_engine)
    adapter = Dm8AsyncEngineAdapter(sync_engine)
    try:
        yield adapter
    finally:
        await adapter.dispose()


@pytest_asyncio.fixture
async def dm8_session_factory(dm8_engine: AsyncEngine):
    return async_sessionmaker(
        dm8_engine,
        class_=Dm8AsyncSessionAdapter,
        expire_on_commit=False,
        autoflush=False,
    )


@pytest.mark.asyncio
async def test_adapters_are_async_engine_and_session_instances(
    dm8_engine: AsyncEngine, dm8_session_factory
) -> None:
    """现有 `isinstance(db, AsyncSession)` 分支必须继续成立。"""
    assert isinstance(dm8_engine, AsyncEngine)
    async with dm8_session_factory() as session:
        assert isinstance(session, AsyncSession)


@pytest.mark.asyncio
async def test_session_add_commit_get_scalars_refresh(
    dm8_session_factory,
) -> None:
    async with dm8_session_factory() as session:
        widget = _Widget(name="alpha", payload={"键": "值"})
        session.add(widget)
        await session.flush()
        widget_id = widget.id
        assert session.in_transaction() is True
        await session.commit()

        loaded = await session.get(_Widget, widget_id)
        assert loaded is not None
        assert loaded.name == "alpha"
        assert loaded.payload == {"键": "值"}

        loaded.name = "beta"
        await session.flush()
        await session.refresh(loaded)
        assert loaded.name == "beta"

        names = (await session.scalars(select(_Widget.name))).all()
        assert names == ["beta"]
        count = await session.scalar(
            select(func.count()).select_from(_Widget)
        )
        assert count == 1
        assert session.info == {}
        assert session.sync_session is not None


@pytest.mark.asyncio
async def test_session_rollback_discards_pending_changes(
    dm8_session_factory,
) -> None:
    async with dm8_session_factory() as session:
        session.add(_Widget(name="persisted", payload={}))
        await session.commit()

    session = dm8_session_factory()
    try:
        session.add(_Widget(name="discarded", payload={}))
        await session.flush()
        assert (
            await session.scalar(select(func.count()).select_from(_Widget))
        ) == 2
        await session.rollback()
        assert (
            await session.scalar(select(func.count()).select_from(_Widget))
        ) == 1
        session.expire_all()
        assert session.sync_session is not None
    finally:
        await session.close()


@pytest.mark.asyncio
async def test_session_run_sync_and_begin_context(dm8_session_factory) -> None:
    async with dm8_session_factory() as session:
        value = await session.run_sync(
            lambda sync_session: sync_session.scalar(text("SELECT 41 + 1"))
        )
        assert value == 42

    # run_sync 会触发 autobegin，必须换一个干净会话才能显式 begin()
    async with dm8_session_factory() as session:
        async with session.begin():
            session.add(_Widget(name="in-tx", payload={"a": 1}))
        assert (
            await session.scalar(select(func.count()).select_from(_Widget))
        ) == 1


@pytest.mark.asyncio
async def test_session_delete_and_expunge(dm8_session_factory) -> None:
    async with dm8_session_factory() as session:
        widget = _Widget(name="to-delete", payload={})
        session.add(widget)
        await session.commit()
        await session.delete(widget)
        await session.commit()
        assert widget not in session

        other = _Widget(name="to-expunge", payload={})
        session.add(other)
        session.expunge(other)
        assert other not in session
        await session.rollback()


@pytest.mark.asyncio
async def test_engine_begin_connect_and_connection_run_sync(
    dm8_engine: AsyncEngine,
) -> None:
    async with dm8_engine.begin() as conn:
        assert isinstance(conn, Dm8AsyncConnectionAdapter)
        await conn.execute(text("CREATE TABLE probe (id INTEGER PRIMARY KEY)"))

    async with dm8_engine.connect() as conn:
        await conn.execute(text("INSERT INTO probe (id) VALUES (1)"))
        value = await conn.scalar(text("SELECT COUNT(*) FROM probe"))
        assert value == 1

        def _read(sync_conn, expected: int) -> int:
            return sync_conn.execute(text("SELECT id FROM probe")).scalar_one() + expected

        assert await conn.run_sync(_read, 41) == 42
        await conn.rollback()


@pytest.mark.asyncio
async def test_engine_begin_rolls_back_on_exception(dm8_engine: AsyncEngine) -> None:
    async with dm8_engine.begin() as conn:
        await conn.execute(text("CREATE TABLE probe_tx (id INTEGER PRIMARY KEY)"))

    with pytest.raises(RuntimeError):
        async with dm8_engine.begin() as conn:
            await conn.execute(text("INSERT INTO probe_tx (id) VALUES (1)"))
            raise RuntimeError("boom")

    async with dm8_engine.connect() as conn:
        assert await conn.scalar(text("SELECT COUNT(*) FROM probe_tx")) == 0


@pytest.mark.asyncio
async def test_init_db_creates_all_orm_tables_with_dm8_adapter(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``init_db`` 在 DM8 适配器下也要能建出 Base.metadata 的全部表。"""
    db_path = tmp_path / "dm8_init.db"
    sync_engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    adapter = Dm8AsyncEngineAdapter(sync_engine)
    monkeypatch.setattr(session_module, "engine", adapter)
    monkeypatch.setattr(session_module.settings, "ENVIRONMENT", "development")

    try:
        await session_module.init_db()
        created_tables = set(inspect(sync_engine).get_table_names())
    finally:
        await adapter.dispose()

    metadata_tables = set(Base.metadata.tables)
    assert len(metadata_tables) >= 58
    assert metadata_tables <= created_tables, sorted(metadata_tables - created_tables)
