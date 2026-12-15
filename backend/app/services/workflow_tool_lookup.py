"""Workflow tool availability lookup."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.common.exceptions import ValidationException
from app.models.tools import Tool, ToolProviderType, ToolStatus


async def load_available_workflow_tool(
    db: AsyncSession,
    *,
    node: dict[str, Any],
    pinned_version_id: Any | None = None,
) -> Tool:
    """Load the active tool version a workflow node is allowed to run.

    这里只做工具可见性校验；版本可用性按「节点固定版本优先」判断：有 run
    快照时不能因为实时 ``current_version`` 被停用/废弃而误拒历史 run，实际
    版本的执行器校验由调用方完成。新建 run 固化版本时调用方不传
    ``pinned_version_id``，仍会校验实时版本可用。

    另：这里不直接校验「内置执行器已下线」，必须由调用方对**实际解析出的
    版本**（run 快照优先于实时 current_version）校验，否则快照固定了合法
    k8s_job 版本的历史 run 会被实时 builtin 版本误拒。
    """
    tool_id = node.get("tool_id")
    tool_slug = node.get("tool_slug")
    query = select(Tool).options(selectinload(Tool.current_version))
    if tool_id:
        query = query.where(Tool.id == str(tool_id))
    elif tool_slug:
        query = query.where(Tool.slug == str(tool_slug))
    else:
        raise ValidationException("Workflow tool node is missing tool_id or tool_slug")

    result = await db.execute(query)
    tool = result.scalar_one_or_none()
    if not tool:
        raise ValidationException(f"Workflow tool is not configured: {tool_slug or tool_id}")
    # 仅在执行器仍受支持时允许历史工作流引用已下架的平台工具。
    if tool.status not in {ToolStatus.PUBLISHED.value, ToolStatus.DEPRECATED.value} or (
        tool.is_public is not True and tool.provider_type != ToolProviderType.PLATFORM.value
    ):
        raise ValidationException(f"Workflow tool is unavailable: {tool.slug}")
    if pinned_version_id:
        # 历史 run：版本是否存在、是否属于该工具由 load_resolved_tool_version 校验；
        # 这里不拿实时 current_version 的状态做决定。
        return tool
    if (
        not tool.current_version
        or tool.current_version.is_active is not True
        or tool.current_version.deprecated is True
    ):
        raise ValidationException(f"Workflow tool has no active version: {tool.slug}")
    return tool
