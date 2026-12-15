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
