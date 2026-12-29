"""Unit tests for scripts/split_mixed_artifacts.py."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.base import Base  # noqa: E402
from app.models import (  # noqa: E402, F401
    Artifact,
    ArtifactLineage,
    ArtifactVersion,
    ArtifactVersionFile,
    File,
    Organization,
    Project,
    Task,
    Tool,
    ToolVersion,
    User,
)
from app.models.files import FileSourceType  # noqa: E402
from app.models.tasks import TaskStatus  # noqa: E402
from app.models.tools import ToolStatus  # noqa: E402
from app.models.users import UserRole, UserStatus  # noqa: E402


def _load_script_module():
    script_path = PROJECT_ROOT / "scripts" / "split_mixed_artifacts.py"
    spec = importlib.util.spec_from_file_location("split_mixed_artifacts", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["split_mixed_artifacts"] = module
    spec.loader.exec_module(module)
    return module


@pytest_asyncio.fixture
async def repair_db() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with factory() as session:
        yield session
    await engine.dispose()


async def _seed_mixed_project(db: AsyncSession) -> dict[str, str]:
    user = User(
        email="repair@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    org = Organization(name="Repair Org", slug="repair-org")
    db.add_all([user, org])
    await db.flush()
    project = Project(
        organization_id=org.id,
        created_by=user.id,
        name="Repair Project",
        status="active",
    )
    db.add(project)
    await db.flush()

    tool_a = Tool(
        owner_id=user.id,
        name="Pocket2Mol",
        slug="pocket2mol",
        status=ToolStatus.PUBLISHED.value,
    )
    tool_b = Tool(
        owner_id=user.id,
        name="LDDM",
        slug="lddm",
        status=ToolStatus.PUBLISHED.value,
    )
    deprecated_builtin = Tool(
        owner_id=user.id,
        name="Aidd Rdkit Properties",
        slug="builtin-rdkit-properties",
        status=ToolStatus.DEPRECATED.value,
    )
    db.add_all([tool_a, tool_b, deprecated_builtin])
    await db.flush()

    tv_a = ToolVersion(tool_id=tool_a.id, version="1.0.0", config={"type": "builtin"})
    tv_b = ToolVersion(tool_id=tool_b.id, version="1.0.0", config={"type": "builtin"})
    db.add_all([tv_a, tv_b])
    await db.flush()

    task_a = Task(
        user_id=user.id,
        project_id=project.id,
        tool_id=tool_a.id,
        tool_version_id=tv_a.id,
        status=TaskStatus.SUCCESS.value,
    )
    task_b1 = Task(
        user_id=user.id,
        project_id=project.id,
        tool_id=tool_b.id,
        tool_version_id=tv_b.id,
        status=TaskStatus.SUCCESS.value,
    )
    task_b2 = Task(
        user_id=user.id,
        project_id=project.id,
        tool_id=tool_b.id,
        tool_version_id=tv_b.id,
        status=TaskStatus.SUCCESS.value,
    )
    db.add_all([task_a, task_b1, task_b2])
    await db.flush()

    # 1) 混入 tool_a(v1)、manual(v3)、tool_b(v4, v7)、manual2(v15) 的串台 ligands
    mixed_ligands = Artifact(
        project_id=project.id,
        created_by=user.id,
        artifact_type="ligand_structure",
        semantic_type="ligand_structure",
        standard_type="ligand_structure",
        standard_version=1,
        name="ligands",
        source_task_id=task_a.id,
    )
    # 2) 单一归属但跳号的 trajectory(v6)
    gapped_traj = Artifact(
        project_id=project.id,
        created_by=user.id,
        artifact_type="md_trajectory",
        semantic_type="md_trajectory",
        standard_type="md_trajectory",
        standard_version=1,
        name="trajectory",
        source_task_id=task_a.id,
    )
    db.add_all([mixed_ligands, gapped_traj])
    await db.flush()

    v1 = ArtifactVersion(
        artifact_id=mixed_ligands.id,
        created_by=user.id,
        version=1,
        filename="p2m.sdf",
        size_bytes=100,
        sha256="1" * 64,
        storage_key="s/1.sdf",
        status="available",
        source_task_id=task_a.id,
    )
    v3 = ArtifactVersion(
        artifact_id=mixed_ligands.id,
        created_by=user.id,
        version=3,
        filename="frag.sdf",
        size_bytes=80,
        sha256="3" * 64,
        storage_key="s/3.sdf",
        status="available",
        source_task_id=None,
    )
    v4 = ArtifactVersion(
        artifact_id=mixed_ligands.id,
        created_by=user.id,
        version=4,
        filename="lddm_1.sdf",
        size_bytes=120,
        sha256="4" * 64,
        storage_key="s/4.sdf",
        status="available",
        source_task_id=task_b1.id,
    )
    v7 = ArtifactVersion(
        artifact_id=mixed_ligands.id,
        created_by=user.id,
        version=7,
        filename="lddm_2.sdf",
        size_bytes=130,
        sha256="7" * 64,
        storage_key="s/7.sdf",
        status="available",
        source_task_id=task_b2.id,
    )
    v15 = ArtifactVersion(
        artifact_id=mixed_ligands.id,
        created_by=user.id,
        version=15,
        filename="3htb_jz4.sdf",
        size_bytes=90,
        sha256="f" * 64,
        storage_key="s/15.sdf",
        status="available",
        source_task_id=None,
    )
    traj_v6 = ArtifactVersion(
        artifact_id=gapped_traj.id,
        created_by=user.id,
        version=6,
        filename="topology.pdb",
        size_bytes=500,
        sha256="6" * 64,
        storage_key="s/topo.pdb",
        status="available",
        source_task_id=task_a.id,
    )
    db.add_all([v1, v3, v4, v7, v15, traj_v6])
    await db.flush()
    mixed_ligands.latest_version_id = v15.id
    gapped_traj.latest_version_id = traj_v6.id

    f_rec = File(
        owner_id=user.id,
        project_id=project.id,
        filename="lddm_1.sdf",
        storage_path="s/4.sdf",
        content_type="chemical/x-mdl-sdfile",
        size_bytes=120,
        sha256="4" * 64,
        source_type=FileSourceType.TOOL_OUTPUT,
    )
    db.add(f_rec)
    await db.flush()
    db.add(
        ArtifactVersionFile(
            artifact_version_id=v4.id,
            role="structure_file",
            file_id=f_rec.id,
            is_primary=True,
            sort_order=0,
        )
    )
    db.add(
        ArtifactLineage(
            project_id=project.id,
            input_version_id=v3.id,
            output_version_id=v4.id,
            created_by=user.id,
            relation_type="derived_from",
        )
    )
    await db.commit()
    return {
        "project_id": project.id,
        "mixed_id": mixed_ligands.id,
        "v1_id": v1.id,
        "v3_id": v3.id,
        "v4_id": v4.id,
        "v7_id": v7.id,
        "v15_id": v15.id,
        "traj_v6_id": traj_v6.id,
        "builtin_tool_id": deprecated_builtin.id,
    }


@pytest.mark.asyncio
async def test_split_script_dry_run_apply_preserves_lineage_and_is_idempotent(
    repair_db: AsyncSession,
):
    mod = _load_script_module()
    ids = await _seed_mixed_project(repair_db)

    # 1) dry-run 不写库
    dry = await mod.repair_mixed_artifacts(repair_db, apply=False)
    assert dry.mixed_artifacts == 1
    assert dry.created_artifacts == 3  # manual frag.sdf, tool_b (v4+v7), manual 3htb_jz4.sdf
    assert dry.moved_versions == 4
    assert dry.compacted_artifacts == 1  # gapped trajectory v6 -> v1
    assert dry.renamed_tools == 1
    assert len((await repair_db.execute(select(Artifact))).scalars().all()) == 2

    # 2) apply 执行拆分、连续重排与旧内置工具中文名规范化
    applied = await mod.repair_mixed_artifacts(repair_db, apply=True)
    assert applied.created_artifacts == 3
    assert applied.renamed_tools == 1

    artifacts = (await repair_db.execute(select(Artifact))).scalars().all()
    assert len(artifacts) == 5  # 2 原行 + 3 新拆行

    # tool_b 的 v4/v7 合在一张独立 Artifact 下并连续重排为 v1/v2，且版本 ID 不变
    v4 = await repair_db.get(ArtifactVersion, ids["v4_id"])
    v7 = await repair_db.get(ArtifactVersion, ids["v7_id"])
    v3 = await repair_db.get(ArtifactVersion, ids["v3_id"])
    v15 = await repair_db.get(ArtifactVersion, ids["v15_id"])
    traj = await repair_db.get(ArtifactVersion, ids["traj_v6_id"])
    assert v4 is not None and v7 is not None and v3 is not None and v15 is not None and traj is not None
    assert v4.artifact_id == v7.artifact_id
    assert v4.artifact_id != ids["mixed_id"]
    assert [v4.version, v7.version] == [1, 2]
    assert v3.version == 1 and v15.version == 1 and traj.version == 1

    # 手动拆出的 Artifact 名字用真实文件名，而非沿用 ligands
    art_v3 = await repair_db.get(Artifact, v3.artifact_id)
    art_v15 = await repair_db.get(Artifact, v15.artifact_id)
    assert art_v3 is not None and art_v3.name == "frag.sdf" and art_v3.source_task_id is None
    assert art_v15 is not None and art_v15.name == "3htb_jz4.sdf" and art_v15.source_task_id is None

    # 血缘与角色文件引用 100% 保持原 version_id
    lineages = (await repair_db.execute(select(ArtifactLineage))).scalars().all()
    assert len(lineages) == 1
    assert lineages[0].input_version_id == ids["v3_id"]
    assert lineages[0].output_version_id == ids["v4_id"]
    vfiles = (await repair_db.execute(select(ArtifactVersionFile))).scalars().all()
    assert len(vfiles) == 1 and vfiles[0].artifact_version_id == ids["v4_id"]

    # 旧内置工具已更名为中文
    builtin_tool = await repair_db.get(Tool, ids["builtin_tool_id"])
    assert builtin_tool is not None and builtin_tool.name == "RDKit 描述符计算"

    # 3) 二次运行完全幂等
    second = await mod.repair_mixed_artifacts(repair_db, apply=True)
    assert second.mixed_artifacts == 0
    assert second.created_artifacts == 0
    assert second.compacted_artifacts == 0
    assert second.renamed_tools == 0


@pytest.mark.asyncio
async def test_split_script_clean_project_produces_no_actions(
    repair_db: AsyncSession,
):
    """无串台、版本连续且无已下架 Aidd 英文名工具时，应不产生任何变更动作。"""
    mod = _load_script_module()
    user = User(
        email="clean@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    org = Organization(name="Clean Org", slug="clean-org")
    repair_db.add_all([user, org])
    await repair_db.flush()
    project = Project(
        organization_id=org.id,
        created_by=user.id,
        name="Clean Project",
        status="active",
    )
    # 故意放置一条 published 状态的 Aidd 英文名工具，验证脚本不会误改非 deprecated 工具
    active_builtin = Tool(
        owner_id=user.id,
        name="Aidd Rdkit Properties",
        slug="builtin-rdkit-properties",
        status=ToolStatus.PUBLISHED.value,
    )
    repair_db.add_all([project, active_builtin])
    await repair_db.flush()

    art = Artifact(
        project_id=project.id,
        created_by=user.id,
        artifact_type="ligand_structure",
        semantic_type="ligand_structure",
        standard_type="ligand_structure",
        standard_version=1,
        name="clean.sdf",
        source_task_id=None,
    )
    repair_db.add(art)
    await repair_db.flush()
    v1 = ArtifactVersion(
        artifact_id=art.id,
        created_by=user.id,
        version=1,
        filename="clean.sdf",
        size_bytes=42,
        sha256="a" * 64,
        storage_key="s/clean.sdf",
        status="available",
        source_task_id=None,
    )
    repair_db.add(v1)
    await repair_db.flush()
    art.latest_version_id = v1.id
    await repair_db.commit()

    report = await mod.repair_mixed_artifacts(repair_db, apply=True)
    assert report.scanned_artifacts == 1
    assert report.mixed_artifacts == 0
    assert report.created_artifacts == 0
    assert report.moved_versions == 0
    assert report.compacted_artifacts == 0
    assert report.renamed_tools == 0
    assert report.splits == []
    assert report.compacts == []
    assert report.tool_renames == []
    refreshed_tool = await repair_db.get(Tool, active_builtin.id)
    assert refreshed_tool is not None and refreshed_tool.name == "Aidd Rdkit Properties"


@pytest.mark.asyncio
async def test_split_script_project_id_filter_only_touches_target_project(
    repair_db: AsyncSession,
):
    """传入 --project-id 时仅拆分目标项目，不影响其他项目的存量数据。"""
    mod = _load_script_module()
    ids_a = await _seed_mixed_project(repair_db)

    org_b = Organization(name="Other Org", slug="other-org")
    user_b = User(
        email="other@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    repair_db.add_all([org_b, user_b])
    await repair_db.flush()
    project_b = Project(
        organization_id=org_b.id,
        created_by=user_b.id,
        name="Other Project",
        status="active",
    )
    repair_db.add(project_b)
    await repair_db.flush()

    art_b = Artifact(
        project_id=project_b.id,
        created_by=user_b.id,
        artifact_type="ligand_structure",
        semantic_type="ligand_structure",
        standard_type="ligand_structure",
        standard_version=1,
        name="manual_mix",
        source_task_id=None,
    )
    repair_db.add(art_b)
    await repair_db.flush()
    bv1 = ArtifactVersion(
        artifact_id=art_b.id,
        created_by=user_b.id,
        version=2,
        filename="b_first.sdf",
        size_bytes=50,
        sha256="b" * 64,
        storage_key="s/b1.sdf",
        status="available",
        source_task_id=None,
    )
    bv2 = ArtifactVersion(
        artifact_id=art_b.id,
        created_by=user_b.id,
        version=5,
        filename="b_second.sdf",
        size_bytes=60,
        sha256="c" * 64,
        storage_key="s/b2.sdf",
        status="available",
        source_task_id=None,
    )
    repair_db.add_all([bv1, bv2])
    await repair_db.flush()
    art_b.latest_version_id = bv2.id
    await repair_db.commit()

    report = await mod.repair_mixed_artifacts(
        repair_db,
        project_id=ids_a["project_id"],
        apply=True,
    )
    assert report.mixed_artifacts == 1
    assert {item.project_id for item in report.splits} == {ids_a["project_id"]}

    # project_b 完全未被改动
    refreshed_bv1 = await repair_db.get(ArtifactVersion, bv1.id)
    refreshed_bv2 = await repair_db.get(ArtifactVersion, bv2.id)
    assert refreshed_bv1 is not None and refreshed_bv2 is not None
    assert refreshed_bv1.artifact_id == art_b.id
    assert refreshed_bv2.artifact_id == art_b.id
    assert [refreshed_bv1.version, refreshed_bv2.version] == [2, 5]
