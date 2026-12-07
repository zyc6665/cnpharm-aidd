# backend/app/database/errors.py
"""数据库异常分类辅助函数。

跨方言代码（PostgreSQL / SQLite / DM8）在 SAVEPOINT 里插入数据时，需要区分
「唯一约束冲突」与「NOT NULL / CHECK / 外键等无关约束」。只有前者才可以按
并发重复处理（回退去读既有行）；后者必须原样上抛，否则会把真实的数据库错误
静默吞掉，留下不可见的脏状态。

不同驱动的异常形态：

* PostgreSQL（asyncpg / psycopg）：SQLSTATE ``23505``，异常类名
  ``UniqueViolationError`` / ``UniqueViolation``；
* SQLite：``sqlite3.IntegrityError``，消息 ``UNIQUE constraint failed`` /
  ``PRIMARY KEY constraint failed``；
* 达梦 8（dmPython / dmSQLAlchemy）：错误码 ``-6602``，消息含
  ``violate unique constraint``。

本模块只做分类，不依赖任何具体驱动。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.exc import IntegrityError


#: 各驱动/方言表示「唯一约束冲突」的错误码。
_UNIQUE_VIOLATION_CODES = frozenset({"23505", "-6602"})

#: 唯一约束冲突的错误消息片段（小写）。只保留不会被其他约束命中的片段。
_UNIQUE_VIOLATION_MESSAGES = (
    "unique constraint failed",
    "primary key constraint failed",
    "violate unique constraint",
    "unique constraint violated",
    "duplicate key value violates unique constraint",
    # 达梦在中文 locale 下返回的错误消息。
    "违反唯一性约束",
    "唯一性约束冲突",
)

#: 驱动异常的类名（小写），兼容 asyncpg / psycopg 的不同命名。
_UNIQUE_VIOLATION_CLASS_NAMES = frozenset(
    {"uniqueviolation", "uniqueviolationerror", "integrityerror_unique"}
)


def _collect_error_codes(exc: IntegrityError) -> set[str]:
    """收集异常本身及其 ``orig`` 上可能承载的错误码。"""
    codes: set[str] = set()
    objects: list[Any] = [exc]
    orig = getattr(exc, "orig", None)
    if orig is not None:
        objects.append(orig)

    for obj in objects:
        for attr in ("sqlstate", "pgcode", "code", "errno", "dm_error_code"):
            value = getattr(obj, attr, None)
            if value is not None:
                codes.add(str(value).strip())
        for arg in getattr(obj, "args", ()) or ():
            if isinstance(arg, int):
                codes.add(str(arg))
                continue
            if isinstance(arg, str):
                text = arg.strip()
                if text and text.lstrip("-").isdigit():
                    codes.add(text)
    return codes


def _error_messages(exc: IntegrityError) -> str:
    parts: list[str] = [str(exc)]
    orig = getattr(exc, "orig", None)
    if orig is not None:
        parts.append(str(orig))
        parts.extend(str(arg) for arg in getattr(orig, "args", ()) or ())
    return " ".join(parts).lower()


def is_unique_violation_error(exc: IntegrityError) -> bool:
    """判断 ``IntegrityError`` 是否由唯一约束冲突引起。

    返回 ``False`` 的异常（NOT NULL / CHECK / 外键等）绝不能按「并发重复」
    抑制，必须由调用方原样重抛。本函数只认明确的驱动错误码、异常类名与
    唯一约束消息片段，不做模糊匹配（例如不会把泛化的 ``constraint failed``
    当成唯一冲突）。
    """
    if not isinstance(exc, IntegrityError):
        return False

    if _collect_error_codes(exc) & _UNIQUE_VIOLATION_CODES:
        return True

    orig = getattr(exc, "orig", None)
    candidates = [type(exc).__name__]
    if orig is not None:
        candidates.append(type(orig).__name__)
    for name in candidates:
        if name.lower() in _UNIQUE_VIOLATION_CLASS_NAMES:
            return True

    messages = _error_messages(exc)
    return any(fragment in messages for fragment in _UNIQUE_VIOLATION_MESSAGES)


__all__ = ["is_unique_violation_error"]
