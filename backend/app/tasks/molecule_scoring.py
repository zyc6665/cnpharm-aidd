"""分子生成任务的统一评分后处理。"""

from __future__ import annotations

import csv
import io
import json
import logging
import math
import mimetypes
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.archive_limits import (
    MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES,
)
from app.common.exceptions import ValidationException
from app.execution.standard_contracts import is_supported_result_version
from app.files.content import read_file_bytes
from app.models.files import File as FileModel, FileSourceType
from app.models.tasks import Task
from app.models.tools import Tool, ToolVersion
from app.tasks.attempts import attempt_output_file_id
from app.files.writer import store_file_bytes

logger = logging.getLogger(__name__)

TOP_MOLECULE_LIMIT = 10
SCORE_CSV_NAME = "molecule_scores.csv"
TOP_SDF_NAME = "top10_molecules.sdf"


@dataclass(frozen=True)
class MoleculeCandidate:
    """一个待评分的小分子 SDF 记录。"""

    source_file_id: str
    source_filename: str
    sdf_file: str
    record_index: int
    global_index: int
    sdf_record: str


@dataclass(frozen=True)
class DescriptorScores:
    """QED/SA 等分子性质评分。"""

    smiles: str | None = None
    qed: float | None = None
    sa: float | None = None
    error: str | None = None


@dataclass(frozen=True)
class MoleculeScore:
    candidate: MoleculeCandidate
    smiles: str | None
    qed: float | None
    sa: float | None
    vina_score: float | None
    composite_score: float
    error: str | None = None


def split_sdf_records(text: str) -> list[str]:
    """按 $$$$ 分割 SDF，并保留每条记录的终止符。"""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    records: list[str] = []

    for part in normalized.split("$$$$"):
        if part.startswith("\n"):
            part = part[1:]
        if not part.strip():
            continue
        record = part.rstrip() + "\n$$$$\n"
        records.append(record)

    return records or ([normalized if normalized.endswith("\n") else f"{normalized}\n"] if normalized.strip() else [])


def _relative_name(file_record: FileModel) -> str:
    meta = file_record.file_meta if isinstance(file_record.file_meta, dict) else {}
    relative_path = meta.get("relative_path")
    return str(relative_path or file_record.filename)


def _is_sdf_file(file_record: FileModel) -> bool:
    name = _relative_name(file_record).lower()
    content_type = (file_record.content_type or "").lower()
    return name.endswith(".sdf") or "mdl-sdfile" in content_type


def _is_sdf_zip(file_record: FileModel) -> bool:
    name = _relative_name(file_record).lower()
    return name.endswith(".zip") and ("sdf" in name or "molecule" in name)


def _candidate_name(base_name: str, record_index: int, record_count: int) -> str:
    if record_count <= 1:
        return base_name
    path = Path(base_name)
    stem = path.stem or "molecule"
    suffix = path.suffix or ".sdf"
    parent = path.parent.as_posix()
    filename = f"{stem}_{record_index}{suffix}"
    return filename if parent == "." else f"{parent}/{filename}"


def _extract_candidates_from_sdf_content(
    file_record: FileModel,
    *,
    next_global_index: int,
    content: bytes,
) -> list[MoleculeCandidate]:
    text = content.decode("utf-8", errors="replace")
    records = split_sdf_records(text)
    base_name = _relative_name(file_record)

    return [
        MoleculeCandidate(
            source_file_id=str(file_record.id),
            source_filename=file_record.filename,
            sdf_file=_candidate_name(base_name, index, len(records)),
            record_index=index,
            global_index=next_global_index + index,
            sdf_record=record,
        )
        for index, record in enumerate(records)
    ]


def _extract_candidates_from_zip_content(
    file_record: FileModel,
    *,
    next_global_index: int,
    content: bytes,
) -> list[MoleculeCandidate]:
    candidates: list[MoleculeCandidate] = []
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        infos = archive.infolist()
        # P2 硬化：先卡条目数，再在逐成员流式读取时累计解压字节，超限即中止，
        # 不再 ``archive.read()`` 把单个（可能被伪造体积的）成员整段读入内存。
        if len(infos) > MAX_ARCHIVE_ENTRIES:
            raise ValidationException(
                f"压缩包条目数超过上限 {MAX_ARCHIVE_ENTRIES}"
            )
        decompressed_total = 0
        for info in sorted(infos, key=lambda item: item.filename):
            member_name = info.filename
            if member_name.endswith("/") or not member_name.lower().endswith(".sdf"):
                continue
            chunks: list[bytes] = []
            with archive.open(info) as handle:
                while True:
                    chunk = handle.read(1024 * 1024)
                    if not chunk:
                        break
                    decompressed_total += len(chunk)
                    if decompressed_total > MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                        raise ValidationException(
                            "压缩包解压后总大小超过上限 "
                            f"{MAX_ARCHIVE_UNCOMPRESSED_BYTES // (1024 * 1024)}MB"
                        )
                    chunks.append(chunk)
            text = b"".join(chunks).decode("utf-8", errors="replace")
            records = split_sdf_records(text)
            for record_index, record in enumerate(records):
                candidates.append(
                    MoleculeCandidate(
                        source_file_id=str(file_record.id),
                        source_filename=file_record.filename,
                        sdf_file=_candidate_name(member_name, record_index, len(records)),
                        record_index=record_index,
                        global_index=next_global_index + len(candidates),
                        sdf_record=record,
                    )
                )

    return candidates


async def extract_molecule_candidates(output_files: list[FileModel]) -> list[MoleculeCandidate]:
    """从任务输出文件中提取全部 SDF 分子候选。"""
    candidates: list[MoleculeCandidate] = []
    for file_record in output_files:
        if not file_record.storage_path:
            continue
        try:
            content = await read_file_bytes(file_record)
        except FileNotFoundError:
            continue
        if _is_sdf_file(file_record):
            candidates.extend(
                _extract_candidates_from_sdf_content(
                    file_record,
                    next_global_index=len(candidates),
                    content=content,
                )
            )
        elif _is_sdf_zip(file_record):
            candidates.extend(
                _extract_candidates_from_zip_content(
                    file_record,
                    next_global_index=len(candidates),
                    content=content,
                )
            )
    return candidates


def _rdkit_sa_score(mol: Any) -> float | None:
    try:
        from rdkit.Contrib.SA_Score import sascorer  # type: ignore
    except Exception as exc:
        logger.debug("RDKit SA scorer unavailable: %s", exc)
        return None

    try:
        return float(sascorer.calculateScore(mol))
    except Exception as exc:
        logger.debug("RDKit SA scoring failed: %s", exc)
        return None


def score_molecule_descriptors(candidate: MoleculeCandidate) -> DescriptorScores:
    """使用 RDKit 计算 QED/SA；缺依赖时返回错误而不打断任务。"""
    try:
        from rdkit import Chem  # type: ignore
        from rdkit.Chem import QED  # type: ignore
    except Exception:
        return DescriptorScores(error="RDKit unavailable")

    mol = Chem.MolFromMolBlock(candidate.sdf_record, sanitize=True, removeHs=False)
    if mol is None:
        return DescriptorScores(error="Invalid SDF molecule")

    smiles = Chem.MolToSmiles(mol) or None
    try:
        qed = float(QED.qed(mol))
    except Exception:
        qed = None

    sa = _rdkit_sa_score(mol)
    error = None if sa is not None else "SA scorer unavailable"
    return DescriptorScores(smiles=smiles, qed=qed, sa=sa, error=error)


def _artifact_vina_score(sdf_record: str) -> float | None:
    """只读当前记录的评分属性，避免按文件顺序将别的分数配给该记录。

    平台进程不再调用本机 Vina/OpenBabel 补算对接分数，``vina_score`` 完全来自
    上游产物 SDF 中的 ``> <vina_score>`` / ``> <vina_affinity>`` 属性；未携带该
    属性的候选（例如 toolchain ``vina-docking`` 只输出 ranking CSV 与 report JSON）
    该列为空，排序回落到 QED 降序、SA 升序。

    TODO: toolchain vina-docking 的 ``report``/``ranking`` 产物改读 ranking CSV 的
    对接分数列回填 ``vina_score``，届时 ``vina_enabled`` 才会对对接结果生效。
    """
    lines = sdf_record.splitlines()
    for index, line in enumerate(lines[:-1]):
        # RDKit may append a record number after the field name.
        if not re.match(r"^>\s*<(?:vina_score|vina_affinity)>", line, re.IGNORECASE):
            continue
        try:
            value = float(lines[index + 1])
        except ValueError:
            continue
        if math.isfinite(value):
            return value
    return None


def _composite_score(qed: float | None, sa: float | None, vina_score: float | None) -> float:
    qed_norm = max(0.0, min(1.0, qed if qed is not None else 0.0))
    sa_norm = max(0.0, min(1.0, (10.0 - sa) / 9.0)) if sa is not None else 0.0
    vina_norm = max(0.0, min(1.0, -vina_score / 12.0)) if vina_score is not None else 0.0
    if vina_score is not None:
        return round(vina_norm * 0.6 + qed_norm * 0.3 + sa_norm * 0.1, 6)
    return round(qed_norm * 0.7 + sa_norm * 0.3, 6)


def _sort_key(score: MoleculeScore) -> tuple[float, float, float, int]:
    if score.vina_score is not None:
        return (0.0, score.vina_score, -(score.qed if score.qed is not None else -math.inf), score.candidate.global_index)
    return (
        1.0,
        -(score.qed if score.qed is not None else -math.inf),
        score.sa if score.sa is not None else math.inf,
        score.candidate.global_index,
    )


def score_candidates(candidates: list[MoleculeCandidate]) -> list[MoleculeScore]:
    scores: list[MoleculeScore] = []
    for candidate in candidates:
        descriptor = score_molecule_descriptors(candidate)
        vina_score = _artifact_vina_score(candidate.sdf_record)
        scores.append(
            MoleculeScore(
                candidate=candidate,
                smiles=descriptor.smiles,
                qed=descriptor.qed,
                sa=descriptor.sa,
                vina_score=vina_score,
                composite_score=_composite_score(descriptor.qed, descriptor.sa, vina_score),
                error=descriptor.error,
            )
        )

    return sorted(scores, key=_sort_key)


def _csv_value(value: float | str | int | None) -> str | float | int:
    if value is None:
        return ""
    if isinstance(value, float):
        return round(value, 6)
    return value


def build_scores_csv(scores: list[MoleculeScore]) -> bytes:
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["rank", "index", "smiles", "sdf_file", "qed", "sa", "vina_score", "composite_score", "error"])
    for rank, score in enumerate(scores, start=1):
        writer.writerow(
            [
                rank,
                score.candidate.record_index,
                score.smiles or "",
                score.candidate.sdf_file,
                _csv_value(score.qed),
                _csv_value(score.sa),
                _csv_value(score.vina_score),
                _csv_value(score.composite_score),
                score.error or "",
            ]
        )
    return output.getvalue().encode("utf-8")


def build_top_sdf(scores: list[MoleculeScore], limit: int = TOP_MOLECULE_LIMIT) -> bytes:
    content = "".join(score.candidate.sdf_record for score in scores[:limit])
    return content.encode("utf-8")


async def _load_files_by_ids(db: AsyncSession, file_ids: list[str]) -> list[FileModel]:
    if not file_ids:
        return []

    result = await db.execute(select(FileModel).where(FileModel.id.in_(file_ids)))
    files = {str(file.id): file for file in result.scalars().all()}
    return [files[file_id] for file_id in file_ids if file_id in files]


async def _load_tool(db: AsyncSession, task: Task) -> Tool | None:
    if not task.tool_id:
        return None
    return await db.get(Tool, str(task.tool_id))


def _capability_from_config(config: dict[str, Any]) -> str | None:
    raw_capability = config.get("agent_capability")
    if isinstance(raw_capability, dict) and raw_capability.get("enabled") is True:
        return str(raw_capability.get("capability") or "")
    if isinstance(raw_capability, str):
        return raw_capability
    return None


def _config_outputs_generated_ligand(config: dict[str, Any]) -> bool:
    raw_capability = config.get("agent_capability")
    outputs = raw_capability.get("outputs") if isinstance(raw_capability, dict) else None
    if not isinstance(outputs, list):
        outputs = config.get("agent_outputs")
    if not isinstance(outputs, list):
        return False
    return any(
        isinstance(item, dict) and item.get("semantic_type") == "generated_ligand"
        for item in outputs
    )


def _is_molecule_generation_tool(tool_version: ToolVersion, tool: Tool | None) -> bool:
    config = tool_version.config if isinstance(tool_version.config, dict) else {}
    if _capability_from_config(config) == "molecule_generation":
        return True
    if _config_outputs_generated_ligand(config):
        return True

    if tool:
        try:
            from app.tools.capabilities import AIDD_TOOL_CAPABILITIES

            capability = AIDD_TOOL_CAPABILITIES.get(tool.slug)
            return bool(capability and capability.capability == "molecule_generation")
        except Exception as exc:
            logger.debug(
                "Failed to resolve AIDD capability for tool %s: %s",
                tool.slug,
                exc,
            )
            return False
    return False


def _output_ids(output_result: dict[str, Any]) -> list[str]:
    ids: list[str] = []
    direct_ids = output_result.get("output_file_ids")
    if isinstance(direct_ids, list):
        ids.extend(str(file_id) for file_id in direct_ids if file_id)

    nested = output_result.get("result")
    if (
        isinstance(nested, dict)
        and not _is_standard_result(nested)
        and isinstance(nested.get("output_file_ids"), list)
    ):
        ids.extend(str(file_id) for file_id in nested["output_file_ids"] if file_id)

    deduped: list[str] = []
    seen: set[str] = set()
    for file_id in ids:
        if file_id in seen:
            continue
        seen.add(file_id)
        deduped.append(file_id)
    return deduped


def _merge_output_ids(output_result: dict[str, Any], file_ids: list[str]) -> None:
    deduped: list[str] = []
    seen: set[str] = set()
    for file_id in [*_output_ids(output_result), *file_ids]:
        if file_id in seen:
            continue
        seen.add(file_id)
        deduped.append(file_id)

    output_result["output_file_ids"] = deduped
    nested = output_result.get("result")
    if isinstance(nested, dict) and not _is_standard_result(nested):
        nested["output_file_ids"] = deduped


def _is_standard_result(result: dict[str, Any]) -> bool:
    return is_supported_result_version(result.get("result_version"))


async def _store_artifact(
    db: AsyncSession,
    *,
    task: Task,
    filename: str,
    content: bytes,
    relative_path: str,
) -> FileModel:
    content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    if filename.endswith(".sdf"):
        content_type = "chemical/x-mdl-sdfile"
    elif filename.endswith(".csv"):
        content_type = "text/csv"

    return await store_file_bytes(
        db,
        # 与执行器产物同一派生规则：同 attempt 重投时覆盖同一存储对象，
        # 不额外留下第二份物理文件（issue #315）。
        file_id=attempt_output_file_id(task, relative_path),
        content=content,
        filename=filename,
        content_type=content_type,
        source_type=FileSourceType.TOOL_OUTPUT,
        owner_id=task.user_id,
        file_meta={
            "relative_path": relative_path,
            "original_name": filename,
            "generated_by": "molecule_scoring",
        },
    )


def _summary(scores: list[MoleculeScore]) -> dict[str, Any]:
    """汇总评分结果。

    ``vina_enabled`` 仅在至少一个候选带有限 ``vina_score`` 时为 True（见
    ``_artifact_vina_score``：分数只读 SDF 属性，平台不再补算）；全部为空时
    ``vina_count == 0``、``vina_enabled`` 为 False，排序按 QED 降序、SA 升序。
    """
    errors = [score.error for score in scores if score.error]
    vina_count = sum(score.vina_score is not None for score in scores)
    return {
        "enabled": True,
        "candidate_count": len(scores),
        "top_count": min(TOP_MOLECULE_LIMIT, len(scores)),
        "ranking": "vina_score asc, qed desc, sa asc",
        "vina_enabled": vina_count > 0,
        "qed_count": sum(1 for score in scores if score.qed is not None),
        "sa_count": sum(1 for score in scores if score.sa is not None),
        "vina_count": vina_count,
        "errors": errors[:10],
    }


async def append_molecule_scoring_artifacts(
    db: AsyncSession,
    task: Task,
    tool_version: ToolVersion,
    output_result: dict[str, Any],
) -> dict[str, Any]:
    """如果是分子生成任务，则追加评分 CSV 和 Top10 SDF 到输出。"""
    tool = await _load_tool(db, task)
    if not _is_molecule_generation_tool(tool_version, tool):
        return output_result

    output_file_ids = _output_ids(output_result)
    output_files = await _load_files_by_ids(db, output_file_ids)
    candidates = await extract_molecule_candidates(output_files)
    if not candidates:
        return output_result

    scores = score_candidates(candidates)
    if not scores:
        return output_result

    score_csv = await _store_artifact(
        db,
        task=task,
        filename=SCORE_CSV_NAME,
        content=build_scores_csv(scores),
        relative_path=f"artifacts/{SCORE_CSV_NAME}",
    )
    top_sdf = await _store_artifact(
        db,
        task=task,
        filename=TOP_SDF_NAME,
        content=build_top_sdf(scores),
        relative_path=f"artifacts/{TOP_SDF_NAME}",
    )

    _merge_output_ids(output_result, [str(score_csv.id), str(top_sdf.id)])
    summary = _summary(scores)
    nested = output_result.get("result")
    if isinstance(nested, dict) and not _is_standard_result(nested):
        nested["molecule_scoring"] = summary
    else:
        output_result["molecule_scoring"] = summary

    logger.info(
        "Molecule scoring appended %s and %s for task %s: %s",
        SCORE_CSV_NAME,
        TOP_SDF_NAME,
        task.id,
        json.dumps(summary, ensure_ascii=False),
    )
    return output_result
