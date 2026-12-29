from __future__ import annotations

import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.models.artifacts import (  # noqa: E402
    Artifact,
    ArtifactVersion,
    ArtifactVersionFile,
)
from app.models.files import File as FileModel  # noqa: E402
from app.services.artifact_responses import (  # noqa: E402
    artifact_data,
    content_disposition,
    matches_delivery_metadata,
)


def _artifact_with_manifest_metadata(metadata: dict) -> Artifact:
    artifact = Artifact(
        id="artifact-1",
        project_id="project-1",
        created_by="user-1",
        artifact_type="run_report",
        semantic_type="run_report@1",
        standard_type="run_report",
        standard_version=1,
        name="report.json",
    )
    version = ArtifactVersion(
        id="version-1",
        artifact_id=artifact.id,
        created_by="user-1",
        version=1,
        filename="report.json",
        content_type="application/json",
        size_bytes=12,
        sha256="a" * 64,
        storage_key="standard/report.json",
        status="available",
        manifest_json={"metadata": metadata},
    )
    artifact.latest_version = version
    artifact.latest_version_id = version.id
    return artifact


def test_artifact_data_includes_role_file_download_urls() -> None:
    artifact = _artifact_with_manifest_metadata({})
    file_record = FileModel(
        id="file-1",
        filename="ligand.3d.sdf",
        content_type="chemical/x-mdl-sdfile",
        size_bytes=42,
        sha256="b" * 64,
        storage_path="standard/ligand.3d.sdf",
    )
    artifact.latest_version.files = [
        ArtifactVersionFile(
            id="link-1",
            artifact_version_id=artifact.latest_version.id,
            role="structure_3d_sdf",
            file_id=file_record.id,
            file=file_record,
            is_primary=False,
            sort_order=1,
        )
    ]

    data = artifact_data(artifact)

    role_file = data["latest_version"]["files"][0]
    assert role_file["role"] == "structure_3d_sdf"
    assert role_file["download_url"] == (
        "/api/v1/artifacts/artifact-1/versions/version-1"
        "/files/structure_3d_sdf/download"
    )


def test_matches_delivery_metadata_reads_latest_version_manifest() -> None:
    artifact = _artifact_with_manifest_metadata(
        {
            "model_name": "MolP-PC",
            "model_version": "0.1.1",
            "evidence_level": "engineering_smoke_only",
            "endpoint_ref": "local:molp-pc@0.1.1",
            "applicability_domain_status": "unknown",
        }
    )

    assert matches_delivery_metadata(
        artifact,
        model_name="MolP-PC",
        model_version="0.1.1",
        evidence_level="engineering_smoke_only",
        endpoint_ref="local:molp-pc@0.1.1",
        applicability_domain_status="unknown",
    ) is True
    assert matches_delivery_metadata(
        artifact,
        model_name="OtherModel",
        model_version=None,
        evidence_level=None,
        endpoint_ref=None,
        applicability_domain_status=None,
    ) is False


def test_content_disposition_quotes_safe_ascii_and_encodes_utf8() -> None:
    value = content_disposition('ligand "3d".sdf')

    assert 'filename="ligand 3d.sdf"' in value
    assert "filename*=UTF-8''ligand%20%223d%22.sdf" in value


def test_artifact_data_exposes_version_summary_json() -> None:
    artifact = _artifact_with_manifest_metadata({})
    artifact.latest_version.summary_json = {"molecule_count": 3}

    data = artifact_data(artifact)

    assert data["latest_version"]["summary_json"] == {"molecule_count": 3}


def test_artifact_data_handles_missing_latest_version_and_exposes_source_fields() -> None:
    from types import SimpleNamespace

    artifact = Artifact(
        id="artifact-empty",
        project_id="project-1",
        created_by="user-1",
        artifact_type="dataset",
        semantic_type="dataset",
        standard_type=None,
        standard_version=None,
        name="empty.dataset",
        description=None,
        latest_version_id=None,
        source_task_id="task-origin",
    )

    data = artifact_data(artifact)

    assert data["latest_version"] is None
    assert data["latest_version_id"] is None
    assert data["source_task_id"] == "task-origin"
    # 轻量测试对象（无 SQLAlchemy 关系）也要能安全投影。
    simple = SimpleNamespace(
        id="artifact-simple",
        project_id="project-1",
        artifact_type="dataset",
        semantic_type="dataset",
        standard_type=None,
        standard_version=None,
        name="simple.dataset",
        description=None,
        latest_version=None,
        latest_version_id="version-pointer",
        source_task_id=None,
        created_at=None,
        updated_at=None,
    )
    simple_data = artifact_data(simple)
    assert simple_data["latest_version"] is None
    assert simple_data["latest_version_id"] == "version-pointer"
    assert simple_data["source_task_id"] is None


def _file_record(**overrides):
    from types import SimpleNamespace

    values = {
        "id": "file-1",
        "filename": "ligand.3d.sdf",
        "content_type": "chemical/x-mdl-sdfile",
        "size_bytes": 42,
        "sha256": "b" * 64,
        "deleted_at": None,
        "is_corrupted": False,
        "expires_at": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _file_link(role: str, file_record, **overrides):
    from types import SimpleNamespace

    values = {
        "id": f"link-{role}",
        "artifact_version_id": "version-1",
        "role": role,
        "file_id": file_record.id if file_record is not None else "missing-file",
        "is_primary": False,
        "sort_order": 0,
        "file": file_record,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _simple_version(**overrides):
    from types import SimpleNamespace

    values = {
        "id": "version-1",
        "version": 1,
        "filename": "ligand.sdf",
        "content_type": "chemical/x-mdl-sdfile",
        "size_bytes": 42,
        "sha256": "a" * 64,
        "storage_key": "standard/ligand.sdf",
        "status": "available",
        "manifest_json": {},
        "summary_json": {},
        "expires_at": None,
        "created_at": None,
        "source_task_id": None,
        "source_attempt_id": None,
        "files": [],
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_version_data_reports_file_status_and_missing_file_count() -> None:
    from datetime import timedelta

    from app.common.time import utcnow
    from app.services.artifact_responses import version_data

    usable = _file_record(id="file-usable")
    deleted = _file_record(id="file-deleted", deleted_at=utcnow())
    corrupted = _file_record(id="file-corrupted", is_corrupted=True)
    expired = _file_record(id="file-expired", expires_at=utcnow() - timedelta(seconds=1))

    partial = version_data(
        _simple_version(
            files=[
                _file_link("structure_3d_sdf", usable),
                _file_link("structure_file", deleted),
            ]
        ),
        artifact_id="artifact-1",
    )
    assert [item["role"] for item in partial["files"]] == ["structure_3d_sdf"]
    assert partial["missing_file_count"] == 1
    assert partial["file_status"] == "available"

    all_missing = version_data(
        _simple_version(
            files=[
                _file_link("structure_file", deleted),
                _file_link("structure_2d_sdf", corrupted),
                _file_link("structure_3d_sdf", expired),
            ]
        ),
        artifact_id="artifact-1",
    )
    assert all_missing["files"] == []
    assert all_missing["missing_file_count"] == 3
    assert all_missing["file_status"] == "missing"

    single_missing = version_data(
        _simple_version(files=[_file_link("structure_file", deleted)]),
        artifact_id="artifact-1",
    )
    assert single_missing["files"] == []
    assert single_missing["missing_file_count"] == 1
    assert single_missing["file_status"] == "missing"

    # 主文件下载走 storage_key：没有角色关联行但 storage_key 非空，仍是可用版本。
    no_links_with_storage = version_data(
        _simple_version(files=[], storage_key="standard/ligand.sdf"),
        artifact_id="artifact-1",
    )
    assert no_links_with_storage["files"] == []
    assert no_links_with_storage["missing_file_count"] == 0
    assert no_links_with_storage["file_status"] == "available"

    # 既没有角色关联行，也没有 storage_key：才是真正的 missing。
    no_links_without_storage = version_data(
        _simple_version(files=[], storage_key=""),
        artifact_id="artifact-1",
    )
    assert no_links_without_storage["files"] == []
    assert no_links_without_storage["missing_file_count"] == 0
    assert no_links_without_storage["file_status"] == "missing"

    blank_storage = version_data(
        _simple_version(files=[], storage_key="   "),
        artifact_id="artifact-1",
    )
    assert blank_storage["file_status"] == "missing"

    unavailable = version_data(
        _simple_version(status="pending", files=[_file_link("structure_file", usable)]),
        artifact_id="artifact-1",
    )
    assert unavailable["file_status"] == "unavailable"

    expired_version = version_data(
        _simple_version(
            expires_at=utcnow() - timedelta(seconds=1),
            files=[_file_link("structure_file", usable)],
        ),
        artifact_id="artifact-1",
    )
    assert expired_version["file_status"] == "expired"
    assert expired_version["missing_file_count"] == 0


@pytest.mark.asyncio
async def test_version_data_does_not_lazy_load_unloaded_files() -> None:
    from sqlalchemy import inspect

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    import app.models  # noqa: F401
    from app.database.base import Base
    from app.services.artifact_responses import version_data

    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    try:
        async with factory() as session:
            version = ArtifactVersion(
                id="version-unloaded",
                artifact_id="artifact-1",
                created_by="user-1",
                version=1,
                filename="ligand.sdf",
                content_type="chemical/x-mdl-sdfile",
                size_bytes=42,
                sha256="a" * 64,
                storage_key="standard/ligand.sdf",
                status="available",
            )
            session.add(version)
            await session.commit()

        async with factory() as session:
            loaded = await session.get(ArtifactVersion, "version-unloaded")
            assert "files" in inspect(loaded).unloaded
            data = version_data(loaded, artifact_id="artifact-1")
            assert data["files"] == []
            assert data["missing_file_count"] == 0
    finally:
        await engine.dispose()
