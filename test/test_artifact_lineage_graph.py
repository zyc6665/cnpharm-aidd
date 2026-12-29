from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.artifact_lineage_graph import (  # noqa: E402
    artifact_lineage_graph_data,
)


def test_artifact_lineage_graph_includes_task_and_workflow_node() -> None:
    source_version = SimpleNamespace(
        id="version-source",
        version=1,
        filename="protein.pdb",
        content_type="chemical/x-pdb",
        size_bytes=12,
        sha256="a" * 64,
        status="available",
        validation_status="passed",
        created_at=None,
    )
    output_version = SimpleNamespace(
        id="version-output",
        version=1,
        filename="pocket.pdb",
        content_type="chemical/x-pdb",
        size_bytes=16,
        sha256="b" * 64,
        status="available",
        validation_status="passed",
        created_at=None,
    )
    source = SimpleNamespace(
        id="artifact-source",
        project_id="project-1",
        name="protein.pdb",
        artifact_type="protein_structure",
        semantic_type="protein_structure@1",
        standard_type="protein_structure",
        standard_version=1,
        source_task_id=None,
        latest_version_id=source_version.id,
        created_at=None,
        updated_at=None,
        versions=[source_version],
    )
    output = SimpleNamespace(
        id="artifact-output",
        project_id="project-1",
        name="pocket.pdb",
        artifact_type="binding_pocket",
        semantic_type="binding_pocket@1",
        standard_type="binding_pocket",
        standard_version=1,
        source_task_id="task-1",
        latest_version_id=output_version.id,
        created_at=None,
        updated_at=None,
        versions=[output_version],
    )
    task = SimpleNamespace(
        id="task-1",
        name="Workflow Pocket Node",
        status="success",
        tool_id="tool-1",
        tool=SimpleNamespace(name="LVpocket", slug="lvpocket"),
        created_at=None,
        updated_at=None,
        inputs=SimpleNamespace(
            params={
                "workflow_run_id": "run-1",
                "workflow_definition_id": "workflow-1",
                "workflow_node_id": "pocket_prediction",
                "workflow_node_type": "tool",
            }
        ),
    )
    lineage = SimpleNamespace(
        id="lineage-1",
        project_id="project-1",
        input_version_id=source_version.id,
        output_version_id=output_version.id,
        relation_type="derived_from",
        created_at=None,
    )

    graph = artifact_lineage_graph_data(
        project_id="project-1",
        artifacts=[source, output],
        lineages=[lineage],
        tasks_by_id={"task-1": task},
    )

    nodes_by_id = {node["id"]: node for node in graph["nodes"]}
    edge_keys = {
        (edge["source"], edge["target"], edge["kind"])
        for edge in graph["edges"]
    }

    assert (
        nodes_by_id["artifact:artifact-output"]["standard_type"]
        == "binding_pocket"
    )
    assert nodes_by_id["version:version-output"]["filename"] == "pocket.pdb"
    assert nodes_by_id["task:task-1"]["tool_slug"] == "lvpocket"
    assert (
        nodes_by_id["workflow-node:run-1:pocket_prediction"]["task_id"]
        == "task-1"
    )
    assert (
        "version:version-source",
        "version:version-output",
        "derived_from",
    ) in edge_keys
    assert (
        "task:task-1",
        "version:version-output",
        "produced_by",
    ) in edge_keys
    assert (
        "workflow-node:run-1:pocket_prediction",
        "task:task-1",
        "runs_task",
    ) in edge_keys
    assert graph["summary"] == {
        "artifacts": 2,
        "versions": 2,
        "tasks": 1,
        "workflow_nodes": 1,
        "lineage_edges": 1,
        "derived_from_edges": 1,
        "produced_by_edges": 1,
        "has_version_edges": 2,
        "runs_task_edges": 1,
        "total_edges": 5,
        "dangling_edges": 0,
    }
    version_node = nodes_by_id["version:version-output"]
    assert version_node["is_latest"] is True
    assert version_node["source_scope"] == "artifact_fallback"
    assert version_node["expires_at"] is None
    produced_by_edges = [
        edge
        for edge in graph["edges"]
        if edge["kind"] == "produced_by"
        and edge["target"] == "version:version-output"
    ]
    assert produced_by_edges == [
        {
            "id": "task:task-1->version:version-output:produced_by",
            "kind": "produced_by",
            "source": "task:task-1",
            "target": "version:version-output",
            "source_scope": "artifact_fallback",
        }
    ]


def test_artifact_lineage_graph_tracks_version_scopes_and_dangling_edges() -> None:
    v1 = SimpleNamespace(
        id="v1",
        version=1,
        filename="a1.pdb",
        content_type="chemical/x-pdb",
        size_bytes=1,
        sha256="a" * 64,
        status="available",
        validation_status="passed",
        source_task_id="task-first",
        source_attempt_id="attempt-1",
        expires_at=None,
        created_at=None,
    )
    v2 = SimpleNamespace(
        id="v2",
        version=2,
        filename="a2.pdb",
        content_type="chemical/x-pdb",
        size_bytes=2,
        sha256="b" * 64,
        status="available",
        validation_status="passed",
        source_task_id="task-second",
        source_attempt_id="attempt-2",
        expires_at="2026-12-31T00:00:00",
        created_at=None,
    )
    legacy_version = SimpleNamespace(
        id="v-legacy",
        version=1,
        filename="legacy.pdb",
        content_type="chemical/x-pdb",
        size_bytes=3,
        sha256="c" * 64,
        status="available",
        validation_status="passed",
        source_task_id=None,
        source_attempt_id=None,
        expires_at=None,
        created_at=None,
    )
    uploaded_version = SimpleNamespace(
        id="v-upload",
        version=1,
        filename="upload.pdb",
        content_type="chemical/x-pdb",
        size_bytes=4,
        sha256="d" * 64,
        status="available",
        validation_status="passed",
        source_task_id=None,
        source_attempt_id=None,
        expires_at=None,
        created_at=None,
    )
    missing_task_version = SimpleNamespace(
        id="v-missing-task",
        version=1,
        filename="orphan.pdb",
        content_type="chemical/x-pdb",
        size_bytes=5,
        sha256="e" * 64,
        status="available",
        validation_status="passed",
        source_task_id="task-missing",
        source_attempt_id=None,
        expires_at=None,
        created_at=None,
    )

    def _artifact(artifact_id, source_task_id, latest_version_id, versions):
        return SimpleNamespace(
            id=artifact_id,
            project_id="project-1",
            name=artifact_id,
            artifact_type="protein_structure",
            semantic_type="protein_structure@1",
            standard_type="protein_structure",
            standard_version=1,
            source_task_id=source_task_id,
            latest_version_id=latest_version_id,
            created_at=None,
            updated_at=None,
            versions=versions,
        )

    tasks_by_id = {
        "task-first": SimpleNamespace(
            id="task-first",
            name="first",
            status="success",
            tool_id=None,
            tool=None,
            created_at=None,
            updated_at=None,
            inputs=None,
        ),
        "task-second": SimpleNamespace(
            id="task-second",
            name="second",
            status="success",
            tool_id=None,
            tool=None,
            created_at=None,
            updated_at=None,
            inputs=None,
        ),
    }

    artifacts = [
        _artifact("art-a", "task-first", v2.id, [v1, v2]),
        # 历史版本无版本级来源 → 回退到实体级首建任务。
        _artifact("art-b", "task-first", legacy_version.id, [legacy_version]),
        # 上传产物，两级来源都为空 → unknown，不产生 produced_by。
        _artifact("art-c", None, uploaded_version.id, [uploaded_version]),
        # 来源任务行缺失 → produced_by 边悬空。
        _artifact("art-d", None, missing_task_version.id, [missing_task_version]),
    ]
    lineages = [
        SimpleNamespace(
            id="lin-1",
            project_id="project-1",
            input_version_id=v1.id,
            output_version_id=v2.id,
            relation_type="derived_from",
            created_at=None,
        ),
        SimpleNamespace(
            id="lin-2",
            project_id="project-1",
            input_version_id=v1.id,
            output_version_id="v-deleted",
            relation_type="derived_from",
            created_at=None,
        ),
    ]

    graph = artifact_lineage_graph_data(
        project_id="project-1",
        artifacts=artifacts,
        lineages=lineages,
        tasks_by_id=tasks_by_id,
    )

    nodes_by_id = {node["id"]: node for node in graph["nodes"]}
    edges_by_key = {
        (edge["source"], edge["target"], edge["kind"]): edge
        for edge in graph["edges"]
    }

    assert nodes_by_id["version:v1"]["is_latest"] is False
    assert nodes_by_id["version:v1"]["source_scope"] == "version"
    assert nodes_by_id["version:v2"]["is_latest"] is True
    assert nodes_by_id["version:v2"]["source_scope"] == "version"
    assert nodes_by_id["version:v2"]["expires_at"] == "2026-12-31T00:00:00"
    assert nodes_by_id["version:v-legacy"]["source_scope"] == "artifact_fallback"
    assert nodes_by_id["version:v-upload"]["source_scope"] == "unknown"

    assert edges_by_key[
        ("task:task-second", "version:v2", "produced_by")
    ]["source_scope"] == "version"
    assert edges_by_key[
        ("task:task-first", "version:v-legacy", "produced_by")
    ]["source_scope"] == "artifact_fallback"
    assert ("version:v-upload", "version:v-upload", "produced_by") not in edges_by_key
    assert not any(
        edge["target"] == "version:v-upload" and edge["kind"] == "produced_by"
        for edge in graph["edges"]
    )
    # 来源任务行缺失：边仍按版本级来源生成，但节点不存在 → 计入 dangling_edges。
    assert (
        "task:task-missing",
        "version:v-missing-task",
        "produced_by",
    ) in edges_by_key

    summary = graph["summary"]
    assert summary["lineage_edges"] == 2
    assert summary["derived_from_edges"] == 1
    assert summary["produced_by_edges"] == 4
    assert summary["has_version_edges"] == 5
    assert summary["runs_task_edges"] == 0
    assert summary["total_edges"] == len(graph["edges"]) == 10
    # 1 条端点缺失的 produced_by 边 + 1 条被丢弃的 lineage 行。
    assert summary["dangling_edges"] == 2
