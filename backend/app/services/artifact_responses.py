"""Response projection helpers for typed Artifacts."""

from __future__ import annotations

from datetime import UTC
from urllib.parse import quote
from typing import Any

from sqlalchemy import inspect

from app.common.time import utcnow
from app.files.file_records import is_file_usable
from app.models.artifacts import Artifact, ArtifactVersionFile


def artifact_data(
    artifact: Artifact,
    *,
    include_versions: bool = False,
) -> dict[str, Any]:
    latest_version = getattr(artifact, "latest_version", None)
    data = {
        "id": artifact.id,
        "project_id": artifact.project_id,
        "artifact_type": artifact.artifact_type,
        "semantic_type": artifact.semantic_type,
        "standard_type": artifact.standard_type,
        "standard_version": artifact.standard_version,
        "name": artifact.name,
        "description": artifact.description,
        # latest_version_id 允许为空（历史/异常资产），不能假设指针一定有目标。
        "latest_version": (
            version_data(latest_version, artifact_id=artifact.id)
            if latest_version is not None
            else None
        ),
        "source_task_id": getattr(artifact, "source_task_id", None),
        "latest_version_id": getattr(artifact, "latest_version_id", None),
        "deduplicated": bool(getattr(artifact, "deduplicated", False)),
        "created_at": artifact.created_at,
        "updated_at": artifact.updated_at,
    }
    if include_versions:
        data["versions"] = [
            version_data(version, artifact_id=artifact.id)
            for version in artifact.versions
        ]
    return data


def version_data(
    version: Any,
    *,
    artifact_id: str | None = None,
) -> dict[str, Any]:
    files_state = _version_files_state(version)
    files: list[dict] = []
    if artifact_id:
        files = _version_files_data(
            artifact_id=artifact_id,
            version=version,
            available_links=files_state["available_links"],
        )
    return {
        "id": version.id,
        "version": version.version,
        "filename": version.filename,
        "content_type": version.content_type,
        "size_bytes": version.size_bytes,
        "sha256": version.sha256,
        "status": version.status,
        "manifest_json": version.manifest_json,
        # 标准化/工具写入的轻量摘要（分子数、行数、拒绝原因等）。列表页不需要
        # 打开 JSON 角色文件就能显示「库里有几个分子」。
        "summary_json": getattr(version, "summary_json", None),
        "expires_at": version.expires_at,
        "created_at": version.created_at,
        # 版本级来源：哪次执行（task）产出了这一版、以及该任务的哪一次尝试（重试/重放
        # 会产生新的 attempt）。用 getattr 兜底，兼容测试里以 SimpleNamespace 构造的
        # 轻量版本对象；真实 ORM 实例恒有这两列。
        "source_task_id": getattr(version, "source_task_id", None),
        "source_attempt_id": getattr(version, "source_attempt_id", None),
        "files": files,
        # 不可用关联文件数 + 版本整体文件状态，避免前端把 files: [] 一律当成「没有文件」。
        "missing_file_count": files_state["missing_file_count"],
        "file_status": _version_file_status(
            version,
            available_count=len(files_state["available_links"]),
            missing_file_count=files_state["missing_file_count"],
        ),
    }


def matches_delivery_metadata(
    artifact: Artifact,
    *,
    model_name: str | None,
    model_version: str | None,
    evidence_level: str | None,
    endpoint_ref: str | None,
    applicability_domain_status: str | None,
) -> bool:
    artifact_model_name = _artifact_metadata_value(artifact, "model_name")
    if model_name and artifact_model_name != model_name:
        return False

    artifact_model_version = _artifact_metadata_value(
        artifact,
        "model_version",
    )
    if (
        model_version
        and artifact_model_version != model_version
    ):
        return False

    artifact_evidence_level = _artifact_metadata_value(
        artifact,
        "evidence_level",
    )
    if (
        evidence_level
        and artifact_evidence_level != evidence_level
    ):
        return False

    artifact_endpoint_ref = _artifact_metadata_value(artifact, "endpoint_ref")
    if endpoint_ref and artifact_endpoint_ref != endpoint_ref:
        return False

    artifact_domain_status = _artifact_metadata_value(
        artifact,
        "applicability_domain_status",
    )
    if (
        applicability_domain_status
        and artifact_domain_status != applicability_domain_status
    ):
        return False
    return True


def content_disposition(filename: str) -> str:
    """构造安全的 ``Content-Disposition`` 头（attachment）。

    P2 硬化：原始文件名可能含 ``CR``/``LF`` 等控制字符（响应头注入）或引号，
    直接拼进头部会让攻击者注入额外的响应头或拆分响应。这里先把控制字符剔除，
    再用 RFC 5987 的 ``filename*=UTF-8''...`` 携带清洗后的原始文件名（中文等
    非 ASCII 名可无损还原），ASCII 回退名去掉引号与反斜杠以免破坏头部语法。
    """
    original = filename or ""
    # 仅保留可打印字符：剔除 CR/LF/NUL 及其它 C0/C1 控制字符，杜绝头注入。
    sanitized = "".join(ch for ch in original if ch >= " " and ch != "\x7f")
    # ASCII 回退：引号/反斜杠会破坏 ``filename=`` 的语法，非 ASCII 直接丢弃。
    ascii_fallback = sanitized.replace('"', "").replace("\\", "")
    ascii_fallback = ascii_fallback.encode("ascii", "ignore").decode("ascii").strip()
    if not ascii_fallback:
        ascii_fallback = "download"
    return (
        f"attachment; filename=\"{ascii_fallback}\"; "
        f"filename*=UTF-8''{quote(sanitized)}"
    )


def _version_file_data(
    *,
    artifact_id: str,
    version_id: str,
    file_link: ArtifactVersionFile,
) -> dict[str, Any]:
    file_record = file_link.file
    return {
        "id": file_link.id,
        "role": file_link.role,
        "file_id": file_link.file_id,
        "is_primary": file_link.is_primary,
        "sort_order": file_link.sort_order,
        "filename": file_record.filename if file_record else None,
        "content_type": file_record.content_type if file_record else None,
        "size_bytes": file_record.size_bytes if file_record else None,
        "sha256": file_record.sha256 if file_record else None,
        "download_url": (
            f"/api/v1/artifacts/{artifact_id}/versions/{version_id}"
            f"/files/{quote(file_link.role, safe='')}/download"
        ),
    }


def _is_relationship_unloaded(instance: Any, name: str) -> bool:
    """Return whether ``instance.<name>`` is a pending async lazy load.

    Accessing such a relationship raises ``MissingGreenlet``; response projection
    must stay safe even if a caller did not eager-load it.
    """
    try:
        state = inspect(instance)
    except Exception:
        return False
    unloaded = getattr(state, "unloaded", None)
    return bool(unloaded) and name in unloaded


def _file_link_is_usable(file_link: Any) -> bool:
    if _is_relationship_unloaded(file_link, "file"):
        return False
    file_record = getattr(file_link, "file", None)
    return file_record is not None and is_file_usable(file_record)


def _version_files_state(version: Any) -> dict[str, Any]:
    """Collect usable/unusable file links without triggering lazy loads."""
    if _is_relationship_unloaded(version, "files"):
        return {
            "loaded": False,
            "available_links": [],
            "missing_file_count": 0,
        }
    links = list(getattr(version, "files", None) or [])
    available_links: list[Any] = []
    missing_file_count = 0
    for file_link in links:
        if _file_link_is_usable(file_link):
            available_links.append(file_link)
        else:
            missing_file_count += 1
    return {
        "loaded": True,
        "available_links": available_links,
        "missing_file_count": missing_file_count,
    }


def _version_file_status(
    version: Any,
    *,
    available_count: int,
    missing_file_count: int,
) -> str:
    if getattr(version, "status", None) != "available":
        return "unavailable"
    expires_at = getattr(version, "expires_at", None)
    if expires_at is not None:
        current = utcnow()
        if getattr(expires_at, "tzinfo", None) is not None:
            expires_at = expires_at.astimezone(UTC).replace(tzinfo=None)
        if expires_at <= current:
            return "expired"
    if missing_file_count > 0 and available_count == 0:
        # 有关联行但全部不可用：元数据在、角色文件不可读。
        return "missing"
    if (
        available_count == 0
        and missing_file_count == 0
        and not str(getattr(version, "storage_key", "") or "").strip()
    ):
        # 既没有角色文件关联，也没有主文件 storage_key：确实没有任何可读文件。
        return "missing"
    # 主文件下载走 storage_key，不依赖 ArtifactVersionFile；只要 storage_key 仍在，
    # 没有角色关联行的历史/直传版本依然是可用的。
    return "available"


def _version_files_data(
    *,
    artifact_id: str | None,
    version: Any,
    available_links: list[Any] | None = None,
) -> list[dict]:
    if not artifact_id:
        return []
    if available_links is None:
        available_links = _version_files_state(version)["available_links"]
    return [
        _version_file_data(
            artifact_id=artifact_id,
            version_id=version.id,
            file_link=file_link,
        )
        for file_link in available_links
    ]


def _artifact_metadata_value(artifact: Artifact, key: str) -> str | None:
    manifest = artifact.latest_version.manifest_json
    if not isinstance(manifest, dict):
        return None
    metadata = manifest.get("metadata")
    if not isinstance(metadata, dict):
        return None
    value = metadata.get(key)
    if value is None:
        return None
    return str(value)
