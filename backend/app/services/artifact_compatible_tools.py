"""Reverse lookup: which published tools can consume an Artifact version."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.artifacts import Artifact, ArtifactVersion
from app.models.tools import Tool, ToolProviderType, ToolStatus
from app.services.artifact_binding_resolver import (
    _artifact_version_type,
    _input_type,
    resolve_artifact_binding,
)
from app.services.artifact_responses import version_data
from app.services.standard_input_slots import artifact_input_slots_from_contract
from app.services.tool_presentation import build_validated_tool_contract


async def artifact_compatible_tools_data(
    db: AsyncSession,
    *,
    artifact: Artifact,
    version: ArtifactVersion,
) -> dict[str, Any]:
    """Return published tools whose contract input slots match this version.

    Binding decisions come from :func:`resolve_artifact_binding` unchanged so
    the reverse lookup agrees with ``prepare-preview`` and task submission.
    """
    tools = (
        (
            await db.execute(
                select(Tool)
                .options(selectinload(Tool.current_version))
                .where(
                    Tool.status == ToolStatus.PUBLISHED.value,
                    or_(
                        Tool.is_public.is_(True),
                        Tool.provider_type == ToolProviderType.PLATFORM.value,
                    ),
                    Tool.current_version_id.is_not(None),
                )
                .order_by(Tool.name.asc(), Tool.id.asc())
            )
        )
        .scalars()
        .all()
    )

    # 复用 resolver 的类型归一化：manifest 里的 type 优先，缺失时回退到 artifact 类型。
    type_view = SimpleNamespace(
        manifest_json=getattr(version, "manifest_json", None),
        artifact=artifact,
    )
    actual_type = _artifact_version_type(type_view)

    items: list[dict[str, Any]] = []
    for tool in tools:
        if tool.current_version is None:
            continue
        contract = build_validated_tool_contract(tool)
        validation = contract.get("validation")
        if not isinstance(validation, dict) or validation.get("status") != "valid":
            continue
        slots = artifact_input_slots_from_contract(contract)
        if not slots:
            continue
        for slot in slots:
            slot_type = _input_type(slot) or ""
            # 明显类型不兼容的槽位直接排除，不做“可能兼容”的误导性推荐。
            if not slot_type or slot_type != actual_type:
                continue
            decision = await resolve_artifact_binding(
                db,
                input_slot=slot,
                candidate_artifact_version_id=version.id,
            )
            items.append(
                {
                    "tool_id": tool.id,
                    "tool_slug": tool.slug,
                    "tool_name": tool.name,
                    "input_slot": decision.input_name,
                    "status": decision.status,
                    "reason": decision.reason,
                    "suggested_tool_slug": decision.suggested_tool_slug,
                    "selected_role": decision.selected_role,
                    "artifact_version_id": decision.artifact_version_id or version.id,
                }
            )

    return {
        "artifact_id": artifact.id,
        "version_id": version.id,
        "version": version_data(version, artifact_id=artifact.id),
        "items": items,
    }
