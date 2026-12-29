"""Standard Artifact persistence service tests."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload
from sqlalchemy.pool import StaticPool


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.base import Base
from app.execution.result_parser import ParsedStandardResult, parse_standard_result
from app.execution.standard_contracts import DeclaredArtifactOutput
from app.models import (  # noqa: F401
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
from app.models.artifacts import ArtifactVersion as ArtifactVersionModel
from app.models.artifacts import ArtifactVersionFile as ArtifactVersionFileModel
from app.models.files import File as FileModel, FileSourceType
from app.models.tasks import TaskStatus
from app.models.tools import ToolStatus
from app.models.users import UserRole, UserStatus
from app.services.standard_artifacts import (
    StandardArtifactPersistenceError,
    create_artifact_versions_from_parsed_result,
    standard_artifact_result_summary,
)


def _write_file(path: Path, content: bytes) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return hashlib.sha256(content).hexdigest()


@pytest.fixture
def output_dir(tmp_path: Path) -> Path:
    return tmp_path / "output"


@pytest.fixture
def binding_result_path(output_dir: Path) -> Path:
    residue_sha = _write_file(output_dir / "artifacts/pocket/residue.pdb", b"residue")
    atom_sha = _write_file(output_dir / "artifacts/pocket/atom.pdb", b"atom")
    metadata_sha = _write_file(output_dir / "artifacts/pocket/metadata.json", b"{}")
    report_sha = _write_file(output_dir / "reports/report.json", b'{"ok": true}')
    path = output_dir / "result.json"
    path.write_text(
        json.dumps(
            {
                "result_version": "aidd.platform/result",
                "artifacts": {
                    "pocket": {
                        "name": "Top pocket",
                        "type": "binding_pocket@1",
                        "files": {
                            "residue_pocket_pdb": {
                                "path": "artifacts/pocket/residue.pdb",
                                "sha256": residue_sha,
                            },
                            "atom_pocket_pdb": {
                                "path": "artifacts/pocket/atom.pdb",
                                "sha256": atom_sha,
                            },
                            "pocket_metadata_json": {
                                "path": "artifacts/pocket/metadata.json",
                                "sha256": metadata_sha,
                            },
                        },
                    },
                    "report": {
                        "name": "Run report",
                        "type": "run_report@1",
                        "files": {
                            "report_json": {
                                "path": "reports/report.json",
                                "sha256": report_sha,
                            }
                        },
                    },
                },
                "relations": [
                    {"from": "report", "to": "pocket", "type": "describes"}
                ],
            }
        ),
        encoding="utf-8",
    )
    return path


@pytest.fixture
def ligand_result_path(output_dir: Path) -> Path:
    first_sha = _write_file(output_dir / "ligands/001.sdf", b"ligand 1")
    second_sha = _write_file(output_dir / "ligands/002.sdf", b"ligand 2")
    path = output_dir / "result.json"
    path.write_text(
        json.dumps(
            {
                "result_version": "aidd.platform/result",
                "artifacts": {
                    "generated_ligands": [
                        {
                            "name": "ligand_001",
                            "type": "ligand_structure@1",
                            "files": {
                                "structure_file": {
                                    "path": "ligands/001.sdf",
                                    "sha256": first_sha,
                                }
                            },
                        },
                        {
                            "name": "ligand_002",
                            "type": "ligand_structure@1",
                            "files": {
                                "structure_file": {
                                    "path": "ligands/002.sdf",
                                    "sha256": second_sha,
                                }
                            },
                        },
                    ]
                },
            }
        ),
        encoding="utf-8",
    )
    return path


@pytest_asyncio.fixture
async def standard_db() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with factory() as session:
        yield session
    await engine.dispose()


async def _seed_task(db: AsyncSession) -> Task:
    user = User(
        email="standard-artifacts@example.com",
        password_hash="hashed",
        role=UserRole.USER.value,
        status=UserStatus.ACTIVE.value,
    )
    organization = Organization(name="Standard Lab", slug="standard-lab")
    db.add_all([user, organization])
    await db.flush()
    project = Project(
        organization_id=organization.id,
        created_by=user.id,
        name="Standard artifacts",
        status="active",
    )
    db.add(project)
    await db.flush()
    tool = Tool(
        owner_id=user.id,
        name="Standard Tool",
        slug="standard-tool",
        status=ToolStatus.PUBLISHED.value,
    )
    db.add(tool)
    await db.flush()
    version = ToolVersion(tool_id=tool.id, version="1.0.0", config={"type": "builtin"})
    db.add(version)
    await db.flush()
    tool.current_version_id = version.id
    task = Task(
        user_id=user.id,
        tool_id=tool.id,
        tool_version_id=version.id,
        status=TaskStatus.SUCCESS.value,
        extra_data={"project_id": project.id},
    )
    db.add(task)
    await db.commit()
    return task


@pytest.mark.asyncio
async def test_service_persists_binding_pocket_with_file_roles(
    standard_db: AsyncSession,
    binding_result_path: Path,
    output_dir: Path,
):
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=binding_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="pocket", type="binding_pocket@1"),
            DeclaredArtifactOutput(name="report", type="run_report@1"),
        ],
    )

    result = await create_artifact_versions_from_parsed_result(
        standard_db,
        task=task,
        parsed_result=parsed,
    )

    pocket_version_id = result.artifact_version_ids_by_ref["pocket"]
    loaded = (
        await standard_db.execute(
            select(ArtifactVersionModel)
            .options(selectinload(ArtifactVersionModel.files))
            .where(ArtifactVersionModel.id == pocket_version_id)
        )
    ).scalar_one()
    lineage_count = await standard_db.scalar(select(func.count(ArtifactLineage.id)))

    assert result.artifact_ids_by_ref["pocket"] == loaded.artifact_id
    assert standard_artifact_result_summary(result)["artifact_ids_by_ref"]["pocket"] == loaded.artifact_id
    assert loaded.validation_status == "passed"
    assert loaded.manifest_json["type"] == "binding_pocket@1"
    assert {file.role for file in loaded.files} == {
        "residue_pocket_pdb",
        "atom_pocket_pdb",
        "pocket_metadata_json",
    }
    assert lineage_count == 1


@pytest.mark.asyncio
async def test_service_persists_cardinality_many_outputs(
    standard_db: AsyncSession,
    ligand_result_path: Path,
    output_dir: Path,
):
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=ligand_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(
                name="generated_ligands",
                type="ligand_structure@1",
                cardinality="many",
            )
        ],
    )

    result = await create_artifact_versions_from_parsed_result(
        standard_db,
        task=task,
        parsed_result=parsed,
    )

    assert set(result.artifact_version_ids_by_ref) == {
        "generated_ligands[0]",
        "generated_ligands[1]",
    }
    role_count = await standard_db.scalar(select(func.count(ArtifactVersionFileModel.id)))
    assert role_count == 2


@pytest.mark.asyncio
async def test_service_can_use_precollected_file_records(
    standard_db: AsyncSession,
    ligand_result_path: Path,
    output_dir: Path,
):
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=ligand_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(
                name="generated_ligands",
                type="ligand_structure@1",
                cardinality="many",
            )
        ],
    )
    existing_file = FileModel(
        project_id=task.extra_data["project_id"],
        owner_id=task.user_id,
        filename="001.sdf",
        content_type="chemical/x-mdl-sdfile",
        size_bytes=8,
        sha256=parsed.artifacts[0].files["structure_file"].sha256,
        storage_path="/durable/storage/001.sdf",
        source_type=FileSourceType.TOOL_OUTPUT.value,
    )
    standard_db.add(existing_file)
    await standard_db.flush()

    def resolve_file(artifact, role, parsed_file):
        if artifact.index == 0:
            return existing_file
        return FileModel(
            project_id=task.extra_data["project_id"],
            owner_id=task.user_id,
            filename=Path(parsed_file.path).name,
            content_type="chemical/x-mdl-sdfile",
            size_bytes=8,
            sha256=parsed_file.sha256,
            storage_path=f"/durable/storage/{Path(parsed_file.path).name}",
            source_type=FileSourceType.TOOL_OUTPUT.value,
        )

    result = await create_artifact_versions_from_parsed_result(
        standard_db,
        task=task,
        parsed_result=parsed,
        file_record_resolver=resolve_file,
    )

    loaded_file = await standard_db.get(FileModel, existing_file.id)
    first_version = await standard_db.get(
        ArtifactVersionModel,
        result.artifact_version_ids_by_ref["generated_ligands[0]"],
    )

    assert loaded_file.file_meta["standard_artifact_role"] == "structure_file"
    assert first_version.storage_key == "/durable/storage/001.sdf"


@pytest.mark.asyncio
async def test_service_rejects_invalid_relation_type(standard_db: AsyncSession):
    task = await _seed_task(standard_db)
    parsed = ParsedStandardResult(
        artifacts=[],
        relations=[{"from": "a", "to": "b", "type": "include"}],
        summary={},
        metrics={},
    )

    with pytest.raises(StandardArtifactPersistenceError, match="Unknown relation type"):
        await create_artifact_versions_from_parsed_result(
            standard_db,
            task=task,
            parsed_result=parsed,
        )


@pytest.mark.asyncio
async def test_service_writes_validated_relation_type(
    standard_db: AsyncSession,
    binding_result_path: Path,
    output_dir: Path,
):
    """回归 B3：写库的 relation_type 必须是校验后的受控词表值，而非 declared_relation。"""
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=binding_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="pocket", type="binding_pocket@1"),
            DeclaredArtifactOutput(name="report", type="run_report@1"),
        ],
    )

    await create_artifact_versions_from_parsed_result(
        standard_db,
        task=task,
        parsed_result=parsed,
    )

    lineage = (
        await standard_db.execute(select(ArtifactLineage))
    ).scalars().all()
    assert len(lineage) == 1
    assert lineage[0].relation_type == "describes"


@pytest.mark.asyncio
async def test_service_replay_reuses_artifact_identity(
    standard_db: AsyncSession,
    binding_result_path: Path,
    output_dir: Path,
):
    """回归 B4：同一任务重放必须复用同一个 Artifact 根，而不是每次新建。"""
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=binding_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="pocket", type="binding_pocket@1"),
            DeclaredArtifactOutput(name="report", type="run_report@1"),
        ],
    )

    first = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )
    second = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )

    assert first.artifact_ids_by_ref == second.artifact_ids_by_ref
    assert await standard_db.scalar(select(func.count(Artifact.id))) == 2
    assert await standard_db.scalar(select(func.count(ArtifactVersion.id))) == 2


@pytest.mark.asyncio
async def test_service_reuses_artifact_identity_across_task_retry(
    standard_db: AsyncSession,
    binding_result_path: Path,
    output_dir: Path,
):
    """同一项目的另一次运行（重试）复用资产根，但留下独立版本。"""
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=binding_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="pocket", type="binding_pocket@1"),
            DeclaredArtifactOutput(name="report", type="run_report@1"),
        ],
    )
    first = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )

    retry_task = Task(
        user_id=task.user_id,
        tool_id=task.tool_id,
        tool_version_id=task.tool_version_id,
        status=TaskStatus.SUCCESS.value,
        extra_data={"project_id": task.extra_data["project_id"]},
    )
    standard_db.add(retry_task)
    await standard_db.commit()
    second = await create_artifact_versions_from_parsed_result(
        standard_db, task=retry_task, parsed_result=parsed
    )

    assert first.artifact_ids_by_ref == second.artifact_ids_by_ref
    assert await standard_db.scalar(select(func.count(Artifact.id))) == 2
    assert await standard_db.scalar(select(func.count(ArtifactVersion.id))) == 4


@pytest.mark.asyncio
async def test_service_keeps_distinct_named_artifacts_apart(
    standard_db: AsyncSession,
    ligand_result_path: Path,
    output_dir: Path,
):
    """同名类型但不同 name 的多个资产不能被身份去重合并成一个。"""
    task = await _seed_task(standard_db)
    parsed = parse_standard_result(
        result_path=ligand_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(
                name="generated_ligands",
                type="ligand_structure@1",
                cardinality="many",
            )
        ],
    )

    result = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )

    artifact_ids = set(result.artifact_ids_by_ref.values())
    assert len(artifact_ids) == 2
    assert await standard_db.scalar(select(func.count(Artifact.id))) == 2


@pytest.mark.asyncio
async def test_service_isolates_same_named_artifacts_across_different_tools(
    standard_db: AsyncSession,
    binding_result_path: Path,
    output_dir: Path,
):
    """不同工具产出同名标准产物（如 report / pocket）必须各自独立从 v1 起步，不串台。"""
    first_task = await _seed_task(standard_db)
    other_tool = Tool(
        owner_id=first_task.user_id,
        name="Other Tool",
        slug="other-tool",
        status=ToolStatus.PUBLISHED.value,
    )
    standard_db.add(other_tool)
    await standard_db.flush()
    other_version = ToolVersion(
        tool_id=other_tool.id,
        version="1.0.0",
        config={"type": "builtin"},
    )
    standard_db.add(other_version)
    await standard_db.flush()
    other_tool.current_version_id = other_version.id
    second_task = Task(
        user_id=first_task.user_id,
        tool_id=other_tool.id,
        tool_version_id=other_version.id,
        status=TaskStatus.SUCCESS.value,
        extra_data={"project_id": first_task.extra_data["project_id"]},
    )
    standard_db.add(second_task)
    await standard_db.commit()

    parsed = parse_standard_result(
        result_path=binding_result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="pocket", type="binding_pocket@1"),
            DeclaredArtifactOutput(name="report", type="run_report@1"),
        ],
    )
    first = await create_artifact_versions_from_parsed_result(
        standard_db, task=first_task, parsed_result=parsed
    )
    second = await create_artifact_versions_from_parsed_result(
        standard_db, task=second_task, parsed_result=parsed
    )

    assert set(first.artifact_ids_by_ref.values()).isdisjoint(
        set(second.artifact_ids_by_ref.values())
    )
    assert await standard_db.scalar(select(func.count(Artifact.id))) == 4
    versions = (
        await standard_db.execute(select(ArtifactVersionModel))
    ).scalars().all()
    assert len(versions) == 4
    assert all(v.version == 1 for v in versions)


@pytest.mark.asyncio
async def test_service_enriches_summary_for_sdf_and_flags_empty_primary_file(
    standard_db: AsyncSession,
    output_dir: Path,
):
    """非空 SDF 自动统计 molecule_count，0 字节主文件标记 empty_file 与 warning 状态。"""
    task = await _seed_task(standard_db)
    sdf_sha = _write_file(
        output_dir / "ligands/two.sdf",
        b"mol1\n$$$$\nmol2\n$$$$\n",
    )
    empty_sha = _write_file(output_dir / "ligands/empty.sdf", b"")
    result_path = output_dir / "result_empty.json"
    result_path.write_text(
        json.dumps(
            {
                "result_version": "aidd.platform/result",
                "artifacts": {
                    "generated": {
                        "name": "generated",
                        "type": "ligand_structure@1",
                        "files": {
                            "structure_file": {
                                "path": "ligands/two.sdf",
                                "sha256": sdf_sha,
                            }
                        },
                    },
                    "docked_poses": {
                        "name": "docked_poses",
                        "type": "ligand_structure@1",
                        "files": {
                            "structure_file": {
                                "path": "ligands/empty.sdf",
                                "sha256": empty_sha,
                            }
                        },
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    parsed = parse_standard_result(
        result_path=result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="generated", type="ligand_structure@1"),
            DeclaredArtifactOutput(name="docked_poses", type="ligand_structure@1"),
        ],
    )
    persisted = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )
    gen_art = await standard_db.get(Artifact, persisted.artifact_ids_by_ref["generated"])
    empty_art = await standard_db.get(Artifact, persisted.artifact_ids_by_ref["docked_poses"])
    assert gen_art is not None and empty_art is not None
    gen_ver = await standard_db.get(ArtifactVersionModel, gen_art.latest_version_id)
    empty_ver = await standard_db.get(ArtifactVersionModel, empty_art.latest_version_id)
    assert gen_ver is not None and gen_ver.summary_json["molecule_count"] == 2
    assert gen_ver.validation_status == "passed"
    assert empty_ver is not None and empty_ver.summary_json["empty_file"] is True
    assert empty_ver.validation_status == "warning"


@pytest.mark.asyncio
async def test_service_counts_sdf_molecules_without_trailing_delimiter(
    standard_db: AsyncSession,
    output_dir: Path,
):
    """末尾缺少 $$$$ 分隔符的 SDF 仍应准确统计全部非空分子块。"""
    task = await _seed_task(standard_db)
    no_tail_sha = _write_file(
        output_dir / "ligands/no_tail.sdf",
        b"mol1\n$$$$\nmol2\n",
    )
    single_sha = _write_file(
        output_dir / "ligands/single.sdf",
        b"single_mol\n",
    )
    result_path = output_dir / "result_sdf_no_tail.json"
    result_path.write_text(
        json.dumps(
            {
                "result_version": "aidd.platform/result",
                "artifacts": {
                    "no_tail": {
                        "name": "no_tail",
                        "type": "ligand_structure@1",
                        "files": {
                            "structure_file": {
                                "path": "ligands/no_tail.sdf",
                                "sha256": no_tail_sha,
                            }
                        },
                    },
                    "single": {
                        "name": "single",
                        "type": "ligand_structure@1",
                        "files": {
                            "structure_file": {
                                "path": "ligands/single.sdf",
                                "sha256": single_sha,
                            }
                        },
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    parsed = parse_standard_result(
        result_path=result_path,
        output_dir=output_dir,
        declared_outputs=[
            DeclaredArtifactOutput(name="no_tail", type="ligand_structure@1"),
            DeclaredArtifactOutput(name="single", type="ligand_structure@1"),
        ],
    )
    persisted = await create_artifact_versions_from_parsed_result(
        standard_db, task=task, parsed_result=parsed
    )
    no_tail_art = await standard_db.get(Artifact, persisted.artifact_ids_by_ref["no_tail"])
    single_art = await standard_db.get(Artifact, persisted.artifact_ids_by_ref["single"])
    assert no_tail_art is not None and single_art is not None
    no_tail_ver = await standard_db.get(ArtifactVersionModel, no_tail_art.latest_version_id)
    single_ver = await standard_db.get(ArtifactVersionModel, single_art.latest_version_id)
    assert no_tail_ver is not None and no_tail_ver.summary_json["molecule_count"] == 2
    assert single_ver is not None and single_ver.summary_json["molecule_count"] == 1
