"""旧迁移依赖的配置快照仍能独立构造，不再提供运行时注册。"""

import pytest

from app.common.exceptions import ValidationException
from app.services.legacy_builtin_capabilities import _capability_config
from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_SLUGS


@pytest.mark.parametrize("slug", TOOLCHAIN_TOOL_SLUGS)
def test_legacy_config_is_reproducible_and_independent(slug):
    legacy_slug = f"builtin-{slug}"
    first = _capability_config(legacy_slug)
    second = _capability_config(legacy_slug)
    assert first == second
    assert first is not second
    assert first["type"] == "builtin"
    assert first["builtin_slug"] == legacy_slug


def test_legacy_sdf_to_smiles_builtin_declares_standard_artifacts():
    config = _capability_config("builtin-sdf-to-smiles-csv")
    assert config['type'] == 'builtin'
    assert config['builtin_slug'] == 'builtin-sdf-to-smiles-csv'
    assert config['artifacts']['inputs'] == [
        {
            'name': 'ligand',
            'type': 'ligand_structure@1',
            'required': True,
            'role_preferences': ['structure_3d_sdf', 'structure_file', 'structure_2d_sdf'],
            'readiness_policy': 'prefer_3d_ligand',
        }
    ]
    assert config['artifacts']['outputs'] == [
        {'name': 'molecules', 'type': 'molecule_table@1', 'required': True}
    ]


def test_legacy_sdf_to_pdb_builtin_declares_standard_artifacts():
    config = _capability_config("builtin-sdf-to-pdb")
    assert config['type'] == 'builtin'
    assert config['builtin_slug'] == 'builtin-sdf-to-pdb'
    assert config['artifacts']['inputs'] == [
        {
            'name': 'ligand',
            'type': 'ligand_structure@1',
            'required': True,
            'role_preferences': ['structure_3d_sdf', 'structure_file', 'structure_2d_sdf'],
            'readiness_policy': 'prefer_3d_ligand',
        }
    ]
    assert config['artifacts']['outputs'] == [
        {'name': 'ligand', 'type': 'ligand_structure@1', 'required': True}
    ]


def test_legacy_protein_preparation_builtin_declares_standard_artifacts():
    config = _capability_config("builtin-protein-preparation")
    assert config['type'] == 'builtin'
    assert config['builtin_slug'] == 'builtin-protein-preparation'
    assert config['artifacts']['inputs'] == [
        {
            'name': 'protein',
            'type': 'protein_structure@1',
            'required': True,
            'role_preferences': ['structure_file', 'raw_structure_file'],
            'readiness_policy': 'allow_raw',
        }
    ]
    assert config['artifacts']['outputs'] == [
        {
            'name': 'prepared_protein',
            'type': 'protein_structure@1',
            'required': True,
            'provided_roles': ['prepared_pdb', 'receptor_pdbqt', 'preparation_report_json'],
        }
    ]


def test_legacy_vina_builtin_declares_docking_ready_artifact_inputs():
    config = _capability_config("builtin-vina-docking")
    assert config['artifacts']['inputs'] == [
        {
            'name': 'protein',
            'type': 'protein_structure@1',
            'required': True,
            'role_preferences': ['receptor_pdbqt', 'prepared_pdb'],
            'required_roles': ['receptor_pdbqt'],
            'readiness_policy': 'require_receptor',
            'suggested_preparation_tool': 'builtin-protein-preparation',
        },
        {
            'name': 'ligand',
            'type': 'ligand_structure@1',
            'required': True,
            'role_preferences': ['structure_3d_sdf', 'structure_file'],
            'readiness_policy': 'prefer_3d_ligand',
            'suggested_preparation_tool': 'builtin-rdkit-conformer',
        },
    ]


def test_legacy_rdkit_properties_builtin_declares_standard_artifacts():
    config = _capability_config("builtin-rdkit-properties")
    assert config['type'] == 'builtin'
    assert config['builtin_slug'] == 'builtin-rdkit-properties'
    assert config['artifacts']['inputs'] == [
        {'name': 'molecules', 'type': 'molecule_table@1', 'required': True}
    ]
    assert config['artifacts']['outputs'] == [
        {'name': 'properties', 'type': 'molecule_table@1', 'required': True},
        {'name': 'report', 'type': 'run_report@1', 'required': False},
    ]


@pytest.mark.parametrize(
    "slug",
    ["builtin-fetch-pdb", "builtin-fetch-ligand", "builtin-query-chembl",
     "builtin-query-pubchem", "builtin-query-pdbbind"],
)
def test_retired_external_database_builtins_are_rejected(slug):
    with pytest.raises(ValidationException):
        _capability_config(slug)


def test_legacy_vina_input_and_parameters_schemas_match():
    config = _capability_config("builtin-vina-docking")
    schema = config["input_schema"]
    assert schema["properties"]["center_x"]["type"] == "number"
    assert config["parameters_schema"] == schema
