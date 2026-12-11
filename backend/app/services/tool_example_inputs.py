"""工具版本示例输入（#312）。

示例参数与文件引用存 ``tool_example_inputs``，文件字节存 ``files`` 表
（``source_type=system``、``is_public=False``、``owner_id=None``）。读取与 apply
都经工具读权限校验，不暴露通用文件下载接口。

参数校验与任务侧共用 ``run_preparation`` 的版本级解析，避免「示例能存、任务拒跑」。
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.exceptions import (
    ConflictException,
    NotFoundException,
    ValidationException,
)
from app.common.time import utcnow
from app.files.lifecycle_manager import collect_file_reference_sources
from app.files.writer import store_file_bytes
from app.models.files import File as FileModel
from app.models.files import FileSourceType
from app.models.statistics import FileStatistics
from app.models.tool_example_inputs import ToolExampleInput
from app.models.tools import Tool, ToolVersion
from app.models.users import User
from app.schemas.files import FileUploadResponse
from app.schemas.tools import (
    ToolExampleApplyResponse,
    ToolExampleFilePreviewResponse,
    ToolExampleFileResponse,
    ToolExampleResponse,
)
from app.storage.base import is_missing_object_error
from app.services.run_preparation import (
    parameters_schema_for_version,
    validate_parameters_schema,
)
from app.services.tool_contracts import build_tool_contract
from app.services.tool_example_paths import (
    EXAMPLE_PREVIEW_MAX_BYTES,
    TEXT_PREVIEW_EXTENSIONS,
)
from app.storage.factory import get_storage_backend
from app.tools.schema_validator import SchemaValidationError, ToolSchemaValidator


logger = logging.getLogger(__name__)

MAX_EXAMPLE_FILE_BYTES = 20 * 1024 * 1024


@dataclass
class ExampleUploadResult:
    """上传结果：新引用 + 本次退役的旧文件（供提交后回收）。"""

    example: ToolExampleInput
    created_file_id: str
    created_storage_backend: str
    created_storage_path: str
    retired_file_ids: list[str] = field(default_factory=list)


def example_content_type(filename: str) -> str:
    override = {".pdb": "chemical/x-pdb"}.get(_suffix(filename))
    if override:
        return override
    return mimetypes.guess_type(filename)[0] or "application/octet-stream"


def _suffix(filename: str) -> str:
    return ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""


def _is_previewable(filename: str) -> bool:
    if _suffix(filename) in TEXT_PREVIEW_EXTENSIONS:
        return True
    return example_content_type(filename).startswith("text/")


def _is_file_field(field_schema: Any) -> bool:
    if not isinstance(field_schema, dict):
        return False
    if field_schema.get("format") == "file" or field_schema.get("type") == "file":
        return True
    for key in ("anyOf", "oneOf", "allOf"):
        branches = field_schema.get(key)
        if isinstance(branches, list) and any(_is_file_field(item) for item in branches):
            return True
    return False


def tool_input_slots(
    tool: Tool, version: ToolVersion | None = None
) -> list[dict[str, Any]]:
    """工具输入槽位：优先契约 artifacts.inputs，其次参数 schema 中的文件字段。"""
    target = version or tool.current_version
    contract = build_tool_contract(tool, tool_version=target)
    artifacts = contract.get("artifacts") if isinstance(contract, dict) else None
    inputs = artifacts.get("inputs") if isinstance(artifacts, dict) else None
    slots = [
        item
        for item in (inputs or [])
        if isinstance(item, dict) and item.get("name")
    ]
    if slots:
        return slots

    schema = tool_parameter_schema(tool, target) or {}
    properties = schema.get("properties")
    if not isinstance(properties, dict):
        return []
    required = set(schema.get("required") or [])
    return [
        {"name": name, "required": name in required}
        for name, field_schema in properties.items()
        if _is_file_field(field_schema)
    ]


def tool_parameter_schema(
    tool: Tool, version: ToolVersion | None = None
) -> dict[str, Any] | None:
    target = version or tool.current_version
    schema = parameters_schema_for_version(target)
    if isinstance(schema, dict):
        return schema
    config = target.config if target else {}
    if isinstance(config, dict):
        legacy = config.get("input_schema")
        if isinstance(legacy, dict):
            return legacy
    return None


def normalize_example_params(
    tool: Tool, params: dict[str, Any], version: ToolVersion | None = None
) -> dict[str, Any]:
    """与任务侧同一套校验并归一化（补默认值、去掉显式 null）。"""
    if not isinstance(params, dict):
        raise ValidationException("示例参数必须是对象")
    target = version or tool.current_version
    working = dict(params)
    if parameters_schema_for_version(target) is not None:
        validate_parameters_schema(target, working)
        return working
    # 旧版只有 input_schema 时任务侧不校验，但示例保持更严格的原有行为。
    legacy = tool_parameter_schema(tool, target)
    if legacy and legacy.get("properties"):
        try:
            ToolSchemaValidator.validate_input_params(
                working, legacy, raise_exception=True
            )
        except SchemaValidationError as exc:
            raise ValidationException(
                f"示例参数不符合工具参数 schema: {exc.message}"
            ) from exc
    return working


async def get_tool_version(
    db: AsyncSession, tool: Tool, version_id: str
) -> ToolVersion:
    version = await db.get(ToolVersion, version_id)
    if version is None or version.tool_id != tool.id:
        raise NotFoundException("工具版本不存在")
    return version


async def list_examples(
    db: AsyncSession, version: ToolVersion
) -> list[ToolExampleInput]:
    result = await db.execute(
        select(ToolExampleInput)
        .where(ToolExampleInput.tool_version_id == version.id)
        .order_by(ToolExampleInput.created_at.asc(), ToolExampleInput.id.asc())
    )
    return list(result.scalars().all())


async def get_example(
    db: AsyncSession, version: ToolVersion, example_id: str
) -> ToolExampleInput:
    example = await db.get(ToolExampleInput, example_id)
    if example is None or example.tool_version_id != version.id:
        raise NotFoundException("示例不存在")
    return example


def example_files(example: ToolExampleInput) -> list[dict[str, Any]]:
    files = example.files if isinstance(example.files, list) else []
    return [item for item in files if isinstance(item, dict) and item.get("file_id")]


async def _lock_example(
    db: AsyncSession, example_id: str
) -> ToolExampleInput:
    """按 id 加行锁并强制刷新，避免用 session 里过期的 JSON 覆盖并发写入。"""
    locked = (
        await db.execute(
            select(ToolExampleInput)
            .where(ToolExampleInput.id == example_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if locked is None:
        raise NotFoundException("示例不存在")
    return locked


async def create_example(
    db: AsyncSession,
    tool: Tool,
    version: ToolVersion,
    *,
    name: str,
    description: Optional[str],
    params: dict[str, Any],
    created_by: str,
) -> ToolExampleInput:
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValidationException("示例名称不能为空")
    normalized = normalize_example_params(tool, params, version)
    duplicate = await db.scalar(
        select(ToolExampleInput.id).where(
            ToolExampleInput.tool_version_id == version.id,
            ToolExampleInput.name == clean_name,
        )
    )
    if duplicate:
        raise ConflictException("该工具版本下已存在同名示例")
    example = ToolExampleInput(
        tool_version_id=version.id,
        name=clean_name,
        description=description,
        params=normalized,
        files=[],
        created_by=created_by,
    )
    db.add(example)
    try:
        await db.flush()
    except Exception as exc:  # noqa: BLE001 - 唯一约束并发兜底
        if _is_unique_violation(exc):
            await db.rollback()
            raise ConflictException("该工具版本下已存在同名示例") from exc
        raise
    return example


def _is_unique_violation(exc: Exception) -> bool:
    message = str(getattr(exc, "orig", exc)).lower()
    return "unique" in message or "duplicate" in message


async def upload_example_file(
    db: AsyncSession,
    tool: Tool,
    version: ToolVersion,
    example: ToolExampleInput,
    *,
    field: str,
    filename: str,
    content_type: Optional[str],
    content: bytes,
) -> ExampleUploadResult:
    slots = {slot["name"] for slot in tool_input_slots(tool, version)}
    if field not in slots:
        raise ValidationException(f"未知的输入槽位: {field}")
    if len(content) > MAX_EXAMPLE_FILE_BYTES:
        raise ValidationException(
            f"示例文件不能超过 {MAX_EXAMPLE_FILE_BYTES // (1024 * 1024)} MB"
        )
    if not content:
        raise ValidationException("示例文件不能为空")

    locked = await _lock_example(db, example.id)
    stored = await store_file_bytes(
        db,
        content=content,
        filename=filename,
        content_type=content_type or example_content_type(filename),
        source_type=FileSourceType.SYSTEM,
        owner_id=None,
        is_public=False,
        is_permanent=True,
        file_meta={"tool_example_id": locked.id, "field": field},
    )
    reference = {
        "field": field,
        "file_id": stored.id,
        "filename": stored.filename,
        "size_bytes": stored.size_bytes,
        "sha256": stored.sha256,
        "content_type": stored.content_type,
    }

    # blob 写入后、事务提交前任何失败都要补偿：补偿只动对象存储，
    # 数据库行由调用方回滚，避免 PendingRollbackError 掩盖原异常。
    try:
        remaining: list[dict[str, Any]] = []
        retired: list[str] = []
        for item in example_files(locked):
            if item["field"] == field:
                await _retire_stored_file(db, item["file_id"])
                retired.append(item["file_id"])
                continue
            remaining.append(item)
        remaining.append(reference)
        locked.files = remaining
        await db.flush()
    except Exception:
        await _compensate_absent_file(
            db, stored.id, stored.storage_backend or "local", stored.storage_path
        )
        raise
    try:
        await db.commit()
    except Exception:
        await _compensate_absent_file(
            db, stored.id, stored.storage_backend or "local", stored.storage_path
        )
        raise
    return ExampleUploadResult(
        example=locked,
        created_file_id=stored.id,
        created_storage_backend=stored.storage_backend or "local",
        created_storage_path=stored.storage_path,
        retired_file_ids=retired,
    )


async def _compensate_absent_file(
    db: AsyncSession, file_id: str, storage_backend: str, storage_path: str
) -> None:
    """提交结果不明时先确认数据库里没有该行，再删对象。

    PostgreSQL 可能在客户端收到确认前完成 COMMIT；此时行已存在，不能删 blob。
    无法确认（连接已坏）时保守保留对象，交给后续清理。
    """
    try:
        await db.rollback()
        record = await db.get(FileModel, file_id)
    except Exception:  # noqa: BLE001 - 无法确认，保守保留
        logger.warning(
            "tool example commit state unknown, keeping blob: %s", file_id, exc_info=True
        )
        return
    if record is None:
        await discard_uncommitted_file(file_id, storage_backend, storage_path)


async def discard_uncommitted_file(
    file_id: str, storage_backend: str, storage_path: str
) -> None:
    """上传事务失败后的补偿：删掉已写 blob（DB 行随回滚消失）。"""
    try:
        if storage_backend == "local":
            await asyncio.to_thread(Path(storage_path).unlink, missing_ok=True)
        else:
            await get_storage_backend(storage_backend).delete(storage_path)
    except Exception:  # noqa: BLE001 - 补偿失败只记日志
        logger.warning("tool example upload compensation failed", exc_info=True)


def _local_path(record: FileModel) -> Path | None:
    """本地后端直接按文件系统路径读写。

    ``store_file_bytes`` 在 local 分支保存的是 ``STORAGE_PATH/...`` 的相对
    路径（默认 ``./storage/uploads``）；若再交给本地存储后端当对象键，会被
    二次拼接成 ``storage/uploads/st/storage/uploads/...``。这里直接使用记录
    里的路径，MinIO 仍走存储后端。
    """
    if (record.storage_backend or "local") != "local":
        return None
    return Path(record.storage_path)


async def _download_record(record: FileModel) -> bytes:
    local_path = _local_path(record)
    if local_path is not None:
        return await asyncio.to_thread(local_path.read_bytes)
    return await get_storage_backend(record.storage_backend or "local").download(
        record.storage_path
    )


async def _delete_record_blob(record: FileModel) -> None:
    local_path = _local_path(record)
    if local_path is not None:
        await asyncio.to_thread(local_path.unlink, missing_ok=True)
        return
    await get_storage_backend(record.storage_backend or "local").delete(
        record.storage_path
    )


async def _retire_stored_file(db: AsyncSession, file_id: str) -> None:
    """软删示例文件；仍被任务/产物引用的原件保留可用，避免引用失效。"""
    record = await db.get(FileModel, file_id, with_for_update=True)
    if record is None or record.deleted_at is not None:
        return
    sources = await collect_file_reference_sources(db, [file_id])
    if any(label != "ToolExampleInput" for label in sources.get(file_id, [])):
        return
    record.deleted_at = utcnow()
    record.is_public = False
    # 示例文件创建时按「原件」标记 is_permanent，避免被过期清理误删；
    # 退役后引用已由 ToolExampleInput.files 摘掉：字节与 files 行由调用方的
    # purge_retired_files() 立即回收（删除示例 / 上传替换槽位两条路径都会调用）。
    # is_permanent=False 只为不再阻止未来的清扫器——lifecycle 的过期扫描要求
    # expires_at 非空、orphan GC 只扫 TOOL_OUTPUT，都覆盖不到 SYSTEM 示例文件；
    # purge_retired_files 失败时该行会滞留，需要后续清扫任务兜底。
    record.is_permanent = False


async def delete_example(db: AsyncSession, example: ToolExampleInput) -> list[str]:
    locked = await _lock_example(db, example.id)
    retired: list[str] = []
    for item in example_files(locked):
        await _retire_stored_file(db, item["file_id"])
        retired.append(item["file_id"])
    await db.delete(locked)
    await db.flush()
    return retired


async def purge_example_files_for_tool(db: AsyncSession, tool_id: str) -> list[str]:
    """工具删除前退役其所有版本的示例文件，返回待回收 file_id。"""
    # 版本提升（version_manager）按 Tool → ToolVersion 取锁；删除工具必须
    # 先锁 Tool，否则提交级联删除 Tool 时会与提升形成等待环。
    # 与硬删用户（Version → Tool）的反向顺序属 users.py 红区遗留，另行处理。
    await db.execute(select(Tool.id).where(Tool.id == tool_id).with_for_update())
    version_ids = list(
        (
            await db.execute(
                select(ToolVersion.id)
                .where(ToolVersion.tool_id == tool_id)
                .order_by(ToolVersion.id)
                .with_for_update()
            )
        ).scalars()
    )
    if not version_ids:
        return []
    examples = list(
        (
            await db.execute(
                select(ToolExampleInput)
                .where(ToolExampleInput.tool_version_id.in_(version_ids))
                .order_by(ToolExampleInput.created_at.asc(), ToolExampleInput.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    retired: list[str] = []
    for example in examples:
        for item in example_files(example):
            await _retire_stored_file(db, item["file_id"])
            retired.append(item["file_id"])
    return retired


async def purge_retired_files(db: AsyncSession, file_ids: Iterable[str]) -> None:
    """提交后回收：savepoint 内锁行复查引用，无引用时删 blob + File 行。

    回收是主操作之后的尽力而为动作：单个文件失败只回滚该 savepoint 并记日志，
    不整体 rollback（避免调用方 ORM 对象过期），也不影响接口响应。
    """
    for file_id in dict.fromkeys(file_ids):
        try:
            async with db.begin_nested():
                record = await db.get(FileModel, file_id, with_for_update=True)
                if record is None or record.deleted_at is None:
                    continue
                sources = await collect_file_reference_sources(db, [file_id])
                if sources.get(file_id):
                    continue
                try:
                    await _delete_record_blob(record)
                except Exception:  # noqa: BLE001 - 回收失败留给生命周期任务
                    logger.warning(
                        "tool example file purge failed: %s", file_id, exc_info=True
                    )
                    continue
                statistics = await db.get(FileStatistics, file_id)
                if statistics is not None:
                    await db.delete(statistics)
                    await db.flush()
                db.expire(record, ["statistics"])
                await db.delete(record)
        except Exception:  # noqa: BLE001 - 单文件失败不影响其余回收
            logger.warning("tool example purge skipped: %s", file_id, exc_info=True)
    try:
        await db.commit()
    except Exception:  # noqa: BLE001 - 回收失败不回传 500
        logger.warning("tool example purge commit failed", exc_info=True)


def _required_slots(tool: Tool, version: ToolVersion | None = None) -> set[str]:
    return {
        str(slot["name"])
        for slot in tool_input_slots(tool, version)
        if slot.get("required", True)
    }


def _example_metadata_is_usable(
    tool: Tool,
    example: ToolExampleInput,
    version: ToolVersion | None = None,
) -> bool:
    files = example_files(example)
    slots = {slot["name"] for slot in tool_input_slots(tool, version)}
    if any(item["field"] not in slots for item in files):
        return False
    if len({item["field"] for item in files}) != len(files):
        return False
    params = example.params if isinstance(example.params, dict) else {}
    try:
        normalize_example_params(tool, params, version)
    except ValidationException:
        return False
    # 必填的「文件槽位」只能由真实文件引用覆盖；纯参数示例不因缺少文件被判不可用。
    return not (_required_slots(tool, version) - {item["field"] for item in files})


async def _load_file_records(
    db: AsyncSession, files: Iterable[dict[str, Any]]
) -> dict[str, FileModel]:
    ids = [item["file_id"] for item in files]
    if not ids:
        return {}
    rows = (
        await db.execute(
            select(FileModel).where(
                FileModel.id.in_(ids), FileModel.deleted_at.is_(None)
            )
        )
    ).scalars()
    return {str(row.id): row for row in rows}


async def _storage_exists(record: FileModel) -> bool:
    try:
        local_path = _local_path(record)
        if local_path is not None:
            return await asyncio.to_thread(local_path.is_file)
        return await get_storage_backend(record.storage_backend or "local").exists(
            record.storage_path
        )
    except Exception:  # noqa: BLE001 - 存储探测失败按不存在处理
        return False


async def example_is_usable(
    db: AsyncSession,
    tool: Tool,
    example: ToolExampleInput,
    version: ToolVersion | None = None,
    *,
    check_storage: bool = True,
) -> bool:
    """唯一可用性判定：参数/槽位合法 + （默认）必填文件在存储中真实存在。

    管理端列表与公开端取用都走这里，避免「管理页显示可用、提交时静默回落默认示例」。
    仅需轻量预筛（如创建后即时回显）时可传 ``check_storage=False``，跳过存储探测。
    """
    target = version or tool.current_version
    if not _example_metadata_is_usable(tool, example, target):
        return False
    if not check_storage:
        return True
    return await _example_files_available(db, tool, example, target)


async def _example_files_available(
    db: AsyncSession,
    tool: Tool,
    example: ToolExampleInput,
    version: ToolVersion | None = None,
) -> bool:
    required = _required_slots(tool, version or tool.current_version)
    files = [item for item in example_files(example) if item["field"] in required]
    records = await _load_file_records(db, files)
    if len(records) != len(files):
        return False
    return all([await _storage_exists(record) for record in records.values()])


async def select_usable_example(
    db: AsyncSession, tool: Tool
) -> Optional[ToolExampleInput]:
    if tool.current_version is None:
        return None
    examples = await list_examples(db, tool.current_version)
    for example in examples:
        if await example_is_usable(db, tool, example, tool.current_version):
            return example
    return None


async def build_storage_example_response(
    db: AsyncSession, example: ToolExampleInput
) -> ToolExampleResponse:
    files = example_files(example)
    records = await _load_file_records(db, files)
    input_files = []
    for item in files:
        record = records.get(item["file_id"])
        exists = record is not None and await _storage_exists(record)
        input_files.append(
            ToolExampleFileResponse(
                field=item["field"],
                path=item["filename"],
                filename=item["filename"],
                size_bytes=item.get("size_bytes"),
                content_type=item.get("content_type"),
                exists=exists,
                previewable=exists and _is_previewable(item["filename"]),
            )
        )
    return ToolExampleResponse(
        name=example.name,
        description=example.description,
        params=example.params if isinstance(example.params, dict) else {},
        input_files=input_files,
    )


async def apply_storage_example(
    db: AsyncSession, current_user: User, tool: Tool, example: ToolExampleInput
) -> ToolExampleApplyResponse:
    required = _required_slots(tool, tool.current_version)
    files = example_files(example)
    records = await _load_file_records(db, files)
    registered: dict[str, FileUploadResponse] = {}
    created: list[tuple[str, str, str]] = []
    try:
        for item in files:
            record = records.get(item["file_id"])
            if record is None:
                if item["field"] in required:
                    raise NotFoundException(f"示例文件不存在: {item['filename']}")
                continue
            try:
                content = await _download_record(record)
            except Exception as exc:
                if not is_missing_object_error(exc):
                    raise
                if item["field"] in required:
                    raise NotFoundException("示例文件已更新，请刷新后重试") from exc
                continue
            stored = await store_file_bytes(
                db,
                content=content,
                filename=record.filename,
                content_type=record.content_type,
                source_type=FileSourceType.UPLOAD,
                owner_id=current_user.id,
            )
            created.append(
                (stored.id, stored.storage_backend or "local", stored.storage_path)
            )
            registered[item["field"]] = FileUploadResponse(
                id=stored.id,
                filename=stored.filename,
                size_bytes=stored.size_bytes,
                content_type=stored.content_type,
                sha256=stored.sha256,
            )
    except Exception:
        # 事务边界在这里：逐个确认数据库无行后再补偿对象存储。
        for _file_id, backend, path in created:
            await _compensate_absent_file(db, _file_id, backend, path)
        raise
    try:
        await db.commit()
    except Exception:
        for _file_id, backend, path in created:
            await _compensate_absent_file(db, _file_id, backend, path)
        raise
    return ToolExampleApplyResponse(
        params=example.params if isinstance(example.params, dict) else {},
        files=registered,
    )


async def preview_storage_example_file(
    db: AsyncSession, example: ToolExampleInput, field: str
) -> ToolExampleFilePreviewResponse:
    item = next(
        (entry for entry in example_files(example) if entry["field"] == field),
        None,
    )
    if item is None:
        raise NotFoundException("示例文件不存在")
    record = (await _load_file_records(db, [item])).get(item["file_id"])
    if record is None:
        raise NotFoundException("示例文件不存在")
    previewable = _is_previewable(item["filename"])
    content: Optional[str] = None
    truncated = False
    if previewable:
        try:
            raw = await _download_record(record)
        except Exception as exc:
            if not is_missing_object_error(exc):
                raise
            raise NotFoundException("示例文件已更新，请刷新后重试") from exc
        truncated = len(raw) > EXAMPLE_PREVIEW_MAX_BYTES
        content = raw[:EXAMPLE_PREVIEW_MAX_BYTES].decode("utf-8", errors="replace")
    return ToolExampleFilePreviewResponse(
        field=field,
        filename=item["filename"],
        content_type=item.get("content_type"),
        content=content,
        truncated=truncated,
        previewable=previewable,
    )
