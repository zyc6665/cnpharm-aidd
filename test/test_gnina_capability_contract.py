"""GNINA tool capability registration and template contract tests."""

from __future__ import annotations

import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.tool_contracts import collect_tool_contract_config_validation_errors  # noqa: E402
from app.services.tool_import_config import validate_tool_import_config  # noqa: E402
from app.tool_templates.loader import (  # noqa: E402
    build_tool_import_config_from_template,
    load_tool_template,
)
from app.tools.capabilities import (  # noqa: E402
    MODEL_FAMILY_BY_SLUG,
    get_capability,
)


def test_gnina_capability_is_registered_with_expected_contract():
    capability = get_capability("gnina-docking")

    assert capability.tool_slug == "gnina-docking"
    assert capability.capability == "gnina-docking"
    assert capability.stage == "gnina-docking"
    assert capability.virtual is False
    assert MODEL_FAMILY_BY_SLUG["gnina-docking"] == "docking"

    assert [
        (item.semantic_type, item.field, item.required) for item in capability.inputs
    ] == [
        ("protein_structure@1", "protein_pdb", True),
        ("ligand_structure@1", "ligand_sdf", False),
        ("molecule_table@1", "ligand_smiles", False),
        ("binding_pocket@1", "binding_pocket", False),
        ("ligand_structure@1", "template_ligand", False),
    ]
    assert [
        (item.semantic_type, item.source, item.path, item.required)
        for item in capability.outputs
    ] == [
        ("molecule_table@1", "artifact", "docking_results", True),
        ("ligand_structure@1", "artifact", "docked_poses", True),
        ("run_report@1", "artifact", "report", False),
    ]


def test_gnina_template_loads_and_declares_required_inputs():
    template = load_tool_template("gnina-docking")

    assert template.metadata.template_key == "gnina-docking"
    assert template.metadata.slug == "gnina-docking"
    assert template.metadata.name == "GNINA CNN Docking & Template Docking"
    assert template.metadata.family == "drug_discovery"
    assert template.implementation.runtime == "gnina"
    assert template.resource_profile.timeout_minutes >= template.resource_profile.expected_minutes

    properties = template.input_schema["properties"]
    for key in (
        "mode",
        "cnn_scoring",
        "exhaustiveness",
        "n_poses",
        "box_size",
        "template_mode",
        "core_smarts",
        "max_core_rmsd",
        "device",
        "seed",
    ):
        assert key in properties
    assert properties["mode"]["enum"] == ["dock", "template_dock", "minimize", "score_only"]

    artifact_inputs = {slot.name: slot for slot in template.artifacts.inputs}
    assert set(artifact_inputs) == {"protein", "ligand", "binding_pocket", "template_ligand"}
    assert artifact_inputs["protein"].type == "protein_structure@1"
    assert artifact_inputs["protein"].required is True
    assert artifact_inputs["ligand"].type == "ligand_structure@1"
    assert artifact_inputs["ligand"].required is True
    assert artifact_inputs["binding_pocket"].type == "binding_pocket@1"
    assert artifact_inputs["binding_pocket"].required is False
    assert artifact_inputs["template_ligand"].type == "ligand_structure@1"
    assert artifact_inputs["template_ligand"].required is False

    assert {slot.name: slot.type for slot in template.artifacts.outputs} == {
        "docked_poses": "ligand_structure@1",
        "report": "run_report@1",
        "docking_results": "molecule_table@1",
    }


def test_gnina_template_projects_to_valid_tool_import_config():
    template = load_tool_template("gnina-docking")
    config = build_tool_import_config_from_template(
        template,
        executor_type="docker_image",
        executor_config={"image": "registry.example/aidd/gnina:latest", "command": ["/app/run"]},
    )

    validated = validate_tool_import_config(config)
    tool_config = validated["tool_config"]

    assert validated["slug"] == "gnina-docking"
    assert tool_config["template_key"] == "gnina-docking"
    assert tool_config["tool_family"] == "drug_discovery"
    assert tool_config["agent_capability"]["capability"] == "molecular_docking"
    assert tool_config["output_schema"]["properties"]["result_version"]["const"] == (
        "aidd.platform/result"
    )
    assert collect_tool_contract_config_validation_errors(
        tool_slug=validated["slug"],
        config=tool_config,
    ) == []
