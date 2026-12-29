#!/usr/bin/env python3
"""拆分存量跨工具/跨手动上传串台 Artifact，重排连续版本号并清洗旧内置工具名。

用法：
    python scripts/split_mixed_artifacts.py                     # 默认 --dry-run，只打印计划不写库
    python scripts/split_mixed_artifacts.py --project-id <uuid> # 仅检查单个项目
    python scripts/split_mixed_artifacts.py --apply             # 单事务执行拆分与清洗

执行前建议：
- 生产或共享联调库执行 ``--apply`` 前，请先执行 ``pg_dump`` 备份（Windows Git Bash 请走 stdout
  重定向，如 ``pg_dump ... > backup.dump``），并先用默认 ``--dry-run`` 核对输出。

安全不变量：
- 仅调整 ``artifact_versions.artifact_id`` 与连续 ``version`` 序号，**不改变任何
  ``artifact_versions.id``**，因此 ``artifact_lineage``、``artifact_version_files``
  及历史任务输入绑定全部保持完整。
- 幂等：重复执行第二次不会产生任何新增拆分或修改。
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Sequence
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.models.artifacts import Artifact, ArtifactVersion  # noqa: E402
from app.models.tasks import Task  # noqa: E402
from app.models.tools import Tool, ToolStatus  # noqa: E402


DEPRECATED_BUILTIN_TOOL_NAMES: dict[str, str] = {
    "builtin-ligand-preparation": "配体准备",
    "builtin-protein-preparation": "蛋白准备",
    "builtin-rdkit-conformer": "RDKit 构象生成",
    "builtin-rdkit-properties": "RDKit 描述符计算",
    "builtin-sdf-to-pdb": "SDF 转 PDB",
    "builtin-sdf-to-smiles-csv": "SDF 转 SMILES/CSV",
    "builtin-vina-docking": "AutoDock Vina 分子对接",
}


@dataclass
class SplitAction:
    project_id: str
    original_artifact_id: str
    original_name: str
    artifact_type: str
    bucket_kind: str
    bucket_label: str
    new_name: str
    version_ids: list[str]
    old_versions: list[int]


@dataclass
class CompactAction:
    project_id: str
    artifact_id: str
    artifact_name: str
    old_versions: list[int]
    new_versions: list[int]


@dataclass
class ToolRenameAction:
    slug: str
    old_name: str
    new_name: str


@dataclass
class RepairReport:
    scanned_artifacts: int = 0
    mixed_artifacts: int = 0
    created_artifacts: int = 0
    moved_versions: int = 0
    compacted_artifacts: int = 0
    renamed_tools: int = 0
    splits: list[SplitAction] = field(default_factory=list)
    compacts: list[CompactAction] = field(default_factory=list)
    tool_renames: list[ToolRenameAction] = field(default_factory=list)


BucketKey = tuple[str, str]


def _bucket_for_version(
    version: ArtifactVersion,
    task_tool_map: dict[str, str | None],
) -> BucketKey:
    if version.source_task_id:
        task_id = str(version.source_task_id)
        tool_id = task_tool_map.get(task_id)
        if tool_id:
            return ("tool", tool_id)
        return ("task", task_id)
    fname = (version.filename or "").strip() or str(version.id)
    return ("manual", fname)


def _choose_primary_bucket(
    artifact: Artifact,
    buckets: "OrderedDict[BucketKey, list[ArtifactVersion]]",
    task_tool_map: dict[str, str | None],
) -> BucketKey:
    if artifact.source_task_id:
        task_id = str(artifact.source_task_id)
        tool_id = task_tool_map.get(task_id)
        if tool_id and ("tool", tool_id) in buckets:
            return ("tool", tool_id)
        if ("task", task_id) in buckets:
            return ("task", task_id)
    return next(iter(buckets.keys()))


def _pick_latest_version(versions: Sequence[ArtifactVersion]) -> ArtifactVersion:
    available = [ver for ver in versions if ver.status == "available"]
    pool = available if available else list(versions)
    return max(pool, key=lambda ver: (ver.version, ver.created_at, ver.id))


async def _renumber_versions_sequentially(
    db: AsyncSession,
    versions: list[ArtifactVersion],
) -> None:
    """两段式重排（先负后正），避免触发 uq_artifact_versions_artifact_version 冲突。"""
    for idx, ver in enumerate(versions, start=1):
        ver.version = -idx
    await db.flush()
    for idx, ver in enumerate(versions, start=1):
        ver.version = idx
    await db.flush()


async def repair_mixed_artifacts(
    db: AsyncSession,
    *,
    project_id: str | None = None,
    apply: bool = False,
    compact_versions: bool = True,
    normalize_builtin_tool_names: bool = True,
) -> RepairReport:
    report = RepairReport()

    stmt = (
        select(Artifact)
        .options(selectinload(Artifact.versions))
        .order_by(Artifact.created_at.asc(), Artifact.id.asc())
    )
    if project_id:
        stmt = stmt.where(Artifact.project_id == project_id)
    artifacts = list((await db.execute(stmt)).scalars().all())
    report.scanned_artifacts = len(artifacts)

    task_ids: set[str] = set()
    for art in artifacts:
        if art.source_task_id:
            task_ids.add(str(art.source_task_id))
        for ver in art.versions:
            if ver.source_task_id:
                task_ids.add(str(ver.source_task_id))

    task_tool_map: dict[str, str | None] = {}
    if task_ids:
        task_rows = (
            await db.execute(
                select(Task.id, Task.tool_id).where(Task.id.in_(sorted(task_ids)))
            )
        ).all()
        task_tool_map = {
            str(row.id): (str(row.tool_id) if row.tool_id else None)
            for row in task_rows
        }

    for art in artifacts:
        versions = sorted(
            art.versions,
            key=lambda ver: (ver.version, ver.created_at, ver.id),
        )
        if not versions:
            continue

        buckets: OrderedDict[BucketKey, list[ArtifactVersion]] = OrderedDict()
        for ver in versions:
            key = _bucket_for_version(ver, task_tool_map)
            buckets.setdefault(key, []).append(ver)

        if len(buckets) > 1:
            report.mixed_artifacts += 1
            primary_key = _choose_primary_bucket(art, buckets, task_tool_map)
            primary_versions = buckets[primary_key]

            for bucket_key, bucket_versions in buckets.items():
                if bucket_key == primary_key:
                    continue
                bucket_kind, bucket_label = bucket_key
                new_name = (
                    bucket_versions[-1].filename
                    if bucket_kind == "manual" and bucket_versions[-1].filename
                    else art.name
                )
                report.created_artifacts += 1
                report.moved_versions += len(bucket_versions)
                report.splits.append(
                    SplitAction(
                        project_id=str(art.project_id),
                        original_artifact_id=str(art.id),
                        original_name=art.name,
                        artifact_type=art.artifact_type,
                        bucket_kind=bucket_kind,
                        bucket_label=bucket_label,
                        new_name=new_name,
                        version_ids=[str(v.id) for v in bucket_versions],
                        old_versions=[int(v.version) for v in bucket_versions],
                    )
                )

                if apply:
                    new_art = Artifact(
                        id=str(uuid4()),
                        project_id=art.project_id,
                        created_by=bucket_versions[0].created_by or art.created_by,
                        artifact_type=art.artifact_type,
                        semantic_type=art.semantic_type,
                        standard_type=art.standard_type,
                        standard_version=art.standard_version,
                        name=new_name,
                        description=art.description,
                        source_task_id=(
                            bucket_versions[0].source_task_id
                            if bucket_kind != "manual"
                            else None
                        ),
                        created_at=bucket_versions[0].created_at,
                        updated_at=bucket_versions[-1].created_at,
                    )
                    db.add(new_art)
                    await db.flush()

                    for ver in bucket_versions:
                        ver.artifact_id = new_art.id
                    await db.flush()

                    if compact_versions:
                        await _renumber_versions_sequentially(db, bucket_versions)

                    latest = _pick_latest_version(bucket_versions)
                    new_art.latest_version_id = latest.id
                    await db.flush()

            if apply:
                if primary_key[0] == "manual":
                    art.source_task_id = None
                elif not art.source_task_id:
                    art.source_task_id = primary_versions[0].source_task_id

                if compact_versions:
                    old_primary = [int(v.version) for v in primary_versions]
                    expected_primary = list(range(1, len(primary_versions) + 1))
                    if old_primary != expected_primary:
                        await _renumber_versions_sequentially(db, primary_versions)
                        report.compacted_artifacts += 1
                        report.compacts.append(
                            CompactAction(
                                project_id=str(art.project_id),
                                artifact_id=str(art.id),
                                artifact_name=art.name,
                                old_versions=old_primary,
                                new_versions=expected_primary,
                            )
                        )
                latest_primary = _pick_latest_version(primary_versions)
                art.latest_version_id = latest_primary.id
                await db.flush()
            elif compact_versions:
                old_primary = [int(v.version) for v in primary_versions]
                expected_primary = list(range(1, len(primary_versions) + 1))
                if old_primary != expected_primary:
                    report.compacted_artifacts += 1
                    report.compacts.append(
                        CompactAction(
                            project_id=str(art.project_id),
                            artifact_id=str(art.id),
                            artifact_name=art.name,
                            old_versions=old_primary,
                            new_versions=expected_primary,
                        )
                    )
            continue

        # 单一归属但版本号存在跳号（如 trajectory 仅剩 v6）
        if compact_versions:
            old_nums = [int(v.version) for v in versions]
            expected_nums = list(range(1, len(versions) + 1))
            if old_nums != expected_nums:
                report.compacted_artifacts += 1
                report.compacts.append(
                    CompactAction(
                        project_id=str(art.project_id),
                        artifact_id=str(art.id),
                        artifact_name=art.name,
                        old_versions=old_nums,
                        new_versions=expected_nums,
                    )
                )
                if apply:
                    await _renumber_versions_sequentially(db, versions)
                    latest = _pick_latest_version(versions)
                    art.latest_version_id = latest.id
                    await db.flush()

    if normalize_builtin_tool_names:
        # 仅清洗已下架（deprecated）的历史内置工具：在役/已发布工具的展示名由平台播种或管理员维护，
        # 可能包含人工定制名称，脚本不主动覆盖。
        tool_rows = list(
            (
                await db.execute(
                    select(Tool).where(
                        Tool.slug.in_(list(DEPRECATED_BUILTIN_TOOL_NAMES.keys())),
                        Tool.status == ToolStatus.DEPRECATED.value,
                    )
                )
            )
            .scalars()
            .all()
        )
        for tool in tool_rows:
            target_name = DEPRECATED_BUILTIN_TOOL_NAMES.get(tool.slug)
            if (
                target_name
                and tool.name != target_name
                and (tool.name or "").startswith("Aidd ")
            ):
                report.renamed_tools += 1
                report.tool_renames.append(
                    ToolRenameAction(
                        slug=tool.slug,
                        old_name=tool.name,
                        new_name=target_name,
                    )
                )
                if apply:
                    tool.name = target_name
        if apply and report.renamed_tools > 0:
            await db.flush()

    if apply:
        await db.commit()

    return report


def _print_report(report: RepairReport, *, applied: bool) -> None:
    mode = "APPLIED" if applied else "DRY-RUN"
    affected_projects = sorted(
        {item.project_id for item in report.splits}
        | {item.project_id for item in report.compacts}
    )
    print(f"[{mode}] 扫描产物: {report.scanned_artifacts}")
    print(
        f"[{mode}] 发现串台产物: {report.mixed_artifacts}，"
        f"拆分新建 Artifact: {report.created_artifacts}，"
        f"迁移版本: {report.moved_versions}，"
        f"重排跳号产物: {report.compacted_artifacts}，"
        f"规范化旧内置工具名: {report.renamed_tools}"
    )
    if affected_projects:
        summary_ids = ", ".join(pid[:8] for pid in affected_projects)
        print(f"[{mode}] 受影响项目: {len(affected_projects)} ({summary_ids})")
    else:
        print(f"[{mode}] 受影响项目: 0")
    for item in report.splits:
        print(
            f"  [SPLIT] proj={item.project_id[:8]} src={item.original_artifact_id[:8]} "
            f"({item.original_name!r}) -> new={item.new_name!r} "
            f"bucket={item.bucket_kind}:{item.bucket_label[:24]} versions={item.old_versions}"
        )
    for item in report.compacts:
        print(
            f"  [COMPACT] proj={item.project_id[:8]} art={item.artifact_id[:8]} "
            f"({item.artifact_name!r}) {item.old_versions} -> {item.new_versions}"
        )
    for item in report.tool_renames:
        print(f"  [TOOL] {item.slug}: {item.old_name!r} -> {item.new_name!r}")


async def _run_cli(args: argparse.Namespace) -> int:
    from app.database.session import async_session_factory

    async with async_session_factory() as db:
        report = await repair_mixed_artifacts(
            db,
            project_id=args.project_id,
            apply=args.apply,
            compact_versions=not args.skip_compact_versions,
            normalize_builtin_tool_names=not args.skip_builtin_tool_names,
        )
        _print_report(report, applied=args.apply)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="拆分跨工具/跨手动上传串台 Artifact，重排跳号版本并清洗旧内置工具名。"
    )
    parser.add_argument(
        "--project-id",
        default=None,
        help="仅处理指定项目 UUID（默认扫描全部项目）",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="实际写库（建议先执行 pg_dump 备份；不传此参数则只做只读 dry-run 演练）",
    )
    parser.add_argument(
        "--skip-compact-versions",
        action="store_true",
        help="跳过将跳号版本重排为连续 1..K",
    )
    parser.add_argument(
        "--skip-builtin-tool-names",
        action="store_true",
        help="跳过将已下架 builtin-* 工具的 Aidd 英文名更新为中文名",
    )
    args = parser.parse_args(argv)
    return asyncio.run(_run_cli(args))


if __name__ == "__main__":
    raise SystemExit(main())
