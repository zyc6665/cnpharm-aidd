"""PocketXMol 平台适配层与 ToolPackage / 后处理契约测试。"""

from __future__ import annotations

import csv
import importlib.util
import json
import sys
import tarfile
from pathlib import Path

import pytest
import yaml

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
for _path in (PROJECT_ROOT, BACKEND_ROOT):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

PX_MODULE = (
    PROJECT_ROOT
    / "deploy"
    / "model-images"
    / "k8s"
    / "pocketxmol"
    / "pocketxmol_platform.py"
)
POSTPROCESS = (
    PROJECT_ROOT
    / "deploy"
    / "kubernetes"
    / "model-image-template"
    / "platform_adaptor"
    / "postprocess_result.py"
)
OBJECT_STORAGE = (
    PROJECT_ROOT
    / "deploy"
    / "kubernetes"
    / "model-image-template"
    / "platform_adaptor"
    / "object_storage.py"
)
SMALLMOL_MANIFEST_DIR = PROJECT_ROOT / "example" / "pocketxmol" / "smallmol" / "tool-package"
PEPTIDE_MANIFEST_DIR = PROJECT_ROOT / "example" / "pocketxmol" / "peptide" / "tool-package"

PROTEIN_PDB = (
    "ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00           N\n"
    "ATOM      2  CA  ALA A   1       1.500   0.000   0.000  1.00  0.00           C\n"
    "ATOM      3  C   ALA A   1       2.000   1.500   0.000  1.00  0.00           C\n"
    "ATOM      4  O   ALA A   1       1.500   2.500   0.000  1.00  0.00           O\n"
    "END\n"
)

# 3 个残基（0-based）：ASP 侧链 [4,5,6,7]，ALA 侧链 [12]，PHE 侧链 [17..23]。
PEPTIDE_PDB = (
    "ATOM      1  N   ASP A   1       0.000   0.000   0.000  1.00  0.00           N\n"
    "ATOM      2  CA  ASP A   1       1.500   0.000   0.000  1.00  0.00           C\n"
    "ATOM      3  C   ASP A   1       2.000   1.500   0.000  1.00  0.00           C\n"
    "ATOM      4  O   ASP A   1       1.500   2.500   0.000  1.00  0.00           O\n"
    "ATOM      5  CB  ASP A   1       2.000  -1.000   1.000  1.00  0.00           C\n"
    "ATOM      6  CG  ASP A   1       3.000  -1.500   2.000  1.00  0.00           C\n"
    "ATOM      7  OD1 ASP A   1       4.000  -1.000   2.000  1.00  0.00           O\n"
    "ATOM      8  OD2 ASP A   1       2.800  -2.500   2.800  1.00  0.00           O\n"
    "ATOM      9  N   ALA A   2       4.000   3.000   0.000  1.00  0.00           N\n"
    "ATOM     10  CA  ALA A   2       5.500   3.000   0.000  1.00  0.00           C\n"
    "ATOM     11  C   ALA A   2       6.000   4.500   0.000  1.00  0.00           C\n"
    "ATOM     12  O   ALA A   2       5.500   5.500   0.000  1.00  0.00           O\n"
    "ATOM     13  CB  ALA A   2       6.000   2.000   1.000  1.00  0.00           C\n"
    "ATOM     14  N   PHE A   3       8.000   5.000   0.000  1.00  0.00           N\n"
    "ATOM     15  CA  PHE A   3       9.500   5.000   0.000  1.00  0.00           C\n"
    "ATOM     16  C   PHE A   3      10.000   6.500   0.000  1.00  0.00           C\n"
    "ATOM     17  O   PHE A   3       9.500   7.500   0.000  1.00  0.00           O\n"
    "ATOM     18  CB  PHE A   3      10.000   4.000   1.000  1.00  0.00           C\n"
    "ATOM     19  CG  PHE A   3      11.000   3.500   2.000  1.00  0.00           C\n"
    "ATOM     20  CD1 PHE A   3      12.000   4.000   2.000  1.00  0.00           C\n"
    "ATOM     21  CD2 PHE A   3      10.800   2.500   2.800  1.00  0.00           C\n"
    "ATOM     22  CE1 PHE A   3      13.000   4.200   3.000  1.00  0.00           C\n"
    "ATOM     23  CE2 PHE A   3      11.800   2.700   3.800  1.00  0.00           C\n"
    "ATOM     24  CZ  PHE A   3      13.000   3.600   4.000  1.00  0.00           C\n"
    "END\n"
)


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _pxm():
    return _load("_test_pocketxmol_platform", PX_MODULE)


def _rdkit():
    pytest.importorskip("rdkit")
    from rdkit import Chem
    from rdkit.Chem import AllChem

    return Chem, AllChem


def _write_sdf(path: Path, smiles_list: list[str]) -> None:
    Chem, AllChem = _rdkit()
    writer = Chem.SDWriter(str(path))
    for smiles in smiles_list:
        mol = Chem.AddHs(Chem.MolFromSmiles(smiles))
        AllChem.EmbedMolecule(mol, AllChem.ETKDGv3())
        mol = Chem.RemoveHs(mol)
        writer.write(mol)
    writer.close()


def _write_two_fragment_sdf(path: Path) -> None:
    Chem, AllChem = _rdkit()
    frag = Chem.AddHs(Chem.MolFromSmiles("c1ccccc1"))
    AllChem.EmbedMolecule(frag, AllChem.ETKDGv3())
    frag = Chem.RemoveHs(frag)
    combined = Chem.CombineMols(frag, frag)
    writer = Chem.SDWriter(str(path))
    writer.write(combined)
    writer.close()


@pytest.fixture
def model_root(tmp_path: Path) -> Path:
    root = tmp_path / "model_root"
    mod = _pxm()
    for rel in (
        *mod.CHECKPOINT_RELPATHS.values(),
        mod.TUNED_RANKER_CHECKPOINT_RELPATH,
    ):
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"stub")
    return root


@pytest.fixture
def make_inputs(tmp_path: Path):
    counter = {"n": 0}

    def _make(files: dict[str, Path]):
        counter["n"] += 1
        base = tmp_path / f"case_{counter['n']}"
        input_dir = base / "input"
        output_dir = base / "output"
        work_dir = base / "work"
        for directory in (input_dir, output_dir, work_dir):
            directory.mkdir(parents=True, exist_ok=True)
        input_files: dict[str, str] = {}
        for slot, source in files.items():
            dest_dir = input_dir / slot
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest = dest_dir / source.name
            dest.write_bytes(source.read_bytes())
            input_files[slot] = f"{slot}/{source.name}"
        return base, input_dir, output_dir, work_dir, input_files

    return _make


def _prepare(
    monkeypatch,
    model_root: Path,
    base: Path,
    input_dir: Path,
    output_dir: Path,
    work_dir: Path,
    input_files: dict[str, str],
    params: dict,
    *,
    task_id: str = "task-pxm",
    device: str = "cpu",
    payload_shape: str = "legacy",
):
    mod = _pxm()
    if payload_shape == "v2":
        grouped = {}
        for slot, rel in input_files.items():
            grouped[slot] = {
                "artifact_version_id": f"av-{slot}",
                "type": "ligand_structure@1",
                "files": {"structure_file": {"path": f"input/{rel}", "sha256": "0" * 64}},
                "metadata": {},
            }
        payload = {"inputs": grouped, "parameters": params}
    else:
        payload = {"input_files": input_files, "params": params}
    params_json = base / "params.json"
    params_json.write_text(json.dumps(payload), encoding="utf-8")
    env_out = work_dir / "env.sh"
    meta_out = work_dir / "meta.json"
    namespace = mod.argparse.Namespace(
        command="prepare",
        task_id=task_id,
        input_dir=str(input_dir),
        output_dir=str(output_dir),
        params_json=str(params_json),
        work_dir=str(work_dir),
        env_out=str(env_out),
        metadata_out=str(meta_out),
        device=device,
        model_root=str(model_root),
    )
    assert mod.cmd_prepare(namespace) == 0
    metadata = json.loads(meta_out.read_text(encoding="utf-8"))
    task_config = yaml.safe_load(Path(metadata["config_task"]).read_text(encoding="utf-8"))
    model_config = yaml.safe_load(Path(metadata["config_model"]).read_text(encoding="utf-8"))
    env_text = env_out.read_text(encoding="utf-8")
    return metadata, task_config, model_config, env_text


@pytest.fixture
def base_files(tmp_path: Path):
    protein = tmp_path / "protein.pdb"
    protein.write_text(PROTEIN_PDB, encoding="utf-8")
    peptide = tmp_path / "peptide.pdb"
    peptide.write_text(PEPTIDE_PDB, encoding="utf-8")
    ligand = tmp_path / "ligand.sdf"
    _write_sdf(ligand, ["CCOc1ccccc1"])
    two_frags = tmp_path / "two_frags.sdf"
    _write_two_fragment_sdf(two_frags)
    ref = tmp_path / "ref.sdf"
    _write_sdf(ref, ["CCO"])
    return {
        "protein": protein,
        "peptide": peptide,
        "ligand": ligand,
        "two_frags": two_frags,
        "ref": ref,
    }


# --------------------------------------------------------------------------- #
# prepare：小分子
# --------------------------------------------------------------------------- #
def test_smallmol_denovo_ar_parameter_mapping(monkeypatch, tmp_path, model_root, make_inputs, base_files):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    metadata, config, model_config, env_text = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "generation_mode": "denovo",
            "sbdd_strategy": "ar",
            "model_variant": "pxm",
            "center_x": 1.5,
            "center_y": 2.5,
            "center_z": 3.5,
            "pocket_radius": 12.0,
            "pocket_criterion": "min",
            "n_samples": 3,
            "batch_size": 10,
            "num_steps": 40,
            "init_step": 0.8,
            "seed": 7,
            "ar_r": 4,
            "ar_threshold_node": 0.97,
            "ar_threshold_pos": 0.9,
            "ar_threshold_bond": 0.96,
            "ar_max_step": 5,
            "mol_size_strategy": "pocket_atoms_based",
            "mol_size_mean": 30.0,
            "mol_size_mean_coef": 0.5,
            "mol_size_std": 3.0,
            "mol_size_min": 8,
            "part1_level_min": 0.7,
            "save_traj_prob": 0.25,
            "run_tuned_ranker": True,
        },
        device="cpu",
    )
    assert metadata["task_family"] == "smallmol"
    assert metadata["mode"] == "denovo"
    assert metadata["reference_source"] == "center"
    assert metadata["effective_part1_pert"] == "small"
    assert metadata["part1_level_min"] == 0.7
    assert model_config["model"]["checkpoint"].replace("\\", "/").endswith(
        "data/trained_models/pxm/checkpoints/pocketxmol.ckpt"
    )
    assert config["sample"] == {
        "seed": 7,
        "batch_size": 3,
        "num_mols": 3,
        "save_traj_prob": 0.25,
    }
    assert config["data"]["is_pep"] is False
    assert config["data"]["pocket_args"] == {
        "radius": 12.0,
        "criterion": "min",
        "pocket_coord": [1.5, 2.5, 3.5],
    }
    assert config["transforms"]["featurizer_pocket"] == {"center": [1.5, 2.5, 3.5]}
    size = config["transforms"]["variable_mol_size"]["num_atoms_distri"]
    assert size["strategy"] == "pocket_atoms_based"
    assert size["mean"] == {"coef": 0.5, "bias": 30.0}
    assert size["std"] == {"coef": 0.0, "bias": 3.0}
    assert size["min"] == 8
    assert config["task"] == {
        "name": "sbdd",
        "transform": {"name": "ar", "part1_pert": "small"},
    }
    noise = config["noise"]
    assert noise["name"] == "maskfill"
    assert noise["num_steps"] == 40
    assert noise["init_step"] == 0.8
    assert noise["ar_config"] == {
        "strategy": "refine",
        "r": 4,
        "threshold_node": 0.97,
        "threshold_pos": 0.9,
        "threshold_bond": 0.96,
        "max_ar_step": 5,
        "change_init_step": 1,
    }
    assert noise["level"]["part1"] == {"name": "uniform", "min": 0.7, "max": 1.0}
    assert noise["level"]["part2"]["name"] == "advance"
    assert "export PXM_TASK_FAMILY=smallmol\n" in env_text
    assert "export PXM_BATCH_SIZE=3\n" in env_text
    assert "export PXM_RUN_TUNED_RANKER=true\n" in env_text


def test_smallmol_denovo_simple_and_fallback_center(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {"generation_mode": "denovo", "sbdd_strategy": "simple"},
        device="cpu",
    )
    assert metadata["reference_source"] == "protein_centroid"
    assert config["task"] == {"name": "sbdd", "transform": {"name": "sbdd"}}
    assert config["noise"]["name"] == "sbdd"
    assert config["noise"]["num_steps"] == 100
    assert config["noise"]["init_step"] == 1.0
    # 无 pocket/ref/center 时以蛋白质心兜底，并同步 featurizer_pocket.center
    pocket_coord = config["data"]["pocket_args"]["pocket_coord"]
    assert config["transforms"]["featurizer_pocket"]["center"] == pocket_coord


def test_smallmol_fragment_auto_components_and_not_remove(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["two_frags"]}
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {"generation_mode": "fragment", "n_samples": 2, "batch_size": 2},
        device="cpu",
    )
    assert metadata["partition_source"] == "sdf_components"
    groups = metadata["part1_groups"]
    assert len(groups) == 2
    assert metadata["part1_atoms"] == sorted(groups[0] + groups[1])
    assert config["transforms"]["variable_mol_size"]["not_remove"] == metadata["part1_atoms"]
    task = config["task"]
    assert task["name"] == "maskfill"
    assert task["transform"]["name"] == "maskfill"
    assert task["transform"]["preset_partition"]["grouped_node_p1"] == groups
    assert task["transform"]["settings"] == {
        "part1_pert": {"fixed": 1},
        "known_anchor": {"none": 1},
    }
    assert config["noise"]["name"] == "maskfill"
    assert config["noise"]["init_step"] == 1.0
    assert config["noise"]["prior"]["part1"]["pos_only"] is True
    assert config["noise"]["level"]["part1"]["min"] == 0.0


def test_smallmol_linking_validation_and_anchor(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    mod = _pxm()
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["ligand"]}
    )
    # 单连通分量 + 留空分组：linking 必须拒绝
    with pytest.raises(ValueError, match="linking"):
        _prepare(
            monkeypatch,
            model_root,
            base,
            input_dir,
            output_dir,
            work_dir,
            input_files,
            {"generation_mode": "linking"},
            device="cpu",
        )
    # 显式分组只有 1 组也拒绝
    with pytest.raises(ValueError, match="at least 2"):
        _prepare(
            monkeypatch,
            model_root,
            base,
            input_dir,
            output_dir,
            work_dir,
            input_files,
            {"generation_mode": "linking", "part1_atom_groups": "0-3"},
            device="cpu",
        )
    # 显式 2 组 + 锚点分组：接受
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "generation_mode": "linking",
            "part1_atom_groups": "0-2;3-5",
            "anchor_atom_groups": "2;5",
            "part1_pert": "fixed",
        },
        device="cpu",
    )
    assert metadata["part1_groups"] == [[0, 1, 2], [3, 4, 5]]
    preset = config["task"]["transform"]["preset_partition"]
    assert preset["grouped_node_p1"] == [[0, 1, 2], [3, 4, 5]]
    assert preset["grouped_anchor_p1"] == [[2], [5]]
    assert config["task"]["transform"]["settings"]["known_anchor"] == {"all": 1}
    assert config["transforms"]["variable_mol_size"]["not_remove"] == [0, 1, 2, 3, 4, 5]

    # 两个不连通片段 + 自动分量：通过
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["two_frags"]}
    )
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {"generation_mode": "linking", "part1_pert": "free", "part1_from_prior": True},
        device="cpu",
    )
    assert len(metadata2["part1_groups"]) == 2
    assert config2["noise"]["prior"]["part1"]["from_prior"] is True
    assert config2["task"]["transform"]["settings"]["part1_pert"] == {"free": 1}


def test_smallmol_optimize_full_and_partial(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["two_frags"]}
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {"generation_mode": "optimize", "use_mol_as_pocket_center": True},
        device="cpu",
    )
    assert metadata["optimize_variant"] == "full"
    assert config["task"] == {"name": "sbdd", "transform": {"name": "sbdd"}}
    assert config["noise"]["name"] == "sbdd"
    assert config["noise"]["num_steps"] == 50
    assert config["noise"]["init_step"] == 0.5
    assert config["transforms"]["featurizer"] == {"mol_as_pocket_center": True}
    assert "not_remove" not in config["transforms"]["variable_mol_size"]

    # 显式参数优先
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["two_frags"]}
    )
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {
            "generation_mode": "optimize",
            "part1_atom_groups": "0-4",
            "anchor_atom_groups": "4",
            "part1_pert": "small",
            "num_steps": 25,
            "init_step": 0.6,
        },
        device="cpu",
    )
    assert metadata2["optimize_variant"] == "partial"
    assert config2["task"]["name"] == "maskfill"
    assert config2["noise"]["num_steps"] == 25
    assert config2["noise"]["init_step"] == 0.6
    assert config2["noise"]["level"]["part1"]["min"] == 0.8
    assert config2["noise"]["prior"]["part1"]["node"]["prior_type"] == "predefined"
    assert config2["transforms"]["variable_mol_size"]["not_remove"] == [0, 1, 2, 3, 4]


def test_smallmol_dock_config_and_validation(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {
            "protein_pdb": base_files["protein"],
            "fragment_sdf": base_files["ligand"],
        }
    )
    constraints = json.dumps(
        [
            {"atom": 0, "coord": [1.0, 2.0, 3.0], "radius": 2.5},
            {"atom": 4, "radius": 1.5},
        ]
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "generation_mode": "dock",
            "dock_noise_mode": "flexible",
            "fixed_atoms": "0,2-3",
            "atom_space_constraints": constraints,
            "center_x": 1.0,
            "center_y": 2.0,
            "center_z": 3.0,
        },
        device="cpu",
    )
    assert metadata["input_ligand_source"] == "file"
    assert config["task"]["name"] == "dock"
    assert config["task"]["transform"]["settings"] == {"free": 0, "flexible": 1}
    assert config["task"]["transform"]["fix_some"] == {"atom": [0, 2, 3]}
    noise = config["noise"]
    assert noise["name"] == "dock"
    assert noise["pre_process"] == "fix_some"
    assert noise["post_process"] == {
        "name": "know_some",
        "atom_space": [
            {"atom": 0, "coord": [1.0, 2.0, 3.0], "radius": 2.5},
            {"atom": 4, "radius": 1.5},
        ],
    }
    assert config["data"]["pocket_args"]["pocket_coord"] == [1.0, 2.0, 3.0]

    # ligand_smiles 替代 fragment_sdf
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {
            "generation_mode": "dock",
            "ligand_smiles": "CCO",
            "center_x": 0.0,
            "center_y": 0.0,
            "center_z": 0.0,
        },
        device="cpu",
    )
    assert metadata2["input_ligand_source"] == "smiles"
    assert config2["data"]["input_ligand"] == "CCO"
    assert "fix_some" not in config2["task"]["transform"]
    assert "pre_process" not in config2["noise"]

    # 两者都缺 / 同时提供 / 仅部分中心坐标 均拒绝
    base3, input_dir3, output_dir3, work_dir3, input_files3 = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    with pytest.raises(ValueError, match="fragment_sdf input or ligand_smiles"):
        _prepare(
            monkeypatch, model_root, base3, input_dir3, output_dir3, work_dir3,
            input_files3, {"generation_mode": "dock"}, device="cpu",
        )
    base_both, input_dir_both, output_dir_both, work_dir_both, input_files_both = make_inputs(
        {"protein_pdb": base_files["protein"], "fragment_sdf": base_files["ligand"]}
    )
    with pytest.raises(ValueError, match="not both"):
        _prepare(
            monkeypatch, model_root, base_both, input_dir_both, output_dir_both,
            work_dir_both, input_files_both,
            {"generation_mode": "dock", "ligand_smiles": "CCO"},
            device="cpu",
        )
    with pytest.raises(ValueError, match="center_x, center_y, center_z"):
        _prepare(
            monkeypatch, model_root, base3, input_dir3, output_dir3, work_dir3,
            input_files3, {"generation_mode": "denovo", "center_x": 1.0},
            device="cpu",
        )


# --------------------------------------------------------------------------- #
# prepare：多肽
# --------------------------------------------------------------------------- #
def test_peptide_denovo_and_cyclic_modes(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"], "ref_ligand": base_files["ref"]}
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "peptide_mode": "pep_denovo",
            "peptide_length": 7,
            "sc_size_mean": 9.0,
            "sc_size_std_coef": 0.4,
            "sc_size_std_bias": 2.0,
        },
        device="cpu",
    )
    assert metadata["task_family"] == "peptide"
    assert metadata["effective_peptide_length"] == 7
    assert config["data"]["is_pep"] is True
    assert config["data"]["input_ligand"] == "peplen_7"
    assert config["task"] == {
        "name": "pepdesign",
        "transform": {"name": "pepdesign", "settings": {"mode": {"full": 1}}},
    }
    size = config["transforms"]["variable_sc_size"]
    assert size["applicable_tasks"] == ["pepdesign"]
    assert size["num_atoms_distri"] == {
        "mean": 9.0,
        "std": {"coef": 0.4, "bias": 2.0},
    }
    noise = config["noise"]
    assert noise["name"] == "pepdesign"
    assert noise["prior"] == {"bb": "from_train", "sc": "from_train"}
    assert noise["level"]["bb"]["min"] == 0.0
    assert noise["level"]["sc"]["min"] == 0.0

    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(
        {"protein_pdb": base_files["protein"], "ref_ligand": base_files["ref"]}
    )
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {"peptide_mode": "pep_cyclic_denovo", "peptide_length": 5},
        device="cpu",
    )
    assert metadata2["effective_peptide_length"] == 5
    assert config2["data"]["input_ligand"] == "cycpeplen_5"

    with pytest.raises(ValueError, match="does not support fix_pos"):
        _prepare(
            monkeypatch,
            model_root,
            base2,
            input_dir2,
            output_dir2,
            work_dir2,
            input_files2,
            {
                "peptide_mode": "pep_denovo",
                "peptide_length": 5,
                "fix_pos_res_bb": "0",
            },
            device="cpu",
        )


def test_peptide_pdb_modes_and_level_defaults(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    files = {
        "protein_pdb": base_files["protein"],
        "ref_ligand": base_files["ref"],
        "peptide_pdb": base_files["peptide"],
    }
    expected_modes = {
        "pep_invfold": ("sc", "from_train", 0.0, 0.0),
        "pep_invfold_bbflex": ("full", "custom", 0.95, 0.0),
        "pep_sc_pack": ("packing", "from_train", 0.0, 0.0),
        "pep_opt": ("full", "custom", 0.8, 0.2),
    }
    for mode, (design_mode, prior_kind, default_bb, default_sc) in expected_modes.items():
        base, input_dir, output_dir, work_dir, input_files = make_inputs(files)
        metadata, config, _model, _env = _prepare(
            monkeypatch,
            model_root,
            base,
            input_dir,
            output_dir,
            work_dir,
            input_files,
            {"peptide_mode": mode},
            device="cpu",
        )
        assert metadata["task_family"] == "peptide"
        assert metadata["effective_peptide_length"] == 3
        assert config["data"]["input_ligand"].endswith("peptide.pdb")
        transform = config["task"]["transform"]
        assert transform["settings"]["mode"] == {design_mode: 1}
        if mode == "pep_sc_pack":
            assert "variable_sc_size" not in config["transforms"]
        else:
            assert "variable_sc_size" in config["transforms"]
        noise = config["noise"]
        assert noise["name"] == "pepdesign"
        assert noise["level"]["bb"]["min"] == default_bb
        assert noise["level"]["sc"]["min"] == default_sc
        if prior_kind == "from_train":
            assert noise["prior"] == {"bb": "from_train", "sc": "from_train"}
        else:
            assert noise["prior"]["bb"]["pos_only"] is True
            assert noise["prior"]["bb"]["from_prior"] is False
            assert noise["prior"]["sc"]["node"]["prior_type"] == "predefined"
        if mode == "pep_opt":
            assert noise["num_steps"] == 30
            assert noise["init_step"] == 0.3

    # 显式非空 bb/sc_level_min 覆盖官方默认；显式步数参数优先
    base, input_dir, output_dir, work_dir, input_files = make_inputs(files)
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "peptide_mode": "pep_opt",
            "bb_level_min": 0.99,
            "sc_level_min": 0.3,
            "num_steps": 40,
            "init_step": 0.4,
        },
        device="cpu",
    )
    assert config["noise"]["level"]["bb"]["min"] == 0.99
    assert config["noise"]["level"]["sc"]["min"] == 0.3
    assert config["noise"]["num_steps"] == 40
    assert config["noise"]["init_step"] == 0.4


def test_peptide_constrained_auto_not_remove_and_overrides(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    files = {
        "protein_pdb": base_files["protein"],
        "ref_ligand": base_files["ref"],
        "peptide_pdb": base_files["peptide"],
    }
    base, input_dir, output_dir, work_dir, input_files = make_inputs(files)
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "peptide_mode": "pep_constrained",
            "fix_pos_res_bb": "0,2",
            "fix_pos_res_sc": "0",
            "fix_pos_atoms": "19,20",
        },
        device="cpu",
    )
    transform = config["task"]["transform"]
    assert transform["fix_pos"] == {
        "res_bb": [0, 2],
        "res_sc": [0],
        "atom": [19, 20],
    }
    assert "fix_type_only" not in transform
    assert metadata["not_remove_atoms"] == [4, 5, 6, 7, 19, 20]
    assert config["transforms"]["variable_sc_size"]["not_remove"] == [4, 5, 6, 7, 19, 20]

    # 显式 not_remove_atoms 覆盖自动解析
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(files)
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {
            "peptide_mode": "pep_constrained",
            "fix_pos_res_bb": "0",
            "fix_pos_res_sc": "0",
            "not_remove_atoms": "1,2",
        },
        device="cpu",
    )
    assert metadata2["not_remove_atoms"] == [1, 2]
    assert config2["transforms"]["variable_sc_size"]["not_remove"] == [1, 2]

    # fix_type_only：自动侧链 not_remove 与防上游 numpy 空数组 bug 的锚点原子
    base3, input_dir3, output_dir3, work_dir3, input_files3 = make_inputs(files)
    metadata3, config3, _m3, _e3 = _prepare(
        monkeypatch,
        model_root,
        base3,
        input_dir3,
        output_dir3,
        work_dir3,
        input_files3,
        {"peptide_mode": "pep_constrained", "fix_type_res_sc": "1,2"},
        device="cpu",
    )
    fix_type = config3["task"]["transform"]["fix_type_only"]
    assert fix_type["res_sc"] == [1, 2]
    assert fix_type["atom"] == [12]  # ALA 侧链首原子 CB（0-based 索引 12）
    assert metadata3["not_remove_atoms"] == [12, 17, 18, 19, 20, 21, 22, 23]
    assert config3["transforms"]["variable_sc_size"]["not_remove"] == metadata3["not_remove_atoms"]

    # 约束校验
    base4, input_dir4, output_dir4, work_dir4, input_files4 = make_inputs(files)
    with pytest.raises(ValueError, match="at least one"):
        _prepare(
            monkeypatch, model_root, base4, input_dir4, output_dir4, work_dir4,
            input_files4, {"peptide_mode": "pep_constrained"}, device="cpu",
        )
    with pytest.raises(ValueError, match="out of range"):
        _prepare(
            monkeypatch, model_root, base4, input_dir4, output_dir4, work_dir4,
            input_files4,
            {"peptide_mode": "pep_constrained", "fix_pos_res_sc": "9"},
            device="cpu",
        )
    with pytest.raises(ValueError, match="out of range"):
        _prepare(
            monkeypatch, model_root, base4, input_dir4, output_dir4, work_dir4,
            input_files4,
            {"peptide_mode": "pep_constrained", "fix_pos_atoms": "99"},
            device="cpu",
        )
    # 非约束模式缺少 peptide_pdb 拒绝
    base5, input_dir5, output_dir5, work_dir5, input_files5 = make_inputs(
        {"protein_pdb": base_files["protein"], "ref_ligand": base_files["ref"]}
    )
    with pytest.raises(ValueError, match="requires peptide_pdb"):
        _prepare(
            monkeypatch, model_root, base5, input_dir5, output_dir5, work_dir5,
            input_files5, {"peptide_mode": "pep_invfold"}, device="cpu",
        )


def test_peptide_dock_and_constraints(monkeypatch, tmp_path, model_root, make_inputs, base_files):
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"], "ref_ligand": base_files["ref"]}
    )
    constraints = json.dumps([{"atom": 1, "radius": 2.0}])
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {
            "peptide_mode": "pep_dock",
            "peptide_sequence": "acdef",
            "dock_noise_mode": "flexible",
            "fix_pos_res_sc": "0",
            "fix_pos_atoms": "1",
            "atom_space_constraints": constraints,
        },
        device="cpu",
    )
    assert metadata["effective_peptide_length"] == 5
    assert config["data"]["input_ligand"] == "pepseq_ACDEF"
    assert config["task"]["transform"]["settings"] == {"free": 0, "flexible": 1}
    assert config["task"]["transform"]["fix_some"] == {"res_sc": [0], "atom": [1]}
    assert config["noise"]["name"] == "dock"
    assert config["noise"]["pre_process"] == "fix_some"
    assert config["noise"]["post_process"] == {
        "name": "know_some",
        "atom_space": [{"atom": 1, "radius": 2.0}],
    }
    assert "variable_sc_size" not in config["transforms"]

    # 仅给 peptide_pdb 也能 dock，并以 PDB 实际残基数为 effective length
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs(
        {
            "protein_pdb": base_files["protein"],
            "ref_ligand": base_files["ref"],
            "peptide_pdb": base_files["peptide"],
        }
    )
    metadata2, config2, _m2, _e2 = _prepare(
        monkeypatch,
        model_root,
        base2,
        input_dir2,
        output_dir2,
        work_dir2,
        input_files2,
        {"peptide_mode": "pep_dock"},
        device="cpu",
    )
    assert metadata2["effective_peptide_length"] == 3
    assert config2["data"]["input_ligand"].endswith("peptide.pdb")

    base3, input_dir3, output_dir3, work_dir3, input_files3 = make_inputs(
        {"protein_pdb": base_files["protein"], "ref_ligand": base_files["ref"]}
    )
    with pytest.raises(ValueError, match="single-letter"):
        _prepare(
            monkeypatch, model_root, base3, input_dir3, output_dir3, work_dir3,
            input_files3,
            {"peptide_mode": "pep_dock", "peptide_sequence": "ACD-EF"},
            device="cpu",
        )
    with pytest.raises(ValueError, match="requires peptide_sequence or peptide_pdb"):
        _prepare(
            monkeypatch, model_root, base3, input_dir3, output_dir3, work_dir3,
            input_files3,
            {"peptide_mode": "pep_dock"},
            device="cpu",
        )
    with pytest.raises(ValueError, match="fix_type_"):
        _prepare(
            monkeypatch, model_root, base3, input_dir3, output_dir3, work_dir3,
            input_files3,
            {
                "peptide_mode": "pep_dock",
                "peptide_sequence": "ACDE",
                "fix_type_res_sc": "0",
            },
            device="cpu",
        )


def test_task_family_routing_and_v2_payload(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    mod = _pxm()
    assert mod.resolve_task_family({"peptide_mode": "pep_denovo"}, {}, {}) == "peptide"
    assert mod.resolve_task_family({"generation_mode": "denovo"}, {}, {}) == "smallmol"
    assert (
        mod.resolve_task_family({}, {"task": {"tool_slug": "pocketxmol-peptide-design"}}, {})
        == "peptide"
    )
    monkeypatch.setenv("POCKETXMOL_TASK_FAMILY", "smallmol")
    assert mod.resolve_task_family({"peptide_mode": "pep_denovo"}, {}, {}) == "smallmol"
    monkeypatch.delenv("POCKETXMOL_TASK_FAMILY", raising=False)

    # v2 inputs 结构（request_to_legacy 未运行也能识别文件）
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    metadata, config, _model, _env = _prepare(
        monkeypatch,
        model_root,
        base,
        input_dir,
        output_dir,
        work_dir,
        input_files,
        {"generation_mode": "denovo", "center_x": 0.0, "center_y": 0.0, "center_z": 0.0},
        device="cpu",
        payload_shape="v2",
    )
    assert config["data"]["protein_path"].endswith("protein.pdb")
    assert metadata["task_family"] == "smallmol"


def test_prepare_rejects_missing_checkpoint_and_bad_inputs(
    monkeypatch, tmp_path, model_root, make_inputs, base_files
):
    mod = _pxm()
    base, input_dir, output_dir, work_dir, input_files = make_inputs(
        {"protein_pdb": base_files["protein"]}
    )
    # 缺少 checkpoint
    empty_root = tmp_path / "empty_root"
    empty_root.mkdir()
    with pytest.raises(FileNotFoundError, match="checkpoint"):
        _prepare(
            monkeypatch, empty_root, base, input_dir, output_dir, work_dir,
            input_files,
            {"generation_mode": "denovo", "center_x": 0.0, "center_y": 0.0, "center_z": 0.0},
            device="cpu",
        )
    # 缺少 protein_pdb
    base2, input_dir2, output_dir2, work_dir2, input_files2 = make_inputs({})
    with pytest.raises(FileNotFoundError, match="protein_pdb"):
        _prepare(
            monkeypatch, model_root, base2, input_dir2, output_dir2, work_dir2,
            input_files2,
            {"generation_mode": "denovo", "center_x": 0.0, "center_y": 0.0, "center_z": 0.0},
            device="cpu",
        )
    # 非法参数
    with pytest.raises(ValueError, match="generation_mode"):
        _prepare(
            monkeypatch, model_root, base, input_dir, output_dir, work_dir,
            input_files, {"generation_mode": "unknown"}, device="cpu",
        )
    with pytest.raises(ValueError, match="batch_size"):
        _prepare(
            monkeypatch, model_root, base, input_dir, output_dir, work_dir,
            input_files,
            {"generation_mode": "denovo", "center_x": 0.0, "center_y": 0.0, "center_z": 0.0, "batch_size": 0},
            device="cpu",
        )
    with pytest.raises(ValueError, match="fragment_sdf"):
        _prepare(
            monkeypatch, model_root, base, input_dir, output_dir, work_dir,
            input_files, {"generation_mode": "fragment"}, device="cpu",
        )
    with pytest.raises(ValueError, match="atom_space_constraints"):
        _prepare(
            monkeypatch, model_root, base, input_dir, output_dir, work_dir,
            input_files,
            {
                "generation_mode": "dock",
                "ligand_smiles": "CCO",
                "center_x": 0.0,
                "center_y": 0.0,
                "center_z": 0.0,
                "atom_space_constraints": "{not-json",
            },
            device="cpu",
        )


# --------------------------------------------------------------------------- #
# finalize / postprocess
# --------------------------------------------------------------------------- #
def _write_mol_sdf(path: Path, smiles: str) -> None:
    Chem, AllChem = _rdkit()
    mol = Chem.AddHs(Chem.MolFromSmiles(smiles))
    AllChem.EmbedMolecule(mol, AllChem.ETKDGv3())
    mol = Chem.RemoveHs(mol)
    writer = Chem.SDWriter(str(path))
    writer.write(mol)
    writer.close()


def _run_finalize(monkeypatch, *, output_dir, metadata_path, exp_dir, tuned_csv="", robust_dir=""):
    mod = _pxm()
    namespace = mod.argparse.Namespace(
        command="finalize",
        task_id="task-final",
        output_dir=str(output_dir),
        metadata_json=str(metadata_path),
        exp_dir=str(exp_dir),
        tuned_csv=tuned_csv,
        robust_dir=robust_dir,
        start_ts="",
        model_root=str(PROJECT_ROOT),
    )
    return mod.cmd_finalize(namespace)


def _run_postprocess(monkeypatch, output_dir: Path, task_id: str):
    post = _load("_test_pocketxmol_postprocess", POSTPROCESS)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "postprocess_result.py",
            "--model",
            "pocketxmol",
            "--output-dir",
            str(output_dir),
            "--task-id",
            task_id,
        ],
    )
    assert post.main() == 0
    return json.loads((output_dir / "result.json").read_text(encoding="utf-8"))


def _validate_output(output_dir: Path):
    obj = _load("_test_pocketxmol_object_storage", OBJECT_STORAGE)
    obj.validate_output_directory(
        output_dir=output_dir, result_path=output_dir / "result.json"
    )


def test_finalize_smallmol_and_postprocess_enriches_descriptors(tmp_path, monkeypatch):
    _rdkit()
    out_dir = tmp_path / "out"
    work_dir = tmp_path / "work"
    out_dir.mkdir()
    work_dir.mkdir()
    exp_dir = tmp_path / "pxm_out" / "task_smallmol_denovo_pxm_use_20261222_010101"
    sdf_dir = exp_dir / f"{exp_dir.name}_SDF"
    sdf_dir.mkdir(parents=True)
    for idx, smiles in enumerate(["CCOc1ccccc1", "CC(=O)Oc1ccccc1C(=O)O"]):
        _write_mol_sdf(sdf_dir / f"{idx}.sdf", smiles)
    (exp_dir / "gen_info.csv").write_text(
        "data_id,db,task,key,smiles,tag,filename,i_repeat,cfd_traj,cfd_pos,cfd_node,cfd_edge\n"
        "pid,use,sbdd,,CCOc1ccccc1,,0.sdf,0,3.1,0.29,0.28,0.27\n"
        "pid,use,sbdd,,CC(=O)Oc1ccccc1C(=O)O,incomp,1-incomp.sdf,0,4.2,0.30,0.28,0.27\n"
        "pid,use,sbdd,,,bad,2-bad.sdf,0,0,0,0,0\n",
        encoding="utf-8",
    )
    ranking = exp_dir / "ranking"
    ranking.mkdir()
    (ranking / "tuned_cfd.csv").write_text(
        "filename,tuned_cfd\n0.sdf,0.123\n", encoding="utf-8"
    )
    metadata_path = work_dir / "meta.json"
    metadata_path.write_text(
        json.dumps(
            {
                "task_family": "smallmol",
                "mode": "denovo",
                "n_samples": 3,
                "batch_size": 3,
                "num_steps": 20,
                "seed": 2024,
                "model_variant": "pxm_use",
                "run_tuned_ranker": True,
            }
        ),
        encoding="utf-8",
    )
    assert (
        _run_finalize(
            None,
            output_dir=out_dir,
            metadata_path=metadata_path,
            exp_dir=exp_dir,
            tuned_csv=str(ranking / "tuned_cfd.csv"),
        )
        == 0
    )
    legacy = json.loads((out_dir / "result.json").read_text(encoding="utf-8"))
    assert legacy["success"] is True
    assert legacy["task_family"] == "smallmol"
    assert legacy["outputs"]["molecule_count"] == 2
    assert legacy["outputs"]["tag_counts"]["bad"] == 1
    assert legacy["outputs"]["tuned_ranked"] is True

    v2 = _run_postprocess(monkeypatch, out_dir, "task-final")
    assert v2["result_version"] == "aidd.platform/result"
    assert set(v2["artifacts"]) == {"molecules", "ligands", "report"}
    assert v2["artifacts"]["molecules"]["type"] == "molecule_table@1"
    rows = list(
        csv.DictReader((out_dir / "artifacts" / "generated_molecules.csv").open(encoding="utf-8"))
    )
    assert len(rows) == 2
    for column in (
        "smiles",
        "filename",
        "tag",
        "cfd_traj",
        "tuned_cfd",
        "molecular_weight",
        "logp",
        "hbd",
        "hba",
        "tpsa",
        "rotatable_bonds",
        "qed",
        "lipinski_violations",
        "scaffold",
    ):
        assert column in rows[0]
    assert rows[0]["tuned_cfd"] == "0.123"
    assert rows[0]["molecular_weight"]
    report = json.loads((out_dir / "artifacts" / "report.json").read_text(encoding="utf-8"))
    assert report["tool"] == "pocketxmol-pocket-ligand-generation"
    assert report["tuned_ranked"] is True
    _validate_output(out_dir)


def test_finalize_peptide_and_postprocess_preserves_native_columns(tmp_path, monkeypatch):
    _rdkit()
    out_dir = tmp_path / "out"
    work_dir = tmp_path / "work"
    out_dir.mkdir()
    work_dir.mkdir()
    exp_dir = tmp_path / "pxm_out" / "task_peptide_pep_invfold_pxm_use_20261222_010101"
    sdf_dir = exp_dir / f"{exp_dir.name}_SDF"
    sdf_dir.mkdir(parents=True)
    (sdf_dir / "0.pdb").write_text(PEPTIDE_PDB, encoding="utf-8")
    (sdf_dir / "1-nonstd.pdb").write_text(PEPTIDE_PDB, encoding="utf-8")
    _write_mol_sdf(sdf_dir / "0_mol.sdf", "CCO")
    _write_mol_sdf(sdf_dir / "1-nonstd_mol.sdf", "CCN")
    robust_dir = exp_dir / "PDB_robust"
    robust_dir.mkdir()
    (robust_dir / "1-nonstd.pdb").write_text(PEPTIDE_PDB, encoding="utf-8")
    (robust_dir / "1-nonstd_sm.csv").write_text("i_res,resname,smiles\n0,ALA,CCO\n", encoding="utf-8")
    (exp_dir / "gen_info.csv").write_text(
        "data_id,db,task,key,aaseq,smiles,tag,filename,i_repeat,cfd_traj,cfd_pos,cfd_node,cfd_edge\n"
        "pid,use,pepdesign,,ACD,CC(=O)N,,0.pdb,0,2.5,0.25,0.25,0.25\n"
        "pid,use,pepdesign,,ACX,CCO,nonstd,1-nonstd.pdb,0,3.5,0.35,0.35,0.35\n",
        encoding="utf-8",
    )
    ranking = exp_dir / "ranking"
    ranking.mkdir()
    (ranking / "tuned_cfd.csv").write_text(
        "filename,tuned_cfd\n0.pdb,0.91\n", encoding="utf-8"
    )
    metadata_path = work_dir / "meta.json"
    metadata_path.write_text(
        json.dumps(
            {
                "task_family": "peptide",
                "mode": "pep_invfold",
                "n_samples": 2,
                "batch_size": 2,
                "num_steps": 20,
                "seed": 2024,
                "model_variant": "pxm_use",
                "run_tuned_ranker": True,
                "enable_naa_robust_pdb": True,
                "effective_peptide_length": 3,
            }
        ),
        encoding="utf-8",
    )
    assert (
        _run_finalize(
            None,
            output_dir=out_dir,
            metadata_path=metadata_path,
            exp_dir=exp_dir,
            tuned_csv=str(ranking / "tuned_cfd.csv"),
            robust_dir=str(robust_dir),
        )
        == 0
    )
    legacy = json.loads((out_dir / "result.json").read_text(encoding="utf-8"))
    assert legacy["success"] is True
    assert legacy["task_family"] == "peptide"
    outputs = legacy["outputs"]
    assert outputs["peptide_count"] == 2
    assert outputs["pdb_robust_count"] == 1
    assert outputs["peptides_pdb_archive"] == "artifacts/peptides_pdb.tar.gz"
    for rel in outputs["pdb_files"] + outputs["pdb_robust_files"] + ["artifacts/peptides_pdb.tar.gz"]:
        assert (out_dir / rel).is_file()
    with tarfile.open(out_dir / outputs["peptides_pdb_archive"], "r:gz") as archive:
        names = set(archive.getnames())
    assert "peptides_pdb/0.pdb" in names
    assert "peptides_pdb/1-nonstd.pdb" in names
    assert "PDB_robust/1-nonstd.pdb" in names

    rows = list(
        csv.DictReader((out_dir / "artifacts" / "generated_peptides.csv").open(encoding="utf-8"))
    )
    assert len(rows) == 2
    for column in (
        "aaseq",
        "smiles",
        "tag",
        "filename",
        "cfd_traj",
        "cfd_pos",
        "cfd_node",
        "cfd_edge",
        "pdb_filename",
        "pdb_robust_filename",
        "tuned_cfd",
    ):
        assert column in rows[0]
    assert rows[0]["pdb_filename"] == "artifacts/peptides_pdb/0.pdb"
    assert rows[0]["tuned_cfd"] == "0.91"
    assert rows[1]["pdb_filename"] == "artifacts/peptides_pdb/1-nonstd.pdb"
    assert rows[1]["pdb_robust_filename"] == "artifacts/PDB_robust/1-nonstd.pdb"
    # 多肽表不做小分子 RDKit 描述符富化
    assert "molecular_weight" not in rows[0]

    v2 = _run_postprocess(monkeypatch, out_dir, "task-final")
    assert set(v2["artifacts"]) == {"peptides", "ligands", "report"}
    assert v2["artifacts"]["peptides"]["type"] == "molecule_table@1"
    assert v2["artifacts"]["peptides"]["metadata"]["molecule_id_field"] == "smiles"
    report = json.loads((out_dir / "artifacts" / "report.json").read_text(encoding="utf-8"))
    assert report["tool"] == "pocketxmol-peptide-design"
    assert report["pdb_files"] == outputs["pdb_files"]
    assert report["pdb_robust_files"] == outputs["pdb_robust_files"]
    _validate_output(out_dir)


def test_finalize_failure_result_and_postprocess_unknown_family(tmp_path):
    mod = _pxm()
    out_dir = tmp_path / "out"
    out_dir.mkdir()
    assert mod.write_failure(out_dir, "boom", code="X", details="d", task_family="smallmol") == 1
    payload = json.loads((out_dir / "result.json").read_text(encoding="utf-8"))
    assert payload["success"] is False
    assert payload["task_family"] == "smallmol"
    assert payload["error"] == {"code": "X", "message": "boom", "details": "d"}

    post = _load("_test_pocketxmol_postprocess_unknown", POSTPROCESS)
    with pytest.raises(SystemExit, match="unknown task_family"):
        post.pocketxmol(out_dir, "task", {"success": True, "task_family": "weird", "outputs": {}})


# --------------------------------------------------------------------------- #
# ToolPackage 契约
# --------------------------------------------------------------------------- #
def test_pocketxmol_tool_packages_validate_and_match_contract():
    from app.tool_packages.loader import load_tool_package
    from app.tool_packages.schemas import ToolPackageManifest
    from app.tool_packages.validator import validate_tool_package

    small = load_tool_package(SMALLMOL_MANIFEST_DIR)
    small_result = validate_tool_package(small)
    assert isinstance(small, ToolPackageManifest)
    assert small_result.is_valid is True, small_result.errors
    assert small.metadata.slug == "pocketxmol-pocket-ligand-generation"
    assert [item.type for item in small.artifacts.inputs] == [
        "protein_structure@1",
        "binding_pocket@1",
        "ligand_structure@1",
        "ligand_structure@1",
    ]
    assert [item.name for item in small.artifacts.outputs] == [
        "molecules",
        "ligands",
        "report",
    ]
    assert small.parameters_schema["properties"]["generation_mode"]["enum"] == [
        "denovo",
        "fragment",
        "linking",
        "optimize",
        "dock",
    ]
    assert small.parameters_schema["additionalProperties"] is False

    peptide = load_tool_package(PEPTIDE_MANIFEST_DIR)
    peptide_result = validate_tool_package(peptide)
    assert isinstance(peptide, ToolPackageManifest)
    assert peptide_result.is_valid is True, peptide_result.errors
    assert peptide.metadata.slug == "pocketxmol-peptide-design"
    assert [item.name for item in peptide.artifacts.outputs] == [
        "peptides",
        "ligands",
        "report",
    ]
    assert peptide.parameters_schema["properties"]["peptide_mode"]["enum"] == [
        "pep_denovo",
        "pep_cyclic_denovo",
        "pep_invfold",
        "pep_invfold_bbflex",
        "pep_sc_pack",
        "pep_opt",
        "pep_constrained",
        "pep_dock",
    ]
    assert peptide.parameters_schema["additionalProperties"] is False
    assert small.runtime.artifacts.primary.image_digest == (
        "sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730"
    )
    assert peptide.runtime.artifacts.primary.image_digest == (
        "sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730"
    )
