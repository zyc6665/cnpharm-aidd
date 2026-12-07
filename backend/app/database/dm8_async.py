# backend/app/database/dm8_async.py
"""达梦 8（DM8）同步驱动的异步会话兼容层。

达梦官方 Python 驱动 ``dmPython`` / ``sqlalchemy_dm`` 只提供同步 DB-API 2.0
（``sqlalchemy.orm.Session`` / ``sqlalchemy.engine.Engine``），而本项目 API、
Celery 任务与维护脚本全部按 SQLAlchemy 2.0 ``AsyncSession`` 编写
（``await db.execute(...)`` 等）。本模块用 ``asyncio.to_thread`` 把同步会话/引擎
的阻塞调用卸载到线程池，并提供与 ``AsyncSession`` 相同常用接口的代理：

* :class:`Dm8AsyncEngineAdapter` —— ``AsyncEngine`` 兼容代理，支持
  ``async with engine.begin()/connect()``、``await engine.dispose()``；
* :class:`Dm8AsyncSessionAdapter` —— ``AsyncSession`` 兼容代理，异步代理
  ``execute/scalar/scalars/get/flush/commit/rollback/refresh/close/run_sync/merge``，
  同步代理（直接继承 ``AsyncSession``）覆盖 ``add/add_all/delete/expire_all/
  expunge/in_transaction/info/sync_session`` 等常用属性。

注意：本模块不导入 ``dmPython`` / ``sqlalchemy_dm``。只有实际配置了
``dm+dmPython://`` URL 时，SQLAlchemy 才会在 ``create_engine`` 时加载驱动；
默认 PostgreSQL / SQLite 环境与 CI 不受影响。
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Callable, Optional, TypeVar

from sqlalchemy import Engine
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session, sessionmaker


_T = TypeVar("_T")


class Dm8AsyncConnectionAdapter:
    """同步 ``Connection`` 的异步代理（供 ``engine.begin()`` / ``connect()`` 使用）。"""

    def __init__(self, sync_connection: Connection) -> None:
        self._sync_connection = sync_connection

    @property
    def sync_connection(self) -> Connection:
        return self._sync_connection

    async def execute(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self._sync_connection.execute, statement, *args, **kwargs
        )

    async def scalar(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self._sync_connection.scalar, statement, *args, **kwargs
        )

    async def scalars(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self._sync_connection.scalars, statement, *args, **kwargs
        )

    async def commit(self) -> None:
        await asyncio.to_thread(self._sync_connection.commit)

    async def rollback(self) -> None:
        await asyncio.to_thread(self._sync_connection.rollback)

    async def close(self) -> None:
        await asyncio.to_thread(self._sync_connection.close)

    async def run_sync(
        self, fn: Callable[..., _T], *args: Any, **kwargs: Any
    ) -> _T:
        # 同步 Connection 没有 run_sync；等价语义就是在同步上下文里执行
        # ``fn(connection, *args, **kwargs)``。
        return await asyncio.to_thread(
            lambda: fn(self._sync_connection, *args, **kwargs)
        )

    def __getattr__(self, name: str) -> Any:
        # 未显式代理的属性（dialect/info/closed 等）直接透传同步连接。
        return getattr(self.__dict__["_sync_connection"], name)


class Dm8AsyncSessionTransaction:
    """同步 ``SessionTransaction`` 的异步上下文代理（``async with session.begin()``）。"""

    def __init__(self, sync_session: Session) -> None:
        self._sync_session = sync_session
        self._transaction: Any = None

    async def __aenter__(self) -> "Dm8AsyncSessionTransaction":
        self._transaction = await asyncio.to_thread(self._sync_session.begin)
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        transaction = self._transaction
        self._transaction = None
        if transaction is None:
            return False
        if exc_type is not None:
            await asyncio.to_thread(transaction.rollback)
        else:
            await asyncio.to_thread(transaction.commit)
        return False

    async def commit(self) -> None:
        transaction = self._transaction
        self._transaction = None
        if transaction is not None:
            await asyncio.to_thread(transaction.commit)

    async def rollback(self) -> None:
        transaction = self._transaction
        self._transaction = None
        if transaction is not None:
            await asyncio.to_thread(transaction.rollback)


class Dm8AsyncSessionAdapter(AsyncSession):
    """用 ``asyncio.to_thread`` 代理同步 ``Session`` 的 ``AsyncSession`` 兼容类。

    继承 ``AsyncSession`` 是为了让现有代码里的 ``isinstance(db, AsyncSession)``
    分支保持正确；异步 IO 方法全部重写为线程池调用，不经过 greenlet。
    """

    async def execute(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self.sync_session.execute, statement, *args, **kwargs
        )

    async def scalar(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self.sync_session.scalar, statement, *args, **kwargs
        )

    async def scalars(self, statement: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self.sync_session.scalars, statement, *args, **kwargs
        )

    async def get(self, entity: Any, ident: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self.sync_session.get, entity, ident, *args, **kwargs
        )

    async def merge(self, instance: Any, *args: Any, **kwargs: Any):
        return await asyncio.to_thread(
            self.sync_session.merge, instance, *args, **kwargs
        )

    async def flush(self, objects: Any = None) -> None:
        await asyncio.to_thread(self.sync_session.flush, objects)

    async def commit(self) -> None:
        await asyncio.to_thread(self.sync_session.commit)

    async def rollback(self) -> None:
        await asyncio.to_thread(self.sync_session.rollback)

    async def refresh(
        self,
        instance: Any,
        attribute_names: Optional[list[str]] = None,
        with_for_update: Any = None,
    ) -> None:
        await asyncio.to_thread(
            self.sync_session.refresh,
            instance,
            attribute_names=attribute_names,
            with_for_update=with_for_update,
        )

    async def close(self) -> None:
        await asyncio.to_thread(self.sync_session.close)

    async def run_sync(
        self, fn: Callable[..., _T], *args: Any, **kwargs: Any
    ) -> _T:
        return await asyncio.to_thread(fn, self.sync_session, *args, **kwargs)

    def get_bind(
        self,
        mapper: Any = None,
        clause: Any = None,
        bind: Any = None,
        **kw: Any,
    ) -> Any:
        """返回会话绑定的引擎。

        无参调用时返回 AsyncEngine 适配器而非底层同步 Engine，这样
        ``api/v1/tasks.py::_resolve_session_factory`` 的
        ``async_session_factory.kw["bind"]`` 身份比较能命中同一工厂。
        传了 mapper/clause 的调用仍走同步 Session 的路由逻辑。
        """
        if mapper is None and clause is None and bind is None and not kw:
            return self.bind
        return self.sync_session.get_bind(
            mapper=mapper, clause=clause, bind=bind, **kw
        )

    def begin(self) -> Dm8AsyncSessionTransaction:
        """返回可 ``async with`` 的事务上下文。"""
        return Dm8AsyncSessionTransaction(self.sync_session)


class Dm8AsyncEngineAdapter(AsyncEngine):
    """同步 ``Engine`` 的 ``AsyncEngine`` 兼容代理。"""

    def __init__(self, sync_engine: Engine) -> None:
        if sync_engine.dialect.is_async:
            raise ValueError(
                "Dm8AsyncEngineAdapter requires a synchronous SQLAlchemy Engine; "
                f"got async dialect {sync_engine.dialect.driver!r}"
            )
        self.sync_engine = self._assign_proxied(sync_engine)
        #: 同一连接配置的同步 sessionmaker；供 CLI/维护脚本或测试直接复用。
        self._sync_sessionmaker = sessionmaker(bind=sync_engine)

    @property
    def engine(self) -> "Dm8AsyncEngineAdapter":
        """与同步 Engine 语义一致：``engine.engine is engine``。"""
        return self

    @property
    def sync_sessionmaker(self) -> sessionmaker:
        return self._sync_sessionmaker

    @asynccontextmanager
    async def connect(self) -> AsyncIterator[Dm8AsyncConnectionAdapter]:
        sync_connection = await asyncio.to_thread(self.sync_engine.connect)
        adapter = Dm8AsyncConnectionAdapter(sync_connection)
        try:
            yield adapter
        finally:
            await adapter.close()

    @asynccontextmanager
    async def begin(self) -> AsyncIterator[Dm8AsyncConnectionAdapter]:
        sync_connection = await asyncio.to_thread(self.sync_engine.connect)
        adapter = Dm8AsyncConnectionAdapter(sync_connection)
        transaction = await asyncio.to_thread(sync_connection.begin)
        try:
            yield adapter
            await asyncio.to_thread(transaction.commit)
        except BaseException:
            await asyncio.to_thread(transaction.rollback)
            raise
        finally:
            await adapter.close()

    async def dispose(self, close: bool = True) -> None:
        await asyncio.to_thread(self.sync_engine.dispose, close=close)


__all__ = [
    "Dm8AsyncConnectionAdapter",
    "Dm8AsyncEngineAdapter",
    "Dm8AsyncSessionAdapter",
    "Dm8AsyncSessionTransaction",
]
