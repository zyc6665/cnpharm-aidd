"""管理员工具管理路由。"""

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.services.tool_presentation import (
    build_validated_tool_contract,
    commit_or_raise_conflict,
    load_tool_for_response,
    load_tool_with_current_version,
    require_active_tool_category,
    serialize_tool,
)
from app.auth.dependencies import get_admin_user
from app.common.exceptions import ConflictException, NotFoundException, ValidationException
from app.common.responses import success_response
from app.execution.executor_types import RETIRED_BUILTIN_MESSAGE, is_retired_builtin
from app.logging.audit import AuditAction, ResourceType, get_audit_logger
from app.database.session import get_db
from app.models.tool_example_inputs import ToolExampleInput
from app.models.tools import Tag, Tool, ToolStatus
from app.models.users import User
from app.schemas.tools import (
    TagCreate,
    TagResponse,
    ToolExampleInputCreate,
    ToolExampleInputFileResponse,
    ToolExampleInputResponse,
    ToolExampleSchemaResponse,
    ToolExampleSlotResponse,
    ToolUpdate,
)
from app.services import tool_example_inputs as example_inputs
from app.services.run_legacy_projection import tool_version_config
from app.services.run_preparation import ensure_executor_not_retired

router = APIRouter()

LEGACY_TOOL_REGISTRATION_GONE_DETAIL = (
    "旧工具注册入口已下线，请使用管理员 Tool Package 注册流程"
)


@router.post("/import-config", response_model=dict)
async def import_tool_config(
    current_user: User = Depends(get_admin_user),
):
    raise HTTPException(status_code=410, detail=LEGACY_TOOL_REGISTRATION_GONE_DETAIL)


@router.post("/register-remote", response_model=dict)
async def register_remote_tool(
    current_user: User = Depends(get_admin_user),
):
    raise HTTPException(status_code=410, detail=LEGACY_TOOL_REGISTRATION_GONE_DETAIL)


@router.post("", response_model=dict)
async def create_tool(
    current_user: User = Depends(get_admin_user),
):
    raise HTTPException(status_code=410, detail=LEGACY_TOOL_REGISTRATION_GONE_DETAIL)


@router.put("/{tool_id}", response_model=dict)
async def update_tool(
    tool_id: str,
    tool_data: ToolUpdate,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = (
        await db.execute(
            select(Tool)
            .options(
                selectinload(Tool.tags),
                selectinload(Tool.current_version),
                selectinload(Tool.tool_category),
                joinedload(Tool.statistics),
            )
            .where(Tool.id == tool_id)
        )
    ).scalar_one_or_none()
    if not tool:
        raise NotFoundException("工具不存在")
    update_data = tool_data.model_dump(exclude_unset=True)
    updated_fields = sorted(update_data.keys())
    # 已下架的内置执行器不能再被管理接口改回可提交/公开状态，否则目录里
    # 的旧工具仍可选中，提交必得 422。
    if is_retired_builtin(tool_version_config(tool.current_version)) and (
        update_data.get("status") == ToolStatus.PUBLISHED.value
        or update_data.get("is_public") is True
    ):
        raise ValidationException(RETIRED_BUILTIN_MESSAGE)
    if "tag_ids" in update_data:
        tag_ids = update_data.pop("tag_ids")
        if tag_ids is not None:
            tool.tags = list(
                (
                    await db.execute(select(Tag).where(Tag.id.in_(tag_ids)))
                )
                .scalars()
                .all()
            )
    if "category_id" in update_data:
        category = await require_active_tool_category(db, update_data.pop("category_id"))
        tool.category_id = category.id
        tool.category = category.name
    update_data.pop("category", None)
    if "slug" in update_data and update_data["slug"] != tool.slug:
        duplicate = await db.execute(
            select(Tool.id).where(Tool.slug == update_data["slug"], Tool.id != tool.id)
        )
        if duplicate.scalar_one_or_none():
            raise ConflictException("工具标识已存在")
    for field, value in update_data.items():
        setattr(tool, field, value)
    await commit_or_raise_conflict(db, "工具标识已存在")
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.ADMIN_TOOL_UPDATE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={"updated_fields": updated_fields},
    )
    return success_response(
        data=serialize_tool(await load_tool_for_response(db, tool.id)),
        message="工具更新成功",
    )


async def _serialize_example(
    db: AsyncSession, tool: Tool, example: ToolExampleInput, version
) -> dict:
    return ToolExampleInputResponse(
        id=example.id,
        name=example.name,
        description=example.description,
        params=example.params if isinstance(example.params, dict) else {},
        files=[
            ToolExampleInputFileResponse(
                field=item["field"],
                file_id=item["file_id"],
                filename=item["filename"],
                size_bytes=item.get("size_bytes"),
                content_type=item.get("content_type"),
            )
            for item in example_inputs.example_files(example)
        ],
        usable=await example_inputs.example_is_usable(db, tool, example, version),
        created_at=example.created_at,
    ).model_dump()


@router.get("/{tool_id}/versions/{version_id}/examples/schema", response_model=dict)
async def get_version_example_schema(
    tool_id: str,
    version_id: str,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """按目标版本返回示例输入槽位与参数 schema。"""
    tool = await load_tool_for_response(db, tool_id)
    version = await example_inputs.get_tool_version(db, tool, version_id)
    slots = example_inputs.tool_input_slots(tool, version)
    return success_response(
        data=ToolExampleSchemaResponse(
            slots=[
                ToolExampleSlotResponse(
                    name=str(slot["name"]),
                    required=bool(slot.get("required", True)),
                )
                for slot in slots
            ],
            parameters_schema=example_inputs.tool_parameter_schema(tool, version),
        ).model_dump()
    )


@router.get("/{tool_id}/versions/{version_id}/examples", response_model=dict)
async def list_version_examples(
    tool_id: str,
    version_id: str,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = await load_tool_for_response(db, tool_id)
    version = await example_inputs.get_tool_version(db, tool, version_id)
    examples = await example_inputs.list_examples(db, version)
    return success_response(
        data=[await _serialize_example(db, tool, example, version) for example in examples]
    )


@router.post("/{tool_id}/versions/{version_id}/examples", response_model=dict)
async def create_version_example(
    tool_id: str,
    version_id: str,
    payload: ToolExampleInputCreate,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = await load_tool_for_response(db, tool_id)
    version = await example_inputs.get_tool_version(db, tool, version_id)
    example = await example_inputs.create_example(
        db,
        tool,
        version,
        name=payload.name,
        description=payload.description,
        params=payload.params,
        created_by=str(current_user.id),
    )
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictException("该工具版本下已存在同名示例") from exc
    await db.refresh(example)
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.ADMIN_TOOL_CREATE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={
            "version_id": version_id,
            "example_id": str(example.id),
            "name": example.name,
        },
    )
    return success_response(
        data=await _serialize_example(db, tool, example, version), message="示例已创建"
    )


@router.post(
    "/{tool_id}/versions/{version_id}/examples/{example_id}/files",
    response_model=dict,
)
async def upload_version_example_file(
    tool_id: str,
    version_id: str,
    example_id: str,
    field: str = Query(..., description="示例文件对应的输入槽位"),
    file: UploadFile = File(...),
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = await load_tool_for_response(db, tool_id)
    version = await example_inputs.get_tool_version(db, tool, version_id)
    example = await example_inputs.get_example(db, version, example_id)
    content = await file.read(example_inputs.MAX_EXAMPLE_FILE_BYTES + 1)
    result = await example_inputs.upload_example_file(
        db,
        tool,
        version,
        example,
        field=field,
        filename=file.filename or field,
        content_type=file.content_type,
        content=content,
    )
    # upload_example_file 已在其事务边界内提交并负责失败补偿。
    updated = result.example
    await db.refresh(updated)
    await example_inputs.purge_retired_files(db, result.retired_file_ids)
    stored_file = next(
        (item for item in example_inputs.example_files(updated) if item["field"] == field),
        None,
    )
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.ADMIN_TOOL_UPDATE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={
            "version_id": version_id,
            "example_id": str(updated.id),
            "field": field,
            "filename": stored_file["filename"] if stored_file else (file.filename or field),
            # 同名槽位上传会退役旧文件，留下 id 便于排查「旧文件去哪了」。
            "retired_files": list(result.retired_file_ids),
        },
    )
    return success_response(
        data=await _serialize_example(db, tool, updated, version), message="示例文件已上传"
    )


@router.delete(
    "/{tool_id}/versions/{version_id}/examples/{example_id}", response_model=dict
)
async def delete_version_example(
    tool_id: str,
    version_id: str,
    example_id: str,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = await load_tool_for_response(db, tool_id)
    version = await example_inputs.get_tool_version(db, tool, version_id)
    example = await example_inputs.get_example(db, version, example_id)
    example_name = example.name
    filename_by_id = {
        item["file_id"]: item["filename"] for item in example_inputs.example_files(example)
    }
    retired = await example_inputs.delete_example(db, example)
    await db.commit()
    await example_inputs.purge_retired_files(db, retired)
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.DELETE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={
            "version_id": version_id,
            "example_id": example_id,
            "name": example_name,
            # 带 filename 便于人工核对被回收的示例文件，而不只是 id。
            "retired_files": [
                {"file_id": file_id, "filename": filename_by_id.get(file_id)}
                for file_id in retired
            ],
        },
    )
    return success_response(message="示例已删除")


@router.delete("/{tool_id}", response_model=dict)
async def delete_tool(
    tool_id: str,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = (
        await db.execute(select(Tool).where(Tool.id == tool_id))
    ).scalar_one_or_none()
    if not tool:
        raise NotFoundException("工具不存在")
    tool_slug = tool.slug
    retired = await example_inputs.purge_example_files_for_tool(db, tool_id)
    await db.delete(tool)
    await db.commit()
    await example_inputs.purge_retired_files(db, retired)
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.DELETE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={"slug": tool_slug},
    )
    return success_response(message="工具删除成功")


@router.post("/{tool_id}/publish", response_model=dict)
async def publish_tool(
    tool_id: str,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    tool = await load_tool_with_current_version(db, tool_id)
    ensure_executor_not_retired(tool.current_version)
    errors = build_validated_tool_contract(tool)["validation"]["errors"]
    if errors:
        raise ValidationException("；".join(str(error) for error in errors))
    tool.status = ToolStatus.PUBLISHED.value
    await db.commit()
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.ADMIN_TOOL_UPDATE,
        target_type=ResourceType.TOOL,
        target_id=tool_id,
        changes={"status": ToolStatus.PUBLISHED.value},
    )
    return success_response(message="工具发布成功")


@router.post("/tags", response_model=dict)
async def create_tag(
    tag_data: TagCreate,
    current_user: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    existing = await db.execute(select(Tag).where(Tag.name == tag_data.name))
    if existing.scalar_one_or_none():
        raise ConflictException("标签已存在")
    tag = Tag(
        name=tag_data.name,
        color=tag_data.color,
        description=tag_data.description,
    )
    db.add(tag)
    await db.commit()
    await db.refresh(tag)
    get_audit_logger().log_admin_operation(
        admin_id=str(current_user.id),
        action=AuditAction.ADMIN_TOOL_CREATE,
        target_type=ResourceType.TOOL,
        target_id=str(tag.id),
        changes={"tag_name": tag.name},
    )
    return success_response(
        data=TagResponse.model_validate(tag).model_dump(),
        message="标签创建成功",
    )
