"""工具版本示例输入（#312）。

示例参数与文件引用存 ``tool_example_inputs``，文件字节存 ``files`` 表
（``source_type=system``、``is_public=False``）。读取与 apply 都经工具读权限
校验，不暴露通用文件下载接口。
"""

from __future__ import annotations

import mimetypes
from typing import Any, Iterable, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.time import utcnow
from app.common.exceptions import (
    ConflictException,
    NotFoundException,
    ValidationException,
)
from app.files.writer import store_file_bytes
from app.models.files import File as FileModel
from app.models.files import FileSourceType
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
from app.services.tool_contracts import build_tool_contract
from app.services.tool_example_paths import EXAMPLE_PREVIEW_MAX_BYTES
from app.storage.factory import get_storage_backend
from app.tools.schema_validator import SchemaValidationError, ToolSchemaValidator


MAX_EXAMPLE_FILE_BYTES = 20 * 1024 * 1024


def example_content_type(filename: str) -> str:
    return mimetypes.guess_type(filename)[0] or "application/octet-stream"


def _is_previewable(filename: str, content_type: Optional[str]) -> bool:
    guessed = example_content_type(filename)
    if guessed.startswith("text/"):
        return True
    return (content_type or "").startswith("text/") or guessed in {
        "application/json",
        "application/xml",
    }


def tool_input_slots(
    tool: Tool, version: ToolVersion | None = None
) -> list[dict[str, Any]]:
    """工具契约里声明的输入槽位（含 required 标记）。"""
    contract = build_tool_contract(tool, tool_version=version or tool.current_version)
    artifacts = contract.get("artifacts") if isinstance(contract, dict) else None
    inputs = artifacts.get("inputs") if isinstance(artifacts, dict) else None
    return [item for item in (inputs or []) if isinstance(item, dict) and item.get("name")]


def tool_parameter_schema(
    tool: Tool, version: ToolVersion | None = None
) -> dict[str, Any]:
    target = version or tool.current_version
    config = target.config if target else {}
    if not isinstance(config, dict):
        return {}
    manifest = config.get("tool_package_manifest")
    if isinstance(manifest, dict):
        schema = manifest.get("parameters_schema")
        if isinstance(schema, dict):
            return schema
    schema = config.get("input_schema")
    return schema if isinstance(schema, dict) else {}


def validate_example_params(
    tool: Tool, params: dict[str, Any], version: ToolVersion | None = None
) -> None:
    schema = tool_parameter_schema(tool, version)
    if not schema or not schema.get("properties"):
        return
    try:
        ToolSchemaValidator.validate_input_params(params, schema, raise_exception=True)
    except SchemaValidationError as exc:
        raise ValidationException(f"示例参数不符合工具参数 schema: {exc.message}") from exc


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
    validate_example_params(tool, params, version)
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
        params=params,
        files=[],
        created_by=created_by,
    )
    db.add(example)
    await db.flush()
    return example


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
) -> ToolExampleInput:
    slots = {slot["name"] for slot in tool_input_slots(tool, version)}
    if field not in slots:
        raise ValidationException(f"未知的输入槽位: {field}")
    if len(content) > MAX_EXAMPLE_FILE_BYTES:
        raise ValidationException(
            f"示例文件不能超过 {MAX_EXAMPLE_FILE_BYTES // (1024 * 1024)} MB"
        )
    if not content:
        raise ValidationException("示例文件不能为空")

    stored = await store_file_bytes(
        db,
        content=content,
        filename=filename,
        content_type=content_type or example_content_type(filename),
        source_type=FileSourceType.SYSTEM,
        owner_id=None,
        is_public=False,
        is_permanent=True,
        file_meta={"tool_example_id": example.id, "field": field},
    )
    reference = {
        "field": field,
        "file_id": stored.id,
        "filename": stored.filename,
        "size_bytes": stored.size_bytes,
        "sha256": stored.sha256,
        "content_type": stored.content_type,
    }

    locked = (
        await db.execute(
            select(ToolExampleInput)
            .where(ToolExampleInput.id == example.id)
            .with_for_update()
        )
    ).scalar_one()
    remaining: list[dict[str, Any]] = []
    for item in example_files(locked):
        if item["field"] == field:
            await _retire_stored_file(db, item["file_id"])
            continue
        remaining.append(item)
    remaining.append(reference)
    locked.files = remaining
    await db.flush()
    return locked


async def _retire_stored_file(db: AsyncSession, file_id: str) -> None:
    """软删示例文件：blob 交给生命周期清理，避免事务回滚后文件记录指向空对象。"""
    record = await db.get(FileModel, file_id)
    if record is None or record.deleted_at is not None:
        return
    record.deleted_at = utcnow()
    record.is_public = False


async def delete_example(db: AsyncSession, example: ToolExampleInput) -> None:
    for item in example_files(example):
        await _retire_stored_file(db, item["file_id"])
    await db.delete(example)
    await db.flush()


async def purge_example_files_for_tool(db: AsyncSession, tool_id: str) -> None:
    """工具删除前回收其所有版本的示例文件对象。"""
    version_ids = list(
        (
            await db.execute(select(ToolVersion.id).where(ToolVersion.tool_id == tool_id))
        ).scalars()
    )
    if not version_ids:
        return
    examples = list(
        (
            await db.execute(
                select(ToolExampleInput).where(
                    ToolExampleInput.tool_version_id.in_(version_ids)
                )
            )
        ).scalars()
    )
    for example in examples:
        for item in example_files(example):
            await _retire_stored_file(db, item["file_id"])


def _required_slots(tool: Tool, version: ToolVersion | None = None) -> set[str]:
    return {
        str(slot["name"])
        for slot in tool_input_slots(tool, version)
        if slot.get("required", True)
    }


def example_is_usable(
    tool: Tool,
    example: ToolExampleInput,
    version: ToolVersion | None = None,
) -> bool:
    files = example_files(example)
    if not files:
        return False
    slots = {slot["name"] for slot in tool_input_slots(tool, version)}
    if any(item["field"] not in slots for item in files):
        return False
    if len({item["field"] for item in files}) != len(files):
        return False
    params = example.params if isinstance(example.params, dict) else {}
    if not isinstance(example.params, dict):
        return False
    try:
        validate_example_params(tool, params, version)
    except ValidationException:
        return False
    covered = {item["field"] for item in files} | set(params)
    return _required_slots(tool, version).issubset(covered)


async def _example_files_available(
    db: AsyncSession, example: ToolExampleInput
) -> bool:
    files = example_files(example)
    records = await _load_file_records(db, files)
    return len(records) == len(files)


async def select_usable_example(
    db: AsyncSession, tool: Tool
) -> Optional[ToolExampleInput]:
    if tool.current_version is None:
        return None
    examples = await list_examples(db, tool.current_version)
    for example in examples:
        if not example_is_usable(tool, example, tool.current_version):
            continue
        if await _example_files_available(db, example):
            return example
    return None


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


async def build_storage_example_response(
    db: AsyncSession, example: ToolExampleInput
) -> ToolExampleResponse:
    files = example_files(example)
    records = await _load_file_records(db, files)
    input_files = [
        ToolExampleFileResponse(
            field=item["field"],
            path=item["filename"],
            filename=item["filename"],
            size_bytes=item.get("size_bytes"),
            content_type=item.get("content_type"),
            exists=item["file_id"] in records,
            previewable=item["file_id"] in records
            and _is_previewable(item["filename"], item.get("content_type")),
        )
        for item in files
    ]
    return ToolExampleResponse(
        name=example.name,
        description=example.description,
        params=example.params if isinstance(example.params, dict) else {},
        input_files=input_files,
    )


async def apply_storage_example(
    db: AsyncSession, current_user: User, example: ToolExampleInput
) -> ToolExampleApplyResponse:
    files = example_files(example)
    records = await _load_file_records(db, files)
    registered: dict[str, FileUploadResponse] = {}
    for item in files:
        record = records.get(item["file_id"])
        if record is None:
            raise NotFoundException(f"示例文件不存在: {item['filename']}")
        content = await get_storage_backend(
            record.storage_backend or "local"
        ).download(record.storage_path)
        stored = await store_file_bytes(
            db,
            content=content,
            filename=record.filename,
            content_type=record.content_type,
            source_type=FileSourceType.UPLOAD,
            owner_id=current_user.id,
        )
        registered[item["field"]] = FileUploadResponse(
            id=stored.id,
            filename=stored.filename,
            size_bytes=stored.size_bytes,
            content_type=stored.content_type,
            sha256=stored.sha256,
        )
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
    previewable = _is_previewable(item["filename"], item.get("content_type"))
    content: Optional[str] = None
    truncated = False
    if previewable:
        raw = await get_storage_backend(record.storage_backend or "local").download(
            record.storage_path
        )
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
