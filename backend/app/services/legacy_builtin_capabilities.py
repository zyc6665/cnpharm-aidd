"""历史 Alembic 迁移专用的内置工具配置。新任务使用标准 Tool Package。"""

from __future__ import annotations

import copy

from app.common.exceptions import ValidationException
from app.tools.capabilities import AIDD_TOOL_CAPABILITIES


def _capability_config(tool_slug: str) -> dict:
    capability = AIDD_TOOL_CAPABILITIES.get(tool_slug)
    if not capability or not capability.virtual:
        raise ValidationException(f"不支持的 AIDD 内置工具: {tool_slug}")

    config = {
        "type": "builtin",
        "builtin_slug": tool_slug,
        "timeout_sec": 600,
        "agent_capability": {
            "enabled": True,
            "capability": capability.capability,
            "stage": capability.stage,
            "inputs": [
                {
                    "semantic_type": item.semantic_type,
                    "field": item.field,
                    "required": item.required,
                    "accepted_extensions": list(item.accepted_extensions),
                }
                for item in capability.inputs
            ],
            "outputs": [
                {
                    "semantic_type": item.semantic_type,
                    "source": item.source,
                    "path": item.path,
                    "required": item.required,
                    "match": (
                        {
                            "extension": item.match.extension,
                            "filename_contains_any": list(item.match.filename_contains_any),
                            "content_type": item.match.content_type,
                        }
                        if item.match
                        else None
                    ),
                }
                for item in capability.outputs
            ],
            "defaults": dict(capability.defaults),
        },
    }
    if tool_slug == "builtin-protein-preparation":
        config["input_schema"] = {
            "type": "object",
            "description": "使用 PDBFixer、OpenMM 和 Open Babel 的开源蛋白结构预处理流程。",
            "properties": {
                "ph": {"type": "number", "title": "Target pH", "minimum": 0, "maximum": 14, "default": 7.4},
                "fill_missing_side_chains": {"type": "boolean", "title": "Fill missing side chains", "default": True},
                "fill_missing_loops": {"type": "boolean", "title": "Fill missing loops", "default": True},
                "add_hydrogens": {"type": "boolean", "title": "Add hydrogens", "default": True},
                "optimize_hydrogen_bonding": {"type": "boolean", "title": "Optimize hydrogen bonding", "default": True},
                "remove_water": {"type": "boolean", "title": "Remove water", "default": True},
                "keep_metals": {"type": "boolean", "title": "Keep metal ions", "default": True},
                "keep_cofactors": {"type": "boolean", "title": "Keep cofactors", "default": True},
                "remove_non_target_ligands": {"type": "boolean", "title": "Remove non-target ligands", "default": True},
                "energy_minimization": {"type": "boolean", "title": "Energy minimization", "default": True},
            },
            "required": [],
        }
        config["artifacts"] = {
            "inputs": [
                {
                    "name": "protein",
                    "type": "protein_structure@1",
                    "required": True,
                    "role_preferences": ["structure_file", "raw_structure_file"],
                    "readiness_policy": "allow_raw",
                },
            ],
            "outputs": [
                {
                    "name": "prepared_protein",
                    "type": "protein_structure@1",
                    "required": True,
                    "provided_roles": ["prepared_pdb", "receptor_pdbqt", "preparation_report_json"],
                },
            ],
        }
    if tool_slug == "builtin-ligand-preparation":
        config["timeout_sec"] = 600
        config["resource_profile"] = {
            "tier": "medium",
            "cpu": 4,
            "memory_mb": 8192,
            "gpu": False,
        }
        config["input_schema"] = {
            "type": "object",
            "properties": {
                "smiles_column": {"type": "string", "title": "SMILES column", "default": "SMILES"},
                "name_column": {"type": "string", "title": "Name column", "default": "name"},
                "remove_explicit_hydrogens": {"type": "boolean", "title": "Remove explicit hydrogens", "default": True},
                "remove_disconnected_fragments": {"type": "boolean", "title": "Keep largest molecular fragment", "default": True},
                "normalize_structure": {"type": "boolean", "title": "Normalize structure", "default": True},
                "reionize": {"type": "boolean", "title": "Reionize", "default": True},
                "neutralize": {"type": "boolean", "title": "Neutralize", "default": True},
                "remove_pains": {"type": "boolean", "title": "Remove PAINS", "default": True},
                "remove_duplicates": {"type": "boolean", "title": "Remove duplicates", "default": True},
                "min_molecular_weight": {"type": "number", "title": "Minimum molecular weight", "minimum": 0},
                "max_molecular_weight": {"type": "number", "title": "Maximum molecular weight", "minimum": 0},
                "generate_3d": {"type": "boolean", "title": "Generate 3D conformers", "default": True},
                "drop_3d_failures": {"type": "boolean", "title": "Drop 3D generation failures", "default": True},
                "forcefield": {"type": "string", "title": "Force field", "enum": ["uff", "mmff"], "default": "uff"},
                "conformer_seed": {"type": "integer", "title": "Conformer random seed", "default": 20260930},
            },
            "required": [],
        }
        config["artifacts"] = {
            "inputs": [
                {
                    "name": "molecules",
                    "type": "molecule_table@1",
                    "required": True,
                    "role_preferences": ["table_file", "metadata_json"],
                    "readiness_policy": "allow_raw",
                },
            ],
            "outputs": [
                {"name": "molecules", "type": "molecule_table@1", "required": True},
                {"name": "ligands", "type": "ligand_structure@1", "required": True},
                {"name": "report", "type": "run_report@1", "required": True},
            ],
        }
    if tool_slug == "builtin-rdkit-conformer":
        config["timeout_sec"] = 600
        config["resource_profile"] = {
            "tier": "medium",
            "cpu": 4,
            "memory_mb": 8192,
            "gpu": False,
        }
        config["input_schema"] = {
            "type": "object",
            "properties": {
                "generate_3d": {"type": "boolean", "title": "Generate 3D conformers", "default": True},
                "drop_3d_failures": {"type": "boolean", "title": "Drop 3D generation failures", "default": True},
                "forcefield": {"type": "string", "title": "Force field", "enum": ["uff", "mmff"], "default": "mmff"},
                "conformer_seed": {"type": "integer", "title": "Conformer random seed", "default": 20260930},
            },
            "required": [],
        }
        config["artifacts"] = {
            "inputs": [
                {
                    "name": "ligand",
                    "type": "ligand_structure@1",
                    "required": True,
                    "role_preferences": ["structure_2d_sdf", "structure_file"],
                    "readiness_policy": "allow_raw",
                },
            ],
            "outputs": [
                {"name": "ligand", "type": "ligand_structure@1", "required": True},
                {"name": "report", "type": "run_report@1", "required": False},
            ],
        }
    if tool_slug in {"builtin-sdf-to-smiles-csv", "builtin-sdf-to-pdb"}:
        config["timeout_sec"] = 120
        config["resource_profile"] = {
            "tier": "light",
            "cpu": 1,
            "memory_mb": 512,
            "gpu": False,
        }
        config["artifacts"] = {
            "inputs": [
                {
                    "name": "ligand",
                    "type": "ligand_structure@1",
                    "required": True,
                    "role_preferences": ["structure_3d_sdf", "structure_file", "structure_2d_sdf"],
                    "readiness_policy": "prefer_3d_ligand",
                },
            ],
            "outputs": [
                (
                    {"name": "molecules", "type": "molecule_table@1", "required": True}
                    if tool_slug == "builtin-sdf-to-smiles-csv"
                    else {"name": "ligand", "type": "ligand_structure@1", "required": True}
                )
            ],
        }
    if tool_slug == "builtin-vina-docking":
        box_schema = {
            "type": "object",
            "description": "对接搜索盒：优先使用口袋中心/尺寸；未填中心时回退到配体坐标，多分子 SDF 必须显式给中心。",
            "properties": {
                "center_x": {"type": "number", "title": "口袋中心 X (Å)"},
                "center_y": {"type": "number", "title": "口袋中心 Y (Å)"},
                "center_z": {"type": "number", "title": "口袋中心 Z (Å)"},
                "size_x": {"type": "number", "title": "搜索盒边长 X (Å)", "minimum": 1, "maximum": 126},
                "size_y": {"type": "number", "title": "搜索盒边长 Y (Å)", "minimum": 1, "maximum": 126},
                "size_z": {"type": "number", "title": "搜索盒边长 Z (Å)", "minimum": 1, "maximum": 126},
            },
            "required": [],
            "additionalProperties": False,
            "allOf": [
                {
                    "if": {
                        "anyOf": [
                            {"required": ["center_x"]},
                            {"required": ["center_y"]},
                            {"required": ["center_z"]},
                        ]
                    },
                    "then": {"required": ["center_x", "center_y", "center_z"]},
                }
            ],
        }
        # parameters_schema 供任务参数校验，input_schema 供 Tool 详情/工作流表单渲染。
        config["parameters_schema"] = box_schema
        config["input_schema"] = copy.deepcopy(box_schema)
        config["artifacts"] = {
            "inputs": [
                {
                    "name": "protein",
                    "type": "protein_structure@1",
                    "required": True,
                    "role_preferences": ["receptor_pdbqt", "prepared_pdb"],
                    "required_roles": ["receptor_pdbqt"],
                    "readiness_policy": "require_receptor",
                    "suggested_preparation_tool": "builtin-protein-preparation",
                },
                {
                    "name": "ligand",
                    "type": "ligand_structure@1",
                    "required": True,
                    "role_preferences": ["structure_3d_sdf", "structure_file"],
                    "readiness_policy": "prefer_3d_ligand",
                    "suggested_preparation_tool": "builtin-rdkit-conformer",
                },
            ],
            "outputs": [
                {"name": "report", "type": "run_report@1", "required": True},
                {"name": "ranking", "type": "molecule_table@1", "required": True},
            ],
        }
    if tool_slug == "builtin-rdkit-properties":
        config["timeout_sec"] = 120
        config["resource_profile"] = {
            "tier": "light",
            "cpu": 2,
            "memory_mb": 2048,
            "gpu": False,
        }
        config["artifacts"] = {
            "inputs": [
                {"name": "molecules", "type": "molecule_table@1", "required": True},
            ],
            "outputs": [
                {"name": "properties", "type": "molecule_table@1", "required": True},
                {"name": "report", "type": "run_report@1", "required": False},
            ],
        }
    return config
