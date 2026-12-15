"""Toolchain runner 的输入分派和 result.v2 产物契约。"""

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

IMAGE = Path(__file__).resolve().parents[1] / "deploy" / "model-images" / "k8s" / "toolchain"


@pytest.fixture
def runner(monkeypatch):
    monkeypatch.syspath_prepend(str(IMAGE / "vendor"))
    spec = importlib.util.spec_from_file_location("toolchain_runner", IMAGE / "runner" / "main.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.asyncio
async def test_toolchain_returns_standard_result_v2(runner, tmp_path, monkeypatch):
    import toolchain_handlers as handlers

    class Storage:
        def fget_object(self, bucket, key, target):
            assert (bucket, key) == ("files", "input/protein.pdb")
            Path(target).write_bytes(b"input")

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    monkeypatch.setenv("AIDD_INPUTS_JSON", json.dumps([{
        "name": "protein", "artifact_type": "protein_structure@1",
        "uri": "input/protein.pdb", "artifact_version_id": "version-1",
    }]))
    files, _ = runner._download_inputs(tmp_path)
    standard = {
        "result_version": "aidd.platform/result",
        "artifacts": {
            "prepared_protein": {
                "type": "protein_structure@1",
                "name": "Prepared Protein",
                "files": {
                    "structure_file": {"path": "prepared.pdb", "sha256": "0" * 64},
                    "prepared_pdb": {"path": "prepared.pdb", "sha256": "0" * 64},
                    "receptor_pdbqt": {"path": "receptor.pdbqt", "sha256": "1" * 64},
                },
            }
        },
    }

    def handler(inputs, params):
        assert inputs["protein"] is inputs["protein_structure@1"]
        assert inputs["protein"].file_id == "version-1"
        assert inputs["protein"].path.read_bytes() == b"input"
        assert params == {"option": True}
        return handlers.ToolchainResult(standard_result=standard)

    monkeypatch.setattr(handlers, "_run_protein_preparation_tool", handler)
    result = await runner.run_toolchain_tool("protein-preparation", files, {"option": True})
    assert runner._build_v2_result(result, "protein-preparation", "task-1") == {
        **standard, "result_version": "aidd.platform/result.v2"
    }


@pytest.mark.asyncio
async def test_toolchain_forwards_parameters_without_files(runner, monkeypatch):
    import toolchain_handlers as handlers

    def handler(files, params):
        assert files == {}
        assert params == {"example": "value"}
        return handlers.ToolchainResult(artifacts=(
            handlers.ToolchainArtifact(
                semantic_type="run_report@1", filename="report.json",
                content=b"{}", content_type="application/json",
            ),
        ))

    monkeypatch.setattr(handlers, "_run_rdkit_properties_tool", handler)
    result = await runner.run_toolchain_tool("rdkit-properties", {}, {"example": "value"})
    payload = runner._build_v2_result(result, "rdkit-properties", "task-1")
    assert payload["result_version"] == "aidd.platform/result.v2"
    assert payload["artifacts"]["report"]["files"]["report_json"] == {
        "path": "report.json", "sha256": hashlib.sha256(b"{}").hexdigest(),
        "content_type": "application/json",
    }


def test_resolve_run_context_reads_k8s_request_json(runner, monkeypatch):
    """平台 k8s_job 只注入 AIDD_REQUEST_JSON；slug/任务 id/参数必须从中解析。"""
    monkeypatch.delenv("AIDD_TOOL_SLUG", raising=False)
    monkeypatch.delenv("AIDD_PARAMETERS_JSON", raising=False)
    monkeypatch.delenv("AIDD_INPUT_MANIFEST", raising=False)
    monkeypatch.setenv(
        "AIDD_REQUEST_JSON",
        json.dumps(
            {
                "request_version": "aidd.request/1",
                "task": {"id": "task-42", "tool_slug": "vina-docking", "tool_version": "1.0.0"},
                "inputs": {},
                "parameters": {"exhaustiveness": 8},
            }
        ),
    )

    assert runner.resolve_run_context() == (
        "vina-docking",
        "task-42",
        {"exhaustiveness": 8},
    )


def test_resolve_run_context_falls_back_to_legacy_env(runner, monkeypatch):
    monkeypatch.delenv("AIDD_REQUEST_JSON", raising=False)
    monkeypatch.delenv("SCIMINER_REQUEST_JSON", raising=False)
    monkeypatch.delenv("AIDD_INPUT_MANIFEST", raising=False)
    monkeypatch.setenv("AIDD_TOOL_SLUG", "sdf-to-pdb")
    monkeypatch.setenv("AIDD_TASK_ID", "task-legacy")
    monkeypatch.setenv("AIDD_PARAMETERS_JSON", json.dumps({"keep": 1}))

    assert runner.resolve_run_context() == ("sdf-to-pdb", "task-legacy", {"keep": 1})


def test_resolve_run_context_requires_tool_slug(runner, monkeypatch):
    monkeypatch.delenv("AIDD_REQUEST_JSON", raising=False)
    monkeypatch.delenv("SCIMINER_REQUEST_JSON", raising=False)
    monkeypatch.delenv("AIDD_TOOL_SLUG", raising=False)

    with pytest.raises(RuntimeError, match="缺少工具标识"):
        runner.resolve_run_context()


def test_download_inputs_metadata_does_not_override_primary_file(runner, tmp_path, monkeypatch):
    """同槽位的 metadata_json 附件不论先后都不能顶掉主文件 CSV。"""
    payloads = {
        "input/molecules.csv": b"smiles\nCCO\n",
        "input/molecules_metadata.json": b'{"molecule_id_field": "ligand_id"}',
    }

    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(payloads[key])

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    primary = {
        "name": "molecules",
        "artifact_type": "molecule_table@1",
        "role": "table_file",
        "uri": "input/molecules.csv",
        "artifact_version_id": "version-1",
    }
    metadata = {
        "name": "molecules",
        "artifact_type": "molecule_table@1",
        "role": "metadata_json",
        "uri": "input/molecules_metadata.json",
        "artifact_version_id": "version-1",
    }

    for order in ([primary, metadata], [metadata, primary]):
        monkeypatch.setenv("AIDD_INPUTS_JSON", json.dumps(order))
        files, _ = runner._download_inputs(tmp_path, "ligand-preparation")
        for alias in ("molecules", "molecule_table@1"):
            assert files[alias].filename == "molecules.csv", (order, alias)
            assert files[alias].path.read_bytes() == b"smiles\nCCO\n"


def test_download_inputs_prefers_required_role_per_slot(runner, tmp_path, monkeypatch):
    """同一蛋白槽同时有 prepared_pdb 与 receptor_pdbqt 时，Vina 必须选中必需角色。"""
    payloads = {
        "input/protein_prepared.pdb": b"REMARK prepared\n",
        "input/protein_receptor.pdbqt": b"REMARK receptor\n",
        "input/ligand.sdf": b"CCO\n$$$$\n",
    }

    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(payloads[key])

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    prepared = {
        "name": "protein",
        "artifact_type": "protein_structure@1",
        "role": "prepared_pdb",
        "uri": "input/protein_prepared.pdb",
        "artifact_version_id": "version-protein",
    }
    receptor = {
        "name": "protein",
        "artifact_type": "protein_structure@1",
        "role": "receptor_pdbqt",
        "uri": "input/protein_receptor.pdbqt",
        "artifact_version_id": "version-protein",
    }
    ligand = {
        "name": "ligand",
        "artifact_type": "ligand_structure@1",
        "role": "structure_3d_sdf",
        "uri": "input/ligand.sdf",
        "artifact_version_id": "version-ligand",
    }

    for order in ([prepared, receptor, ligand], [receptor, prepared, ligand]):
        monkeypatch.setenv("AIDD_INPUTS_JSON", json.dumps(order))
        files, _ = runner._download_inputs(tmp_path, "vina-docking")
        for alias in ("protein", "protein_structure@1"):
            assert files[alias].filename == "protein_receptor.pdbqt", (order, alias)
        assert files["ligand"].filename == "ligand.sdf"


def test_download_inputs_rejects_missing_required_role(runner, tmp_path, monkeypatch):
    payloads = {"input/protein_prepared.pdb": b"REMARK prepared\n"}

    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(payloads[key])

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    monkeypatch.setenv(
        "AIDD_INPUTS_JSON",
        json.dumps(
            [
                {
                    "name": "protein",
                    "artifact_type": "protein_structure@1",
                    "role": "prepared_pdb",
                    "uri": "input/protein_prepared.pdb",
                    "artifact_version_id": "version-protein",
                }
            ]
        ),
    )

    with pytest.raises(RuntimeError, match="缺少必需角色"):
        runner._download_inputs(tmp_path, "vina-docking")


def test_download_inputs_ignores_extra_alias_for_known_tool(runner, tmp_path, monkeypatch):
    """已知工具下，额外 input_bindings 别名（如 protein_pdb 指向报告）不得绕开槽位。"""
    payloads = {
        "input/protein_receptor.pdbqt": b"REMARK receptor\n",
        "input/ligand.sdf": b"CCO\n$$$$\n",
        "input/preparation_report.json": b"{}",
    }

    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(payloads[key])

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    receptor = {
        "name": "protein",
        "artifact_type": "protein_structure@1",
        "role": "receptor_pdbqt",
        "uri": "input/protein_receptor.pdbqt",
        "artifact_version_id": "version-protein",
    }
    ligand = {
        "name": "ligand",
        "artifact_type": "ligand_structure@1",
        "role": "structure_3d_sdf",
        "uri": "input/ligand.sdf",
        "artifact_version_id": "version-ligand",
    }
    report_alias = {
        "name": "protein_pdb",
        "artifact_type": "protein_structure@1",
        "role": "preparation_report_json",
        "uri": "input/preparation_report.json",
        "artifact_version_id": "version-report",
    }

    monkeypatch.setenv(
        "AIDD_INPUTS_JSON", json.dumps([receptor, ligand, report_alias])
    )
    files, _ = runner._download_inputs(tmp_path, "vina-docking")

    assert files["protein"].filename == "protein_receptor.pdbqt"
    assert "protein_pdb" not in files


def test_input_declarations_tolerate_malformed_manifest(runner, monkeypatch):
    """非对象 manifest / inputs 不应触发 .get 异常。"""
    monkeypatch.setattr(
        runner,
        "TOOLCHAIN_TOOL_MODELS",
        [{"slug": "broken", "config": {"tool_package_manifest": []}}],
    )
    assert runner._input_declarations("broken") == []


def test_download_inputs_rejects_non_object_manifest_items(runner, tmp_path, monkeypatch):
    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(b"x")

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    monkeypatch.setenv(
        "AIDD_INPUTS_JSON",
        json.dumps(
            [
                {
                    "name": "protein",
                    "artifact_type": "protein_structure@1",
                    "role": "receptor_pdbqt",
                    "uri": "input/protein.pdbqt",
                    "artifact_version_id": "v1",
                },
                "not-an-object",
            ]
        ),
    )
    with pytest.raises(RuntimeError, match="每一项都必须是对象"):
        runner._download_inputs(tmp_path, "vina-docking")


def test_toolchain_main_dispatches_required_roles_to_vina(runner, tmp_path, monkeypatch):
    """平台请求 → 多角色附件 → main() 分派，Vina 拿到 receptor_pdbqt 而不是 prepared_pdb。"""
    import toolchain_handlers as handlers

    payloads = {
        "input/protein_prepared.pdb": b"REMARK prepared\n",
        "input/protein_receptor.pdbqt": b"REMARK receptor\n",
        "input/ligand.sdf": b"CCO\n$$$$\n",
    }

    class Storage:
        def fget_object(self, bucket, key, target):
            Path(target).write_bytes(payloads[key])

        def fput_object(self, bucket, object_name, file_path):
            return None

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))
    monkeypatch.setenv(
        "AIDD_REQUEST_JSON",
        json.dumps(
            {
                "task": {"id": "task-vina", "tool_slug": "vina-docking", "tool_version": "1.0.0"},
                "inputs": {},
                "parameters": {"center_x": 1.0},
            }
        ),
    )
    monkeypatch.setenv("AIDD_EXECUTION_OUTPUT_PREFIX", "results/task-vina/")
    monkeypatch.setenv(
        "AIDD_INPUTS_JSON",
        json.dumps(
            [
                {
                    "name": "protein",
                    "artifact_type": "protein_structure@1",
                    "role": "prepared_pdb",
                    "uri": "input/protein_prepared.pdb",
                    "artifact_version_id": "version-protein",
                },
                {
                    "name": "protein",
                    "artifact_type": "protein_structure@1",
                    "role": "receptor_pdbqt",
                    "uri": "input/protein_receptor.pdbqt",
                    "artifact_version_id": "version-protein",
                },
                {
                    "name": "ligand",
                    "artifact_type": "ligand_structure@1",
                    "role": "structure_3d_sdf",
                    "uri": "input/ligand.sdf",
                    "artifact_version_id": "version-ligand",
                },
            ]
        ),
    )
    captured = {}

    async def fake_run(slug, files, params):
        captured["slug"] = slug
        captured["files"] = files
        captured["params"] = params
        return handlers.ToolchainResult(artifacts=())

    monkeypatch.setattr(runner, "run_toolchain_tool", fake_run)

    assert runner.main() == 0
    assert captured["slug"] == "vina-docking"
    assert captured["files"]["protein"].filename == "protein_receptor.pdbqt"
    assert captured["files"]["protein_structure@1"].filename == "protein_receptor.pdbqt"
    assert captured["files"]["ligand"].filename == "ligand.sdf"
    assert captured["params"] == {"center_x": 1.0}


def test_toolchain_main_runs_from_k8s_request_json(runner, monkeypatch):
    """main() 端到端：无 AIDD_TOOL_SLUG，仅靠 AIDD_REQUEST_JSON 完成分派与上传。"""
    import toolchain_handlers as handlers

    for name in (
        "AIDD_TOOL_SLUG",
        "AIDD_PARAMETERS_JSON",
        "AIDD_INPUT_MANIFEST",
        "AIDD_INPUTS_JSON",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv(
        "AIDD_REQUEST_JSON",
        json.dumps(
            {
                "task": {"id": "task-7", "tool_slug": "rdkit-properties", "tool_version": "1.0.0"},
                "inputs": {},
                "parameters": {"example": "value"},
            }
        ),
    )
    monkeypatch.setenv("AIDD_EXECUTION_OUTPUT_PREFIX", "results/task-7/")

    uploaded = {}

    class Storage:
        def fget_object(self, bucket, key, target):
            raise AssertionError("无输入时不应下载对象")

        def fput_object(self, bucket, object_name, file_path):
            uploaded[object_name] = Path(file_path).read_bytes()

    monkeypatch.setattr(runner, "_storage", lambda: (Storage(), "files"))

    async def fake_run(slug, files, params):
        assert slug == "rdkit-properties"
        assert files == {}
        assert params == {"example": "value"}
        return handlers.ToolchainResult(
            artifacts=(
                handlers.ToolchainArtifact(
                    semantic_type="run_report@1",
                    filename="report.json",
                    content=b'{"ok": true}',
                    content_type="application/json",
                ),
            )
        )

    monkeypatch.setattr(runner, "run_toolchain_tool", fake_run)

    assert runner.main() == 0
    assert uploaded["results/task-7/report.json"] == b'{"ok": true}'
    result_payload = json.loads(uploaded["results/task-7/result.json"])
    assert result_payload["result_version"] == "aidd.platform/result.v2"
    assert result_payload["artifacts"]["report"]["metadata"]["source_task_id"] == "task-7"
