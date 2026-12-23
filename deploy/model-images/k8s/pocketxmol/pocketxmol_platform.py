#!/usr/bin/env python3
"""Platform adapter for PocketXMol inside the Kubernetes runtime container.

PocketXMol (``scripts/sample_use.py``) consumes a task YAML (``--config_task``)
plus a model YAML (``--config_model``) and writes the generated molecules to a
timestamped experiment directory.  This adapter bridges the platform request
v2 contract (or the legacy bridged ``params``/``input_files`` view) to that
upstream interface for both small-molecule and peptide tool packages:

* ``prepare``  resolves inputs, validates parameters, writes the task/model
  YAML configs plus a shell env file consumed by ``platform_run.sh``;
* ``finalize`` turns the experiment directory into the platform legacy
  ``result.json`` (``postprocess_result.py --model pocketxmol`` then converts
  it into ``aidd.platform/result`` with the manifest output slots);
* ``fail``     writes a failure ``result.json`` for the shell trap.

All parameters map 1:1 onto real upstream config fields/CLI flags; no
parameter is invented or silently dropped.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import shlex
import shutil
import sys
import tarfile
import time
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:  # pragma: no cover - 镜像内 PyYAML 由环境提供
    yaml = None


MODEL_ROOT = Path(__file__).resolve().parent
DEFAULT_TASK_FAMILY_ENV = "POCKETXMOL_TASK_FAMILY"

SMALLMOL_MODES = ("denovo", "fragment", "linking", "optimize", "dock")
PEPTIDE_MODES = (
    "pep_denovo",
    "pep_cyclic_denovo",
    "pep_invfold",
    "pep_invfold_bbflex",
    "pep_sc_pack",
    "pep_opt",
    "pep_constrained",
    "pep_dock",
)
SBDD_STRATEGIES = ("ar", "simple")
MODEL_VARIANTS = ("pxm_use", "pxm")
DEVICE_VALUES = ("auto", "gpu", "cpu")
POCKET_CRITERIA = ("center_of_mass", "min")
PART1_PERTURBATIONS = ("fixed", "free", "small")
DOCK_NOISE_MODES = ("free", "flexible")
MOL_SIZE_STRATEGIES = ("mol_atoms_based", "pocket_atoms_based")

# 与 PocketXMol 源码 configs/sample/examples 保持一致的先验/调度常量。
NODE_PRIOR_PROBS = [3, 2, 2, 2, 1, 1, 1, 0.3, 0.3, 0.3, 0.3, 13.2]
SC_NODE_PRIOR_PROBS = [75, 10, 13, 0, 0, 0.3, 0, 0, 0, 0, 0, 98]

# 上游各模式的官方默认值（仅当用户显式填非默认值时覆盖，保证「所见即所得」且不
# 意外把模式语义冲掉）。
OFFICIAL_BB_LEVEL_MIN = {"pep_invfold_bbflex": 0.95, "pep_opt": 0.8}
OFFICIAL_SC_LEVEL_MIN = {"pep_opt": 0.2}
OFFICIAL_DENOVO_AR_PART1_LEVEL_MIN = 0.6
OFFICIAL_REDESIGN_PART1_LEVEL_MIN = 0.8
OFFICIAL_SMALLMOL_OPTIMIZE_NUM_STEPS = 50
OFFICIAL_SMALLMOL_OPTIMIZE_INIT_STEP = 0.5
OFFICIAL_PEPTIDE_OPT_NUM_STEPS = 30
OFFICIAL_PEPTIDE_OPT_INIT_STEP = 0.3

CHECKPOINT_RELPATHS = {
    "pxm_use": "data/trained_models/pxm_use/checkpoints/pocketxmol.ckpt",
    "pxm": "data/trained_models/pxm/checkpoints/pocketxmol.ckpt",
}
TUNED_RANKER_CHECKPOINT_RELPATH = (
    "data/trained_models/tuned_ranker/checkpoints/tuned_ranker.ckpt"
)

BACKBONE_ATOM_NAMES = {"CA", "C", "N", "O"}
STANDARD_AA_NAMES = {
    "ALA",
    "ARG",
    "ASN",
    "ASP",
    "CYS",
    "GLN",
    "GLU",
    "GLY",
    "HIS",
    "ILE",
    "LEU",
    "LYS",
    "MET",
    "PHE",
    "PRO",
    "SER",
    "THR",
    "TRP",
    "TYR",
    "VAL",
}


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="PocketXMol platform adapter")
    subparsers = parser.add_subparsers(dest="command", required=True)

    prepare = subparsers.add_parser("prepare")
    prepare.add_argument("--task-id", required=True)
    prepare.add_argument("--input-dir", required=True)
    prepare.add_argument("--output-dir", required=True)
    prepare.add_argument("--params-json", required=True)
    prepare.add_argument("--work-dir", required=True)
    prepare.add_argument("--env-out", required=True)
    prepare.add_argument("--metadata-out", required=True)
    prepare.add_argument("--device", default="auto")
    prepare.add_argument("--model-root", default="")

    finalize = subparsers.add_parser("finalize")
    finalize.add_argument("--task-id", required=True)
    finalize.add_argument("--output-dir", required=True)
    finalize.add_argument("--metadata-json", required=True)
    finalize.add_argument("--exp-dir", required=True)
    finalize.add_argument("--tuned-csv", default="")
    finalize.add_argument("--robust-dir", default="")
    finalize.add_argument("--start-ts", default="")
    finalize.add_argument("--model-root", default="")

    fail = subparsers.add_parser("fail")
    fail.add_argument("--output-dir", required=True)
    fail.add_argument("--message", required=True)
    fail.add_argument("--code", default="MODEL_EXECUTION_FAILED")
    fail.add_argument("--details", default="")
    fail.add_argument("--start-ts", default="")
    fail.add_argument("--task-family", default="")

    return parser.parse_args()


# --------------------------------------------------------------------------- #
# Request payload helpers
# --------------------------------------------------------------------------- #
def load_payload(path: Path) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("params.json must contain a JSON object")
    return payload


def raw_path(value: Any) -> str:
    if isinstance(value, dict):
        for key in ("path", "file", "filename", "local_path", "name"):
            if value.get(key):
                return str(value[key])
        return ""
    if isinstance(value, list):
        return raw_path(value[0]) if value else ""
    if value is None:
        return ""
    return str(value)


def get_input_files(payload: dict[str, Any]) -> dict[str, Any]:
    input_files = dict(
        payload.get("input_files") if isinstance(payload.get("input_files"), dict) else {}
    )
    # 同时兼容未经 request_to_legacy 桥接的请求 v2（inputs.<slot>.files.<role>）。
    inputs = payload.get("inputs")
    if isinstance(inputs, dict):
        for slot, artifact in inputs.items():
            if not isinstance(artifact, dict):
                continue
            files = artifact.get("files")
            if not isinstance(files, dict):
                continue
            for role, ref in files.items():
                path = raw_path(ref)
                if not path:
                    continue
                input_files.setdefault(str(slot), path)
                input_files.setdefault(f"{slot}.{role}", path)
    return input_files


_ENVELOPE_KEYS = {
    "task_id",
    "task",
    "task_name",
    "params",
    "parameters",
    "inputs",
    "input_files",
    "uploaded_files",
    "files",
    "execution",
    "request_version",
}


def get_params(payload: dict[str, Any]) -> dict[str, Any]:
    params: dict[str, Any] = {}
    raw_parameters = payload.get("parameters")
    if isinstance(raw_parameters, dict):
        if isinstance(raw_parameters.get("params"), dict):
            params.update(raw_parameters["params"])
            extra_files = raw_parameters.get("input_files")
            if isinstance(extra_files, dict):
                payload.setdefault("input_files", {})
                if isinstance(payload["input_files"], dict):
                    for key, value in extra_files.items():
                        payload["input_files"].setdefault(key, value)
        else:
            params.update(raw_parameters)
    if isinstance(payload.get("params"), dict):
        params.update(payload["params"])
    for key, value in payload.items():
        if key not in _ENVELOPE_KEYS:
            params.setdefault(key, value)
    return params


def resolve_model_root(cli_value: str | None) -> Path:
    raw = (
        (cli_value or "").strip()
        or os.environ.get("POCKETXMOL_MODEL_ROOT", "").strip()
        or os.environ.get("MODEL_PACKAGE_ROOT", "").strip()
    )
    return Path(raw).resolve() if raw else MODEL_ROOT


def resolve_input_file(raw: str, input_dir: Path) -> Path | None:
    text = raw.strip()
    if not text:
        return None
    candidate = Path(text)
    search: list[Path]
    if candidate.is_absolute():
        search = [candidate, input_dir / candidate.name]
    else:
        search = [
            input_dir / candidate,
            input_dir / candidate.name,
            input_dir.parent / candidate,
            MODEL_ROOT / candidate,
        ]
    for item in search:
        if item.is_file():
            return item.resolve()
    return None


def resolve_named_file(
    input_files: dict[str, Any],
    keys: tuple[str, ...],
    input_dir: Path,
) -> Path | None:
    for key in keys:
        found = resolve_input_file(raw_path(input_files.get(key)), input_dir)
        if found is not None:
            return found
    return None


def _fallback_input_file(
    input_dir: Path,
    pattern: str,
    *,
    include_keywords: tuple[str, ...],
    exclude_keywords: tuple[str, ...] = (),
    exact_only: bool = False,
) -> Path | None:
    candidates = sorted(p for p in input_dir.rglob(pattern) if p.is_file())
    if exclude_keywords:
        candidates = [
            p
            for p in candidates
            if not any(word in p.name.lower() for word in exclude_keywords)
        ]
    if include_keywords:
        matched = [
            p
            for p in candidates
            if any(word in p.name.lower() for word in include_keywords)
        ]
        candidates = matched if matched else ([] if exact_only else candidates)
    return candidates[0].resolve() if candidates else None


# --------------------------------------------------------------------------- #
# Parameter helpers
# --------------------------------------------------------------------------- #
def _parse_bool(value: Any, key: str, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"{key} must be a boolean, got {value!r}")


def int_param(
    params: dict[str, Any],
    key: str,
    default: int,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int:
    value = params.get(key)
    result = default if value in (None, "") else int(value)
    if minimum is not None and result < minimum:
        raise ValueError(f"{key} must be >= {minimum}, got {result}")
    if maximum is not None and result > maximum:
        raise ValueError(f"{key} must be <= {maximum}, got {result}")
    return result


def float_param(
    params: dict[str, Any],
    key: str,
    default: float,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float:
    value = params.get(key)
    if value in (None, ""):
        result = float(default)
    else:
        result = float(value)
    if math.isnan(result) or math.isinf(result):
        raise ValueError(f"{key} must be a finite number, got {value!r}")
    if minimum is not None and result < minimum:
        raise ValueError(f"{key} must be >= {minimum}, got {result}")
    if maximum is not None and result > maximum:
        raise ValueError(f"{key} must be <= {maximum}, got {result}")
    return result


def str_param(params: dict[str, Any], key: str, default: str = "") -> str:
    value = params.get(key)
    if value is None:
        return default
    return str(value).strip()


def enum_param(
    params: dict[str, Any],
    key: str,
    options: tuple[str, ...],
    default: str,
) -> str:
    value = str_param(params, key, default).lower()
    if value not in options:
        raise ValueError(f"{key} must be one of {list(options)}, got {value!r}")
    return value


def parse_center(params: dict[str, Any]) -> list[float] | None:
    keys = ("center_x", "center_y", "center_z")
    present = [key for key in keys if params.get(key) not in (None, "")]
    if not present:
        return None
    if len(present) != len(keys):
        raise ValueError("center_x, center_y, center_z must be provided together")
    values = [float(params[key]) for key in keys]
    if any(math.isnan(v) or math.isinf(v) for v in values):
        raise ValueError("center coordinates must be finite numbers")
    return values


def parse_index_list(raw: Any, key: str) -> list[int]:
    """Parse ``0,1,8-9`` (commas/spaces, optional inclusive ranges) to int list."""
    if raw in (None, "", []):
        return []
    if isinstance(raw, (list, tuple)):
        values: list[int] = []
        for item in raw:
            values.extend(parse_index_list(item, key))
        return values
    text = str(raw).strip()
    if not text:
        return []
    tokens = [token for token in re.split(r"[,;\s]+", text) if token]
    result: list[int] = []
    for token in tokens:
        match = re.fullmatch(r"(\d+)\s*-\s*(\d+)", token)
        if match:
            start, end = int(match.group(1)), int(match.group(2))
            if end < start:
                raise ValueError(f"{key} range {token!r} is descending")
            result.extend(range(start, end + 1))
        else:
            try:
                value = int(token)
            except ValueError as exc:
                raise ValueError(f"{key} must contain integer indices, got {token!r}") from exc
            result.append(value)
    if any(index < 0 for index in result):
        raise ValueError(f"{key} indices must be >= 0")
    return result


def parse_index_groups(raw: Any, key: str) -> list[list[int]]:
    """Parse ``0-6;23-37`` (semicolon-separated groups) into ``[[0..6], [23..37]]``."""
    if raw in (None, "", []):
        return []
    if isinstance(raw, (list, tuple)):
        if all(isinstance(item, (list, tuple)) for item in raw):
            groups = [parse_index_list(item, key) for item in raw]
        else:
            groups = [parse_index_list(raw, key)]
        groups = [group for group in groups if group]
        return groups
    text = str(raw).strip()
    if not text:
        return []
    groups = []
    for chunk in text.split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        values = parse_index_list(chunk, key)
        if values:
            groups.append(values)
    return groups


def parse_atom_space_constraints(raw: Any, key: str) -> list[dict[str, Any]] | None:
    if raw in (None, "", []):
        return None
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{key} must be a valid JSON array") from exc
    else:
        data = raw
    if not isinstance(data, list):
        raise ValueError(f"{key} must be a JSON array of objects")
    items: list[dict[str, Any]] = []
    allowed = {"atom", "coord", "radius"}
    for index, entry in enumerate(data):
        if not isinstance(entry, dict):
            raise ValueError(f"{key}[{index}] must be an object")
        unknown = set(entry) - allowed
        if unknown:
            raise ValueError(f"{key}[{index}] has unsupported keys: {sorted(unknown)}")
        if "atom" not in entry or "radius" not in entry:
            raise ValueError(f"{key}[{index}] requires atom and radius")
        atom = int(entry["atom"])
        if atom < 0:
            raise ValueError(f"{key}[{index}].atom must be >= 0")
        radius = float(entry["radius"])
        if radius <= 0 or math.isnan(radius) or math.isinf(radius):
            raise ValueError(f"{key}[{index}].radius must be a positive number")
        item: dict[str, Any] = {"atom": atom}
        if entry.get("coord") is not None:
            coord = entry["coord"]
            if not isinstance(coord, (list, tuple)) or len(coord) != 3:
                raise ValueError(f"{key}[{index}].coord must be [x, y, z]")
            coords = [float(value) for value in coord]
            if any(math.isnan(v) or math.isinf(v) for v in coords):
                raise ValueError(f"{key}[{index}].coord must be finite numbers")
            item["coord"] = coords
        item["radius"] = radius
        items.append(item)
    return items or None


# --------------------------------------------------------------------------- #
# Task family / input resolution
# --------------------------------------------------------------------------- #
def resolve_task_family(
    params: dict[str, Any],
    payload: dict[str, Any],
    input_files: dict[str, Any],
) -> str:
    env_value = os.environ.get(DEFAULT_TASK_FAMILY_ENV, "").strip().lower()
    if env_value:
        if env_value in {"peptide", "pep"}:
            return "peptide"
        if env_value in {"smallmol", "small_mol", "small-molecule", "small_molecule"}:
            return "smallmol"
        raise ValueError(f"{DEFAULT_TASK_FAMILY_ENV} must be peptide or smallmol, got {env_value!r}")

    has_peptide_mode = params.get("peptide_mode") not in (None, "")
    has_generation_mode = params.get("generation_mode") not in (None, "")
    task = payload.get("task") if isinstance(payload.get("task"), dict) else {}
    slug = str(task.get("tool_slug") or payload.get("tool_slug") or "")
    if has_peptide_mode and not has_generation_mode:
        return "peptide"
    if has_generation_mode and not has_peptide_mode:
        return "smallmol"
    if "pocketxmol-peptide-design" in slug or "peptide" in slug:
        return "peptide"
    if "peptide_pdb" in input_files:
        return "peptide"
    return "smallmol"


def resolve_device(requested: str) -> str:
    value = str(requested or "auto").strip().lower()
    if value == "cpu":
        return "cpu"
    if value in {"", "auto"}:
        try:
            import torch

            return "cuda:0" if torch.cuda.is_available() else "cpu"
        except Exception:  # noqa: BLE001
            return "cpu"
    if value in {"gpu", "cuda", "cuda:0"}:
        return "cuda:0"
    if value.startswith("cuda:") and value.split(":", 1)[1].isdigit():
        return value
    raise ValueError(f"unsupported device: {requested!r}")


def _ensure_extract_reference(path: Path, work_dir: Path) -> Path:
    """``extract_pocket`` 只认 ``.sdf`` / ``.pdb``；其它格式转 SDF。"""
    suffix = path.suffix.lower()
    if suffix in {".sdf", ".pdb"}:
        return path
    from rdkit import Chem

    if suffix == ".mol2":
        mol = Chem.MolFromMol2File(str(path), sanitize=False, removeHs=False)
    else:
        mol = Chem.MolFromMolFile(str(path), sanitize=False, removeHs=False)
    if mol is None:
        raise ValueError(f"Unable to parse reference ligand file: {path}")
    dest = work_dir / f"{path.stem}.reference.sdf"
    writer = Chem.SDWriter(str(dest))
    writer.write(mol)
    writer.close()
    return dest


def _convert_ligand_to_sdf(path: Path, work_dir: Path) -> Path:
    if path.suffix.lower() in {".sdf"}:
        return path
    from rdkit import Chem

    suffix = path.suffix.lower()
    if suffix in {".pdb", ".ent"}:
        mol = Chem.MolFromPDBFile(str(path), sanitize=False, removeHs=False)
    elif suffix == ".mol2":
        mol = Chem.MolFromMol2File(str(path), sanitize=False, removeHs=False)
    else:
        mol = Chem.MolFromMolFile(str(path), sanitize=False, removeHs=False)
    if mol is None:
        raise ValueError(f"Unable to parse ligand structure file: {path}")
    dest = work_dir / f"{path.stem}.converted.sdf"
    writer = Chem.SDWriter(str(dest))
    writer.write(mol)
    writer.close()
    return dest


def _convert_peptide_to_pdb(path: Path, work_dir: Path) -> Path:
    if path.suffix.lower() == ".pdb":
        return path
    from rdkit import Chem

    suffix = path.suffix.lower()
    if suffix == ".mol2":
        mol = Chem.MolFromMol2File(str(path), sanitize=False, removeHs=False)
    elif suffix in {".sdf", ".mol"}:
        mol = Chem.MolFromMolFile(str(path), sanitize=False, removeHs=False)
    else:
        mol = Chem.MolFromPDBFile(str(path), sanitize=False, removeHs=False)
    if mol is None:
        raise ValueError(f"Unable to parse peptide structure file: {path}")
    dest = work_dir / f"{path.stem}.converted.pdb"
    Chem.MolToPDBFile(mol, str(dest))
    return dest


def heavy_atom_components(path: Path) -> tuple[list[list[int]], int]:
    """返回第一条 SDF 记录（去掉显式氢后）的连通分量原子索引与重原子数。"""
    from rdkit import Chem

    if path.suffix.lower() in {".sdf", ".sd"}:
        supplier = Chem.SDMolSupplier(str(path), sanitize=False, removeHs=False)
        mol = next(iter(supplier), None)
    elif path.suffix.lower() in {".pdb", ".ent"}:
        mol = Chem.MolFromPDBFile(str(path), sanitize=False, removeHs=False)
    elif path.suffix.lower() == ".mol2":
        mol = Chem.MolFromMol2File(str(path), sanitize=False, removeHs=False)
    else:
        mol = Chem.MolFromMolFile(str(path), sanitize=False, removeHs=False)
    if mol is None:
        raise ValueError(f"Unable to parse the first molecule record: {path}")
    try:
        mol = Chem.RemoveAllHs(mol, sanitize=False)
    except TypeError:  # pragma: no cover - 旧版 RDKit 无 sanitize 关键字
        mol = Chem.RemoveAllHs(mol)
    frags = Chem.GetMolFrags(mol, sanitizeFrags=False)
    return [list(map(int, frag)) for frag in frags], mol.GetNumAtoms()


def _select_anchor_atom(
    atoms: list[dict[str, Any]],
    res_bb: list[int],
    res_sc: list[int],
) -> list[int]:
    """上游 ``np.concatenate([np.array(atom), int_array])`` 在 ``atom=[]`` 时会把
    索引数组退化成 float64 导致索引报错；这里补一个已由 res_* 选中的锚点原子
    （语义不变，它本来就会被 fix），保证 ``atom`` 是非空整数列表。"""
    bb = set(res_bb)
    sc = set(res_sc)
    for atom in atoms:
        if atom["res_index"] in bb and atom["is_backbone"]:
            return [int(atom["index"])]
    for atom in atoms:
        if atom["res_index"] in sc and not atom["is_backbone"]:
            return [int(atom["index"])]
    for atom in atoms:
        if atom["res_index"] in bb or atom["res_index"] in sc:
            return [int(atom["index"])]
    return []


# --------------------------------------------------------------------------- #
# Protein / peptide PDB parsing (dependency-free)
# --------------------------------------------------------------------------- #
def _pdb_element(atom_name: str, element_field: str) -> str:
    element = element_field.strip().upper()
    if element:
        return element
    letters = re.sub(r"[^A-Za-z]", "", atom_name)
    return letters[:1].upper() if letters else ""


def protein_centroid(pdb_path: Path) -> list[float]:
    coords: list[tuple[float, float, float]] = []
    for line in pdb_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if line[:6].strip() not in {"ATOM", "HETATM"}:
            continue
        element = _pdb_element(line[12:16].strip(), line[76:78])
        if element == "H":
            continue
        try:
            coords.append(
                (float(line[30:38]), float(line[38:46]), float(line[46:54]))
            )
        except ValueError:
            continue
    if not coords:
        raise ValueError(f"No heavy atoms found in protein PDB: {pdb_path}")
    count = float(len(coords))
    return [
        sum(c[0] for c in coords) / count,
        sum(c[1] for c in coords) / count,
        sum(c[2] for c in coords) / count,
    ]


def parse_peptide_pdb_atoms(pdb_path: Path) -> tuple[list[dict[str, Any]], int]:
    """Parse heavy atoms in file order, mirroring ``utils.parser.parse_pdb_peptide``."""
    raw_atoms: list[dict[str, Any]] = []
    residue_ids: set[int] = set()
    for line in pdb_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if line[:6].strip() not in {"ATOM", "HETATM"}:
            continue
        atom_name = line[12:16].strip()
        res_name = line[17:20].strip().upper()
        element = _pdb_element(atom_name, line[76:78])
        if element == "H":
            continue
        try:
            res_seq = int(line[22:26].strip())
            x = float(line[30:38])
            y = float(line[38:46])
            z = float(line[46:54])
        except ValueError:
            continue
        residue_ids.add(res_seq)
        raw_atoms.append(
            {
                "atom_name": atom_name,
                "res_name": res_name,
                "res_seq": res_seq,
                "coord": (x, y, z),
                "is_backbone": (
                    atom_name in BACKBONE_ATOM_NAMES
                    and res_name in STANDARD_AA_NAMES
                ),
            }
        )
    ordered_res = sorted(residue_ids)
    res_map = {res_seq: idx for idx, res_seq in enumerate(ordered_res)}
    atoms: list[dict[str, Any]] = []
    for index, atom in enumerate(raw_atoms):
        atoms.append(
            {
                "index": index,
                "atom_name": atom["atom_name"],
                "res_name": atom["res_name"],
                "res_index": res_map[atom["res_seq"]],
                "is_backbone": atom["is_backbone"],
            }
        )
    return atoms, len(ordered_res)


# --------------------------------------------------------------------------- #
# Config block builders (map 1:1 to upstream YAML)
# --------------------------------------------------------------------------- #
def _step2level() -> dict[str, Any]:
    return {"scale_start": 0.99999, "scale_end": 0.00001, "width": 3}


def _advance_level(min_value: float, max_value: float = 1.0) -> dict[str, Any]:
    return {
        "name": "advance",
        "min": float(min_value),
        "max": float(max_value),
        "step2level": _step2level(),
    }


def _uniform_level(min_value: float, max_value: float = 1.0) -> dict[str, Any]:
    return {
        "name": "uniform",
        "min": float(min_value),
        "max": float(max_value),
    }


def _maskfill_part2_prior() -> dict[str, Any]:
    return {
        "node": {
            "name": "categorical",
            "prior_type": "predefined",
            "prior_probs": list(NODE_PRIOR_PROBS),
        },
        "pos": {
            "name": "allpos",
            "pos": {"name": "gaussian_simple", "sigma_max": 1},
        },
        "edge": {"name": "categorical", "prior_type": "tomask_half"},
    }


def _maskfill_part1_prior(part1_pert: str, part1_from_prior: bool) -> dict[str, Any]:
    if part1_pert == "small":
        return {
            "from_prior": False,
            "node": {
                "name": "categorical",
                "prior_type": "predefined",
                "prior_probs": list(NODE_PRIOR_PROBS),
            },
            "pos": {
                "name": "allpos",
                "pos": {"name": "gaussian_simple", "sigma_max": 1},
            },
            "edge": {"name": "categorical", "prior_type": "tomask_half"},
        }
    prior: dict[str, Any] = {}
    if part1_pert == "free":
        prior["from_prior"] = bool(part1_from_prior)
    prior.update(
        {
            "pos_only": True,
            "pos": {
                "name": "allpos",
                "pos": {"name": "gaussian_simple", "sigma_max": 1},
                "translation": {
                    "name": "translation",
                    "ve": False,
                    "mean": 0,
                    "std": 1,
                },
                "rotation": {"name": "rotation", "sigma_max": 0.0002},
                "torsional": {"name": "torsional", "sigma_max": 0.2},
            },
        }
    )
    return prior


def build_maskfill_noise(
    *,
    num_steps: int,
    init_step: float,
    part1_pert: str,
    part1_from_prior: bool,
    part1_level_min: float,
) -> dict[str, Any]:
    return {
        "name": "maskfill",
        "num_steps": int(num_steps),
        "init_step": float(init_step),
        "prior": {
            "part1": _maskfill_part1_prior(part1_pert, part1_from_prior),
            "part2": _maskfill_part2_prior(),
        },
        "level": {
            "part1": _advance_level(part1_level_min, 1.0),
            "part2": _advance_level(0.0, 1.0),
        },
    }


def build_denovo_ar_noise(
    *,
    num_steps: int,
    init_step: float,
    ar_r: int,
    ar_threshold_node: float,
    ar_threshold_pos: float,
    ar_threshold_bond: float,
    ar_max_step: int,
    part1_level_min: float,
) -> dict[str, Any]:
    return {
        "name": "maskfill",
        "num_steps": int(num_steps),
        "init_step": float(init_step),
        "ar_config": {
            "strategy": "refine",
            "r": int(ar_r),
            "threshold_node": float(ar_threshold_node),
            "threshold_pos": float(ar_threshold_pos),
            "threshold_bond": float(ar_threshold_bond),
            "max_ar_step": int(ar_max_step),
            "change_init_step": 1,
        },
        "prior": {"part1": "from_train", "part2": "from_train"},
        "level": {
            "part1": _uniform_level(part1_level_min, 1.0),
            "part2": _advance_level(0.0, 1.0),
        },
    }


def build_sbdd_noise(*, num_steps: int, init_step: float) -> dict[str, Any]:
    return {
        "name": "sbdd",
        "num_steps": int(num_steps),
        "init_step": float(init_step),
        "prior": "from_train",
        "level": _advance_level(0.0, 1.0),
    }


def build_dock_noise(
    *,
    num_steps: int,
    init_step: float,
    fix_some: dict[str, Any] | None,
    atom_space: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    noise: dict[str, Any] = {
        "name": "dock",
        "num_steps": int(num_steps),
        "init_step": float(init_step),
        "prior": "from_train",
        "level": _advance_level(0.0, 1.0),
    }
    if fix_some:
        noise["pre_process"] = "fix_some"
    if atom_space:
        noise["post_process"] = {"name": "know_some", "atom_space": atom_space}
    return noise


def _peptide_bb_prior() -> dict[str, Any]:
    return {
        "from_prior": False,
        "pos_only": True,
        "pos": {
            "name": "allpos",
            "pos": {"name": "gaussian_simple", "sigma_max": 3},
        },
    }


def _peptide_sc_prior(*, include_from_prior: bool) -> dict[str, Any]:
    prior: dict[str, Any] = {}
    if include_from_prior:
        prior["from_prior"] = False
    prior.update(
        {
            "node": {
                "name": "categorical",
                "prior_type": "predefined",
                "prior_probs": list(SC_NODE_PRIOR_PROBS),
            },
            "pos": {
                "name": "allpos",
                "pos": {"name": "gaussian_simple", "sigma_max": 3},
            },
            "edge": {"name": "categorical", "prior_type": "tomask_half"},
        }
    )
    return prior


def build_pepdesign_noise(
    *,
    mode: str,
    num_steps: int,
    init_step: float,
    bb_level_min: float,
    sc_level_min: float,
) -> dict[str, Any]:
    if mode == "pep_invfold_bbflex":
        prior: Any = {
            "bb": _peptide_bb_prior(),
            "sc": _peptide_sc_prior(include_from_prior=False),
        }
    elif mode == "pep_opt":
        prior = {
            "bb": _peptide_bb_prior(),
            "sc": _peptide_sc_prior(include_from_prior=True),
        }
    else:
        prior = {"bb": "from_train", "sc": "from_train"}
    return {
        "name": "pepdesign",
        "num_steps": int(num_steps),
        "init_step": float(init_step),
        "prior": prior,
        "level": {
            "bb": _advance_level(bb_level_min, 1.0),
            "sc": _advance_level(sc_level_min, 1.0),
        },
    }


def build_variable_mol_size(
    *,
    strategy: str,
    mean: float,
    mean_coef: float,
    std_bias: float,
    min_atoms: int,
    not_remove: list[int],
) -> dict[str, Any]:
    block: dict[str, Any] = {
        "name": "variable_mol_size",
        "num_atoms_distri": {
            "strategy": strategy,
            "mean": {"coef": float(mean_coef), "bias": float(mean)},
            "std": {"coef": 0.0, "bias": float(std_bias)},
            "min": int(min_atoms),
        },
    }
    if not_remove:
        block["not_remove"] = list(not_remove)
    return block


def build_variable_sc_size(
    *,
    mean: float,
    std_coef: float,
    std_bias: float,
    not_remove: list[int],
) -> dict[str, Any]:
    block: dict[str, Any] = {
        "name": "variable_sc_size",
        "applicable_tasks": ["pepdesign"],
        "num_atoms_distri": {
            "mean": float(mean),
            "std": {"coef": float(std_coef), "bias": float(std_bias)},
        },
    }
    if not_remove:
        block["not_remove"] = list(not_remove)
    return block


# --------------------------------------------------------------------------- #
# YAML / JSON / env writers
# --------------------------------------------------------------------------- #
def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def write_yaml(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if yaml is not None:
        text = yaml.safe_dump(
            payload,
            allow_unicode=True,
            sort_keys=False,
            default_flow_style=False,
        )
    else:  # JSON 是合法 YAML 子集；仍可被 yaml.safe_load 读取
        text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8")


def write_shell_env(path: Path, mapping: dict[str, Any]) -> None:
    lines = [f"export {key}={shlex.quote(str(value))}" for key, value in mapping.items()]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# --------------------------------------------------------------------------- #
# prepare
# --------------------------------------------------------------------------- #
def _resolve_mode(family: str, params: dict[str, Any]) -> str:
    if family == "peptide":
        return enum_param(params, "peptide_mode", PEPTIDE_MODES, "pep_denovo")
    return enum_param(params, "generation_mode", SMALLMOL_MODES, "denovo")


def _resolve_num_steps_and_init_step(
    family: str,
    mode: str,
    params: dict[str, Any],
) -> tuple[int, float]:
    has_num_steps = params.get("num_steps") not in (None, "")
    has_init_step = params.get("init_step") not in (None, "")
    if family == "smallmol" and mode == "optimize":
        default_steps = OFFICIAL_SMALLMOL_OPTIMIZE_NUM_STEPS
        default_init = OFFICIAL_SMALLMOL_OPTIMIZE_INIT_STEP
    elif family == "peptide" and mode == "pep_opt":
        default_steps = OFFICIAL_PEPTIDE_OPT_NUM_STEPS
        default_init = OFFICIAL_PEPTIDE_OPT_INIT_STEP
    else:
        default_steps = 100
        default_init = 1.0
    num_steps = int_param(
        params,
        "num_steps",
        default_steps if not has_num_steps else 100,
        10,
        500,
    )
    init_step = float_param(
        params,
        "init_step",
        default_init if not has_init_step else 1.0,
        0.05,
        1.0,
    )
    return num_steps, init_step


def _resolve_pocket_config(
    params: dict[str, Any],
    *,
    protein_pdb: Path,
    pocket_pdb: Path | None,
    ref_ligand: Path | None,
    input_ligand_reference: Path | None,
    radius: float,
    criterion: str,
    work_dir: Path,
) -> tuple[dict[str, Any], dict[str, Any], str]:
    pocket_args: dict[str, Any] = {"radius": float(radius), "criterion": criterion}
    center = parse_center(params)
    featurizer_center: list[float] | None = None
    if ref_ligand is not None:
        ref_path = _ensure_extract_reference(ref_ligand, work_dir)
        pocket_args["ref_ligand_path"] = str(ref_path)
        reference_source = "ref_ligand"
    elif pocket_pdb is not None:
        ref_path = _ensure_extract_reference(pocket_pdb, work_dir)
        pocket_args["ref_ligand_path"] = str(ref_path)
        reference_source = "pocket"
    elif center is not None:
        pocket_args["pocket_coord"] = [float(value) for value in center]
        reference_source = "center"
    elif input_ligand_reference is not None and input_ligand_reference.suffix.lower() in {
        ".sdf",
        ".pdb",
    }:
        # 库内 get_input_data 会自动回退到 input_ligand 作为参考。
        reference_source = "input_ligand_fallback"
    else:
        centroid = protein_centroid(protein_pdb)
        pocket_args["pocket_coord"] = centroid
        reference_source = "protein_centroid"
        if center is None:
            featurizer_center = centroid
    if center is not None:
        featurizer_center = [float(value) for value in center]

    transform_overrides: dict[str, Any] = {}
    if _parse_bool(
        params.get("use_mol_as_pocket_center"),
        "use_mol_as_pocket_center",
        False,
    ):
        transform_overrides["featurizer"] = {"mol_as_pocket_center": True}
    if featurizer_center is not None:
        transform_overrides["featurizer_pocket"] = {"center": list(featurizer_center)}
    return pocket_args, transform_overrides, reference_source


def _resolve_smallmol_partition(
    *,
    mode: str,
    fragment_sdf: Path | None,
    params: dict[str, Any],
) -> tuple[list[list[int]], list[int], list[list[int]], str]:
    """Return (part1_groups, not_remove, anchor_groups, source)."""
    explicit_groups = parse_index_groups(
        params.get("part1_atom_groups"), "part1_atom_groups"
    )
    anchor_groups = parse_index_groups(
        params.get("anchor_atom_groups"), "anchor_atom_groups"
    )

    needs_partition = mode in {"fragment", "linking"} or (
        mode == "optimize" and bool(explicit_groups)
    )
    if not needs_partition:
        if anchor_groups:
            raise ValueError(
                f"anchor_atom_groups is only supported for fragment/linking/partial optimize, not {mode}"
            )
        return [], [], [], "none"

    if fragment_sdf is None:
        raise ValueError(f"generation_mode={mode!r} requires fragment_sdf input")
    components, atom_count = heavy_atom_components(fragment_sdf)

    if explicit_groups:
        groups = explicit_groups
        groups_source = "params"
    elif mode in {"fragment", "linking"}:
        groups = components
        groups_source = "sdf_components"
    else:  # optimize partial 已在外部判定 explicit_groups 为空时走 full optimize
        groups = []
        groups_source = "params"

    if not groups:
        raise ValueError(f"generation_mode={mode!r} requires at least one part1 atom group")

    flat = [index for group in groups for index in group]
    if any(index < 0 or index >= atom_count for index in flat):
        raise ValueError(
            f"part1_atom_groups out of range: molecule has {atom_count} heavy atoms"
        )
    if len(set(flat)) != len(flat):
        raise ValueError("part1_atom_groups contains duplicate atom indices")

    if mode == "linking":
        if explicit_groups:
            if len(groups) < 2:
                raise ValueError("linking mode requires at least 2 explicit fragment groups")
        elif len(components) < 2:
            raise ValueError(
                "linking 模式要求输入 SDF 有至少 2 个不连通片段，"
                f"当前检测到 {len(components)} 个"
            )

    if anchor_groups:
        anchors = [index for group in anchor_groups for index in group]
        if any(index < 0 or index >= atom_count for index in anchors):
            raise ValueError(
                f"anchor_atom_groups out of range: molecule has {atom_count} heavy atoms"
            )
        if any(index not in set(flat) for index in anchors):
            raise ValueError("anchor_atom_groups must reference atoms inside part1 groups")

    return groups, sorted(flat), anchor_groups, groups_source


def _build_smallmol_config(
    *,
    task_id: str,
    params: dict[str, Any],
    mode: str,
    protein_pdb: Path,
    pocket_pdb: Path | None,
    ref_ligand: Path | None,
    fragment_input: Path | None,
    work_dir: Path,
    input_dir: Path,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return (task_config, metadata)."""
    n_samples = int_param(params, "n_samples", 10, 1, 500)
    batch_size = int_param(params, "batch_size", 10, 1, 100)
    effective_batch_size = min(batch_size, n_samples)
    num_steps, init_step = _resolve_num_steps_and_init_step("smallmol", mode, params)
    seed = int_param(params, "seed", 2024, 0)
    pocket_radius = float_param(params, "pocket_radius", 15.0, 5.0, 30.0)
    pocket_criterion = enum_param(
        params, "pocket_criterion", POCKET_CRITERIA, "center_of_mass"
    )
    save_traj_prob = float_param(params, "save_traj_prob", 0.0, 0.0, 1.0)
    run_tuned_ranker = _parse_bool(
        params.get("run_tuned_ranker"), "run_tuned_ranker", False
    )
    ligand_smiles = str_param(params, "ligand_smiles", "")
    dock_noise_mode = enum_param(
        params, "dock_noise_mode", DOCK_NOISE_MODES, "free"
    )
    fixed_atoms_raw = str_param(params, "fixed_atoms", "")
    atom_space_constraints = parse_atom_space_constraints(
        params.get("atom_space_constraints"), "atom_space_constraints"
    )

    fragment_ligand: Path | None = None
    if fragment_input is not None:
        suffix = fragment_input.suffix.lower()
        if suffix not in {".sdf", ".mol", ".mol2", ".pdb"}:
            raise ValueError(
                "fragment_sdf only supports .sdf/.mol/.mol2/.pdb, "
                f"got {fragment_input.name}"
            )
        fragment_ligand = (
            fragment_input
            if suffix in {".sdf", ".pdb"}
            else _convert_ligand_to_sdf(fragment_input, work_dir)
        )

    input_ligand: str | Path | None = fragment_ligand
    input_ligand_source = "file"
    if mode == "denovo":
        input_ligand = None
        input_ligand_source = "none"
        if ligand_smiles:
            raise ValueError("ligand_smiles is only supported for dock mode")
        if fixed_atoms_raw or atom_space_constraints:
            raise ValueError(
                "fixed_atoms / atom_space_constraints are only supported for dock mode"
            )
    elif mode in {"fragment", "linking", "optimize"}:
        if fragment_ligand is None:
            raise ValueError(f"generation_mode={mode!r} requires fragment_sdf input")
        if ligand_smiles:
            raise ValueError("ligand_smiles is only supported for dock mode")
        if fixed_atoms_raw or atom_space_constraints:
            raise ValueError(
                "fixed_atoms / atom_space_constraints are only supported for dock mode"
            )
    elif mode == "dock":
        if fragment_ligand is not None and ligand_smiles:
            raise ValueError(
                "dock mode accepts either fragment_sdf or ligand_smiles, not both"
            )
        if fragment_ligand is None:
            if not ligand_smiles:
                raise ValueError("dock mode requires fragment_sdf input or ligand_smiles")
            input_ligand = ligand_smiles
            input_ligand_source = "smiles"
    else:  # pragma: no cover - enum 已校验
        raise ValueError(f"unsupported generation_mode: {mode}")

    pocket_args, transform_overrides, reference_source = _resolve_pocket_config(
        params,
        protein_pdb=protein_pdb,
        pocket_pdb=pocket_pdb,
        ref_ligand=ref_ligand,
        input_ligand_reference=fragment_ligand,
        radius=pocket_radius,
        criterion=pocket_criterion,
        work_dir=work_dir,
    )

    part1_groups: list[list[int]] = []
    not_remove: list[int] = []
    anchor_groups: list[list[int]] = []
    partition_source = "none"
    if mode in {"fragment", "linking", "optimize"}:
        part1_groups, not_remove, anchor_groups, partition_source = (
            _resolve_smallmol_partition(
                mode=mode, fragment_sdf=fragment_ligand, params=params
            )
        )
    else:
        part1_groups = []

    transforms: dict[str, Any] = dict(transform_overrides)
    variable_mol_size = build_variable_mol_size(
        strategy=enum_param(
            params, "mol_size_strategy", MOL_SIZE_STRATEGIES, "mol_atoms_based"
        ),
        mean=float_param(params, "mol_size_mean", 28.0, 5.0, 120.0),
        mean_coef=float_param(params, "mol_size_mean_coef", 0.0, 0.0, 2.0),
        std_bias=float_param(params, "mol_size_std", 2.0, 0.0, 30.0),
        min_atoms=int_param(params, "mol_size_min", 5, 2, 100),
        not_remove=not_remove,
    )
    # dock 模式原子数固定为输入配体，不使用 variable_mol_size。
    if mode != "dock":
        transforms["variable_mol_size"] = variable_mol_size

    part1_pert_param = enum_param(
        params, "part1_pert", PART1_PERTURBATIONS, "fixed"
    )
    part1_from_prior = _parse_bool(
        params.get("part1_from_prior"), "part1_from_prior", False
    )
    part1_level_min_param = float_param(
        params, "part1_level_min", 0.0, 0.0, 1.0
    )

    extra_metadata: dict[str, Any] = {}
    if mode == "denovo":
        sbdd_strategy = enum_param(params, "sbdd_strategy", SBDD_STRATEGIES, "ar")
        if sbdd_strategy == "ar":
            # 上游 ar refine 只支持 small/free；默认 fixed 时按官方示例 small 执行。
            ar_part1_pert = (
                part1_pert_param if part1_pert_param in {"small", "free"} else "small"
            )
            if part1_level_min_param > 0.0:
                part1_level_min = part1_level_min_param
            else:
                part1_level_min = OFFICIAL_DENOVO_AR_PART1_LEVEL_MIN
            ar_r = int_param(params, "ar_r", 3, 1, 10)
            ar_threshold_node = float_param(
                params, "ar_threshold_node", 0.98, 0.5, 1.0
            )
            ar_threshold_pos = float_param(
                params, "ar_threshold_pos", 0.91, 0.5, 1.0
            )
            ar_threshold_bond = float_param(
                params, "ar_threshold_bond", 0.98, 0.5, 1.0
            )
            ar_max_step = int_param(params, "ar_max_step", 10, 1, 30)
            task = {
                "name": "sbdd",
                "transform": {"name": "ar", "part1_pert": ar_part1_pert},
            }
            noise = build_denovo_ar_noise(
                num_steps=num_steps,
                init_step=init_step,
                ar_r=ar_r,
                ar_threshold_node=ar_threshold_node,
                ar_threshold_pos=ar_threshold_pos,
                ar_threshold_bond=ar_threshold_bond,
                ar_max_step=ar_max_step,
                part1_level_min=part1_level_min,
            )
            extra_metadata.update(
                {
                    "sbdd_strategy": "ar",
                    "effective_part1_pert": ar_part1_pert,
                    "ar_r": ar_r,
                    "ar_threshold_node": ar_threshold_node,
                    "ar_threshold_pos": ar_threshold_pos,
                    "ar_threshold_bond": ar_threshold_bond,
                    "ar_max_step": ar_max_step,
                    "part1_level_min": part1_level_min,
                }
            )
        else:
            task = {"name": "sbdd", "transform": {"name": "sbdd"}}
            noise = build_sbdd_noise(num_steps=num_steps, init_step=init_step)
            extra_metadata.update({"sbdd_strategy": "simple"})
    elif mode in {"fragment", "linking"} or (
        mode == "optimize" and bool(part1_groups)
    ):
        if mode == "optimize":
            extra_metadata["optimize_variant"] = "partial"
        if part1_pert_param == "small":
            official_min = OFFICIAL_REDESIGN_PART1_LEVEL_MIN
        else:
            official_min = 0.0
        part1_level_min = (
            part1_level_min_param if part1_level_min_param > 0.0 else official_min
        )
        preset_partition: dict[str, Any] = {"grouped_node_p1": part1_groups}
        settings: dict[str, Any] = {
            "part1_pert": {part1_pert_param: 1},
            "known_anchor": {"all": 1} if anchor_groups else {"none": 1},
        }
        if anchor_groups:
            preset_partition["grouped_anchor_p1"] = anchor_groups
        task = {
            "name": "maskfill",
            "transform": {
                "name": "maskfill",
                "preset_partition": preset_partition,
                "settings": settings,
            },
        }
        noise = build_maskfill_noise(
            num_steps=num_steps,
            init_step=init_step,
            part1_pert=part1_pert_param,
            part1_from_prior=part1_from_prior,
            part1_level_min=part1_level_min,
        )
        extra_metadata.update(
            {
                "part1_pert": part1_pert_param,
                "part1_from_prior": part1_from_prior,
                "part1_level_min": part1_level_min,
                "part1_groups": part1_groups,
                "part1_atoms": not_remove,
                "anchor_groups": anchor_groups,
                "partition_source": partition_source,
            }
        )
    elif mode == "optimize":
        extra_metadata["optimize_variant"] = "full"
        task = {"name": "sbdd", "transform": {"name": "sbdd"}}
        noise = build_sbdd_noise(num_steps=num_steps, init_step=init_step)
    elif mode == "dock":
        if mode != "dock" and (fixed_atoms_raw or atom_space_constraints):
            raise ValueError("fixed_atoms / atom_space_constraints only for dock")
        fixed_atoms = parse_index_list(fixed_atoms_raw, "fixed_atoms")
        fix_some = {"atom": fixed_atoms} if fixed_atoms else None
        settings = {"free": 0, "flexible": 0}
        settings[dock_noise_mode] = 1
        transform: dict[str, Any] = {"name": "dock", "settings": settings}
        if fix_some:
            transform["fix_some"] = fix_some
        task = {"name": "dock", "transform": transform}
        noise = build_dock_noise(
            num_steps=num_steps,
            init_step=init_step,
            fix_some=fix_some,
            atom_space=atom_space_constraints,
        )
        extra_metadata.update(
            {
                "dock_noise_mode": dock_noise_mode,
                "fixed_atoms": fixed_atoms,
                "atom_space_constraints": atom_space_constraints,
                "input_ligand_source": input_ligand_source,
            }
        )
    else:  # pragma: no cover
        raise ValueError(f"unsupported generation_mode: {mode}")

    data: dict[str, Any] = {
        "protein_path": str(protein_pdb),
        "is_pep": False,
        "pocket_args": pocket_args,
        "pocmol_args": {"data_id": f"pocketxmol_{task_id}", "pdbid": ""},
    }
    if input_ligand is not None:
        data["input_ligand"] = str(input_ligand)

    task_config: dict[str, Any] = {
        "sample": {
            "seed": seed,
            "batch_size": effective_batch_size,
            "num_mols": n_samples,
            "save_traj_prob": save_traj_prob,
        },
        "data": data,
        "transforms": transforms,
        "task": task,
        "noise": noise,
    }
    metadata: dict[str, Any] = {
        "task_family": "smallmol",
        "mode": mode,
        "generation_mode": mode,
        "input_ligand_source": input_ligand_source,
        "reference_source": reference_source,
        "fragment_ligand": str(fragment_ligand) if fragment_ligand else "",
        "ligand_smiles": ligand_smiles,
        "n_samples": n_samples,
        "batch_size": batch_size,
        "effective_batch_size": effective_batch_size,
        "num_steps": num_steps,
        "init_step": init_step,
        "seed": seed,
        "pocket_radius": pocket_radius,
        "pocket_criterion": pocket_criterion,
        "save_traj_prob": save_traj_prob,
        "run_tuned_ranker": run_tuned_ranker,
        "use_mol_as_pocket_center": bool(
            (transforms.get("featurizer") or {}).get("mol_as_pocket_center", False)
        ),
        "pocket_args": pocket_args,
        **extra_metadata,
    }
    return task_config, metadata


def _build_peptide_config(
    *,
    task_id: str,
    params: dict[str, Any],
    mode: str,
    protein_pdb: Path,
    pocket_pdb: Path | None,
    ref_ligand: Path | None,
    peptide_input: Path | None,
    work_dir: Path,
) -> tuple[dict[str, Any], dict[str, Any]]:
    n_samples = int_param(params, "n_samples", 10, 1, 500)
    batch_size = int_param(params, "batch_size", 10, 1, 100)
    effective_batch_size = min(batch_size, n_samples)
    num_steps, init_step = _resolve_num_steps_and_init_step("peptide", mode, params)
    seed = int_param(params, "seed", 2024, 0)
    pocket_radius = float_param(params, "pocket_radius", 20.0, 5.0, 30.0)
    pocket_criterion = enum_param(
        params, "pocket_criterion", POCKET_CRITERIA, "center_of_mass"
    )
    save_traj_prob = float_param(params, "save_traj_prob", 0.0, 0.0, 1.0)
    run_tuned_ranker = _parse_bool(
        params.get("run_tuned_ranker"), "run_tuned_ranker", False
    )
    enable_naa_robust_pdb = _parse_bool(
        params.get("enable_naa_robust_pdb"), "enable_naa_robust_pdb", True
    )
    peptide_length = int_param(params, "peptide_length", 10, 3, 30)
    peptide_sequence = str_param(params, "peptide_sequence", "")
    dock_noise_mode = enum_param(
        params, "dock_noise_mode", DOCK_NOISE_MODES, "free"
    )
    atom_space_constraints = parse_atom_space_constraints(
        params.get("atom_space_constraints"), "atom_space_constraints"
    )
    sc_size_mean = float_param(params, "sc_size_mean", 8.0, 1.0, 20.0)
    sc_size_std_coef = float_param(
        params, "sc_size_std_coef", 0.3817, 0.0, 2.0
    )
    sc_size_std_bias = float_param(
        params, "sc_size_std_bias", 1.8727, 0.0, 10.0
    )
    bb_level_min_param = float_param(params, "bb_level_min", 0.0, 0.0, 1.0)
    sc_level_min_param = float_param(params, "sc_level_min", 0.0, 0.0, 1.0)

    fix_pos_res_bb = parse_index_list(
        params.get("fix_pos_res_bb"), "fix_pos_res_bb"
    )
    fix_pos_res_sc = parse_index_list(
        params.get("fix_pos_res_sc"), "fix_pos_res_sc"
    )
    fix_pos_atoms = parse_index_list(params.get("fix_pos_atoms"), "fix_pos_atoms")
    fix_type_res_bb = parse_index_list(
        params.get("fix_type_res_bb"), "fix_type_res_bb"
    )
    fix_type_res_sc = parse_index_list(
        params.get("fix_type_res_sc"), "fix_type_res_sc"
    )
    fix_type_atoms = parse_index_list(
        params.get("fix_type_atoms"), "fix_type_atoms"
    )
    not_remove_override = str_param(params, "not_remove_atoms", "")
    has_fix_pos = bool(fix_pos_res_bb or fix_pos_res_sc or fix_pos_atoms)
    has_fix_type = bool(fix_type_res_bb or fix_type_res_sc or fix_type_atoms)
    has_any_constraint = has_fix_pos or has_fix_type

    resolved_peptide_input: Path | None = None
    if peptide_input is not None:
        resolved_peptide_input = _convert_peptide_to_pdb(peptide_input, work_dir)

    input_ligand_token: str | None = None
    input_ligand_path: Path | None = None
    effective_peptide_length: int | None = None
    input_ligand_source = ""

    if mode == "pep_denovo":
        input_ligand_token = f"peplen_{peptide_length}"
        effective_peptide_length = peptide_length
        input_ligand_source = "peplen"
    elif mode == "pep_cyclic_denovo":
        input_ligand_token = f"cycpeplen_{peptide_length}"
        effective_peptide_length = peptide_length
        input_ligand_source = "cycpeplen"
    elif mode == "pep_dock":
        if peptide_sequence:
            sequence = peptide_sequence.strip().upper()
            if not re.fullmatch(r"[ACDEFGHIKLMNPQRSTVWY]+", sequence):
                raise ValueError(
                    "peptide_sequence must be a single-letter amino-acid sequence"
                )
            input_ligand_token = f"pepseq_{sequence}"
            effective_peptide_length = len(sequence)
            input_ligand_source = "pepseq"
        elif resolved_peptide_input is not None:
            input_ligand_path = resolved_peptide_input
            input_ligand_source = "peptide_pdb"
        else:
            raise ValueError(
                "pep_dock requires peptide_sequence or peptide_pdb input"
            )
    else:
        if resolved_peptide_input is None:
            raise ValueError(f"peptide_mode={mode!r} requires peptide_pdb input")
        input_ligand_path = resolved_peptide_input
        input_ligand_source = "peptide_pdb"

    if input_ligand_path is not None:
        atoms, residue_count = parse_peptide_pdb_atoms(input_ligand_path)
        if residue_count < 1:
            raise ValueError(f"No peptide residues found in PDB: {input_ligand_path}")
        effective_peptide_length = residue_count
        atom_count = len(atoms)
    else:
        atoms, residue_count = [], 0
        atom_count = None

    if has_any_constraint and mode in {"pep_denovo", "pep_cyclic_denovo"}:
        raise ValueError(
            f"{mode} does not support fix_pos_*/fix_type_* constraints; "
            "use pep_constrained with a peptide_pdb input"
        )
    if mode == "pep_constrained" and not has_any_constraint:
        raise ValueError("pep_constrained requires at least one fix_pos_*/fix_type_* constraint")
    if mode == "pep_dock" and has_fix_type:
        raise ValueError("fix_type_* constraints are only supported for pepdesign modes")

    if residue_count:
        for label, values in (
            ("fix_pos_res_bb", fix_pos_res_bb),
            ("fix_pos_res_sc", fix_pos_res_sc),
            ("fix_type_res_bb", fix_type_res_bb),
            ("fix_type_res_sc", fix_type_res_sc),
        ):
            bad = [index for index in values if index >= residue_count]
            if bad:
                raise ValueError(
                    f"{label} out of range: peptide has {residue_count} residues, got {bad}"
                )
    if atom_count is not None:
        for label, values in (
            ("fix_pos_atoms", fix_pos_atoms),
            ("fix_type_atoms", fix_type_atoms),
        ):
            bad = [index for index in values if index >= atom_count]
            if bad:
                raise ValueError(
                    f"{label} out of range: peptide has {atom_count} heavy atoms, got {bad}"
                )

    computed_not_remove: list[int] = []
    if mode not in {"pep_dock", "pep_sc_pack"}:
        if not_remove_override:
            computed_not_remove = parse_index_list(
                not_remove_override, "not_remove_atoms"
            )
            if atom_count is not None:
                bad = [index for index in computed_not_remove if index >= atom_count]
                if bad:
                    raise ValueError(
                        f"not_remove_atoms out of range: peptide has {atom_count} heavy atoms, got {bad}"
                    )
        elif input_ligand_path is not None and has_any_constraint:
            not_remove_set = set(fix_pos_atoms) | set(fix_type_atoms)
            sc_residues = set(fix_pos_res_sc) | set(fix_type_res_sc)
            for atom in atoms:
                if atom["res_index"] in sc_residues and not atom["is_backbone"]:
                    not_remove_set.add(atom["index"])
            computed_not_remove = sorted(not_remove_set)

    pocket_args, transform_overrides, reference_source = _resolve_pocket_config(
        params,
        protein_pdb=protein_pdb,
        pocket_pdb=pocket_pdb,
        ref_ligand=ref_ligand,
        input_ligand_reference=input_ligand_path,
        radius=pocket_radius,
        criterion=pocket_criterion,
        work_dir=work_dir,
    )

    transforms: dict[str, Any] = dict(transform_overrides)
    if mode not in {"pep_sc_pack", "pep_dock"}:
        transforms["variable_sc_size"] = build_variable_sc_size(
            mean=sc_size_mean,
            std_coef=sc_size_std_coef,
            std_bias=sc_size_std_bias,
            not_remove=computed_not_remove,
        )

    official_bb = OFFICIAL_BB_LEVEL_MIN.get(mode, 0.0)
    official_sc = OFFICIAL_SC_LEVEL_MIN.get(mode, 0.0)
    bb_level_min = bb_level_min_param if bb_level_min_param > 0.0 else official_bb
    sc_level_min = sc_level_min_param if sc_level_min_param > 0.0 else official_sc

    fix_pos_atoms_cfg = list(fix_pos_atoms)
    fix_type_atoms_cfg = list(fix_type_atoms)
    if atoms and has_fix_pos and not fix_pos_atoms_cfg:
        fix_pos_atoms_cfg = _select_anchor_atom(atoms, fix_pos_res_bb, fix_pos_res_sc)
    if atoms and has_fix_type and not fix_type_atoms_cfg:
        fix_type_atoms_cfg = _select_anchor_atom(atoms, fix_type_res_bb, fix_type_res_sc)

    extra_metadata: dict[str, Any] = {}
    if mode == "pep_dock":
        settings = {"free": 0, "flexible": 0}
        settings[dock_noise_mode] = 1
        transform: dict[str, Any] = {"name": "dock", "settings": settings}
        fix_some: dict[str, Any] | None = None
        if has_fix_pos:
            fix_some = {}
            if fix_pos_res_bb:
                fix_some["res_bb"] = fix_pos_res_bb
            if fix_pos_res_sc:
                fix_some["res_sc"] = fix_pos_res_sc
            if fix_pos_atoms_cfg:
                fix_some["atom"] = fix_pos_atoms_cfg
            transform["fix_some"] = fix_some
        task = {"name": "dock", "transform": transform}
        noise = build_dock_noise(
            num_steps=num_steps,
            init_step=init_step,
            fix_some=fix_some,
            atom_space=atom_space_constraints,
        )
        extra_metadata.update(
            {
                "dock_noise_mode": dock_noise_mode,
                "fixed_atoms": fix_pos_atoms_cfg,
                "atom_space_constraints": atom_space_constraints,
                "fix_some": fix_some,
            }
        )
    else:
        design_mode = (
            "packing"
            if mode == "pep_sc_pack"
            else "sc"
            if mode == "pep_invfold"
            else "full"
        )
        transform = {
            "name": "pepdesign",
            "settings": {"mode": {design_mode: 1}},
        }
        if has_fix_pos:
            transform["fix_pos"] = {
                "res_bb": fix_pos_res_bb,
                "res_sc": fix_pos_res_sc,
                "atom": fix_pos_atoms_cfg,
            }
        if has_fix_type:
            transform["fix_type_only"] = {
                "res_bb": fix_type_res_bb,
                "res_sc": fix_type_res_sc,
                "atom": fix_type_atoms_cfg,
            }
        task = {"name": "pepdesign", "transform": transform}
        noise = build_pepdesign_noise(
            mode=mode,
            num_steps=num_steps,
            init_step=init_step,
            bb_level_min=bb_level_min,
            sc_level_min=sc_level_min,
        )
        extra_metadata.update(
            {
                "pepdesign_mode": design_mode,
                "bb_level_min": bb_level_min,
                "sc_level_min": sc_level_min,
                "fix_pos": transform.get("fix_pos"),
                "fix_type_only": transform.get("fix_type_only"),
                "not_remove_atoms": computed_not_remove,
            }
        )

    data: dict[str, Any] = {
        "protein_path": str(protein_pdb),
        "is_pep": True,
        "pocket_args": pocket_args,
        "pocmol_args": {"data_id": f"pocketxmol_{task_id}", "pdbid": ""},
    }
    if input_ligand_token is not None:
        data["input_ligand"] = input_ligand_token
    elif input_ligand_path is not None:
        data["input_ligand"] = str(input_ligand_path)

    task_config: dict[str, Any] = {
        "sample": {
            "seed": seed,
            "batch_size": effective_batch_size,
            "num_mols": n_samples,
            "save_traj_prob": save_traj_prob,
        },
        "data": data,
        "transforms": transforms,
        "task": task,
        "noise": noise,
    }
    metadata: dict[str, Any] = {
        "task_family": "peptide",
        "mode": mode,
        "peptide_mode": mode,
        "input_ligand_source": input_ligand_source,
        "reference_source": reference_source,
        "peptide_db": str(input_ligand_path) if input_ligand_path else "",
        "peptide_sequence": peptide_sequence,
        "peptide_length": peptide_length,
        "effective_peptide_length": effective_peptide_length,
        "n_samples": n_samples,
        "batch_size": batch_size,
        "effective_batch_size": effective_batch_size,
        "num_steps": num_steps,
        "init_step": init_step,
        "seed": seed,
        "pocket_radius": pocket_radius,
        "pocket_criterion": pocket_criterion,
        "save_traj_prob": save_traj_prob,
        "run_tuned_ranker": run_tuned_ranker,
        "enable_naa_robust_pdb": enable_naa_robust_pdb,
        "sc_size_mean": sc_size_mean,
        "sc_size_std_coef": sc_size_std_coef,
        "sc_size_std_bias": sc_size_std_bias,
        "use_mol_as_pocket_center": bool(
            (transforms.get("featurizer") or {}).get("mol_as_pocket_center", False)
        ),
        "pocket_args": pocket_args,
        **extra_metadata,
    }
    return task_config, metadata


def cmd_prepare(args: argparse.Namespace) -> int:
    input_dir = Path(args.input_dir).resolve()
    output_dir = Path(args.output_dir).resolve()
    work_dir = Path(args.work_dir).resolve()
    model_root = resolve_model_root(args.model_root)
    work_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "artifacts").mkdir(parents=True, exist_ok=True)

    payload = load_payload(Path(args.params_json).resolve())
    params = get_params(payload)
    input_files = get_input_files(payload)

    protein_pdb = resolve_named_file(
        input_files,
        ("protein_pdb", "receptor_pdb", "pdb_path", "structure_file"),
        input_dir,
    )
    if protein_pdb is None:
        protein_pdb = _fallback_input_file(
            input_dir,
            "*.pdb",
            include_keywords=(),
            exclude_keywords=("pocket", "ligand", "peptide", "ref"),
        )
    if protein_pdb is None:
        raise FileNotFoundError(f"protein_pdb not found in input_dir: {input_dir}")

    family = resolve_task_family(params, payload, input_files)
    mode = _resolve_mode(family, params)
    model_variant = enum_param(params, "model_variant", MODEL_VARIANTS, "pxm_use")
    checkpoint = (model_root / CHECKPOINT_RELPATHS[model_variant]).resolve()
    if not checkpoint.is_file():
        raise FileNotFoundError(f"PocketXMol checkpoint not found: {checkpoint}")
    device_raw = params.get("device")
    if device_raw in (None, ""):
        device_value = str(args.device or "auto").strip().lower()
    else:
        device_value = str(device_raw).strip().lower()
    if device_value not in DEVICE_VALUES:
        # 允许直接传 cuda:N 便于调试
        if not (device_value.startswith("cuda:") and device_value.split(":", 1)[1].isdigit()):
            raise ValueError(f"device must be one of {list(DEVICE_VALUES)} or cuda:N, got {device_value!r}")
    runtime_device = resolve_device(device_value)

    run_tuned_ranker = _parse_bool(
        params.get("run_tuned_ranker"), "run_tuned_ranker", False
    )
    if run_tuned_ranker:
        tuned_ckpt = (model_root / TUNED_RANKER_CHECKPOINT_RELPATH).resolve()
        if not tuned_ckpt.is_file():
            raise FileNotFoundError(
                f"PocketXMol tuned ranker checkpoint not found: {tuned_ckpt}"
            )

    pocket_pdb = resolve_named_file(
        input_files, ("pocket", "binding_pocket", "pocket_pdb"), input_dir
    )
    if pocket_pdb is None:
        pocket_pdb = _fallback_input_file(
            input_dir,
            "*.pdb",
            include_keywords=("pocket",),
            exclude_keywords=(),
            exact_only=True,
        )
        if pocket_pdb is not None and pocket_pdb == protein_pdb:
            pocket_pdb = None
    ref_ligand = resolve_named_file(
        input_files, ("ref_ligand", "reference_ligand"), input_dir
    )
    fragment_input: Path | None = None
    peptide_input: Path | None = None
    if family == "smallmol":
        fragment_input = resolve_named_file(
            input_files,
            ("fragment_sdf", "ligand_sdf", "input_ligand", "ligand"),
            input_dir,
        )
        if fragment_input is None:
            fragment_input = _fallback_input_file(
                input_dir,
                "*.sdf",
                include_keywords=("fragment", "ligand", "mol"),
                exclude_keywords=("ref",),
            )
    else:
        peptide_input = resolve_named_file(
            input_files,
            ("peptide_pdb", "peptide", "ligand_sdf", "input_ligand"),
            input_dir,
        )
        if peptide_input is None:
            peptide_input = _fallback_input_file(
                input_dir,
                "*.pdb",
                include_keywords=("peptide", "pep"),
                exclude_keywords=("pocket", "protein", "receptor"),
                exact_only=True,
            )
        if peptide_input is not None and peptide_input in {protein_pdb, pocket_pdb}:
            peptide_input = None

    if family == "smallmol":
        task_config, metadata = _build_smallmol_config(
            task_id=args.task_id,
            params=params,
            mode=mode,
            protein_pdb=protein_pdb,
            pocket_pdb=pocket_pdb,
            ref_ligand=ref_ligand,
            fragment_input=fragment_input,
            work_dir=work_dir,
            input_dir=input_dir,
        )
    else:
        task_config, metadata = _build_peptide_config(
            task_id=args.task_id,
            params=params,
            mode=mode,
            protein_pdb=protein_pdb,
            pocket_pdb=pocket_pdb,
            ref_ligand=ref_ligand,
            peptide_input=peptide_input,
            work_dir=work_dir,
        )

    config_task = work_dir / f"task_{family}_{mode}.yml"
    config_model = work_dir / f"{model_variant}.yml"
    write_yaml(config_task, task_config)
    write_yaml(
        config_model,
        {"model": {"checkpoint": str(checkpoint)}},
    )

    metadata.update(
        {
            "task_id": args.task_id,
            "model_variant": model_variant,
            "checkpoint": str(checkpoint),
            "device_requested": device_value,
            "runtime_device": runtime_device,
            "protein_pdb": str(protein_pdb),
            "pocket_pdb": str(pocket_pdb) if pocket_pdb else "",
            "ref_ligand": str(ref_ligand) if ref_ligand else "",
            "config_task": str(config_task),
            "config_model": str(config_model),
            "outdir": str(work_dir / "pxm_out"),
            "model_root": str(model_root),
        }
    )
    metadata_json = Path(args.metadata_out).resolve()
    write_json(metadata_json, metadata)

    effective_peptide_length = metadata.get("effective_peptide_length")
    write_shell_env(
        Path(args.env_out).resolve(),
        {
            "PXM_TASK_FAMILY": family,
            "PXM_MODE": mode,
            "PXM_MODEL_VARIANT": model_variant,
            "PXM_CONFIG_TASK": config_task,
            "PXM_CONFIG_MODEL": config_model,
            "PXM_OUTDIR": work_dir / "pxm_out",
            "PXM_RUNTIME_DEVICE": runtime_device,
            "PXM_N_SAMPLES": metadata["n_samples"],
            "PXM_BATCH_SIZE": metadata["effective_batch_size"],
            "PXM_NUM_STEPS": metadata["num_steps"],
            "PXM_SEED": metadata["seed"],
            "PXM_SAVE_TRAJ_PROB": metadata["save_traj_prob"],
            "PXM_RUN_TUNED_RANKER": "true" if run_tuned_ranker else "false",
            "PXM_ENABLE_NAA_ROBUST_PDB": (
                "true" if metadata.get("enable_naa_robust_pdb", False) else "false"
            ),
            "PXM_PEPTIDE_LENGTH_EFFECTIVE": (
                "" if effective_peptide_length is None else int(effective_peptide_length)
            ),
            "PXM_METADATA_JSON": metadata_json,
        },
    )
    return 0


# --------------------------------------------------------------------------- #
# finalize
# --------------------------------------------------------------------------- #
def _normalize_tag(value: Any) -> str:
    text = "" if value is None else str(value).strip()
    if text.lower() in {"nan", "none", "null"}:
        return ""
    return text


def read_gen_info(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    if not path.is_file():
        raise FileNotFoundError(f"PocketXMol gen_info.csv not found: {path}")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        fieldnames = list(reader.fieldnames or [])
        rows = [
            {key: ("" if value is None else value) for key, value in row.items() if key}
            for row in reader
        ]
    return fieldnames, rows


def load_tuned_map(path: Path | None) -> dict[str, str]:
    if path is None or not path.is_file():
        return {}
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        fieldnames = list(reader.fieldnames or [])
        if not fieldnames:
            return {}
        score_field = "tuned_cfd" if "tuned_cfd" in fieldnames else fieldnames[-1]
        mapping: dict[str, str] = {}
        for row in reader:
            filename = (row.get("filename") or "").strip()
            if filename:
                mapping[filename] = (row.get(score_field) or "").strip()
        return mapping


def _sdf_dir_for(exp_dir: Path) -> Path:
    """Generated molecules/PDBs live in ``<exp_dir>/<exp_dir_basename>_SDF``."""
    for candidate in (
        exp_dir / f"{exp_dir.name}_SDF",
        exp_dir.parent / f"{exp_dir.name}_SDF",
        exp_dir / "SDF",
    ):
        if candidate.is_dir():
            return candidate
    raise FileNotFoundError(f"PocketXMol generated SDF/PDB directory not found for {exp_dir}")


def _copy_trajectories(exp_dir: Path, artifacts_dir: Path) -> list[str]:
    traj_dir = exp_dir / "SDF"
    if not traj_dir.is_dir():
        return []
    copied: list[str] = []
    for source in sorted(traj_dir.iterdir()):
        if not source.is_file() or source.suffix.lower() != ".sdf":
            continue
        dest_dir = artifacts_dir / "trajectories"
        dest_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, dest_dir / source.name)
        copied.append(f"artifacts/trajectories/{source.name}")
    return copied


def _write_combined_sdf(sdf_files: list[tuple[Path, str]], dest: Path) -> int:
    """Write parseable RDKit molecules to one SDF; returns written count."""
    from rdkit import Chem

    writer = Chem.SDWriter(str(dest))
    written = 0
    try:
        for path, tag in sdf_files:
            if tag == "bad" or not path.is_file():
                continue
            mol = None
            try:
                mol = Chem.MolFromMolFile(str(path), sanitize=False, removeHs=False)
                if mol is None:
                    supplier = Chem.SDMolSupplier(str(path), sanitize=False, removeHs=False)
                    mol = next(iter(supplier), None)
            except Exception:  # noqa: BLE001
                mol = None
            if mol is None:
                continue
            try:
                writer.write(mol)
                written += 1
            except Exception:  # noqa: BLE001
                continue
    finally:
        writer.close()
    return written


def _tag_counts(rows: list[dict[str, str]]) -> dict[str, int]:
    counts: dict[str, int] = {"succ": 0, "incomp": 0, "bad": 0, "nonstd": 0}
    for row in rows:
        tag = _normalize_tag(row.get("tag"))
        if not tag:
            counts["succ"] += 1
        elif tag in counts:
            counts[tag] += 1
    return counts


def _finalize_smallmol(
    *,
    output_dir: Path,
    artifacts_dir: Path,
    exp_dir: Path,
    metadata: dict[str, Any],
    tuned_map: dict[str, str],
    tuned_csv: str,
    start_ts: str,
) -> dict[str, Any]:
    sdf_dir = _sdf_dir_for(exp_dir)
    fieldnames, rows = read_gen_info(exp_dir / "gen_info.csv")
    if not rows:
        raise ValueError("PocketXMol gen_info.csv has no generated molecules")

    table_columns = [
        "smiles",
        "filename",
        "tag",
        "cfd_traj",
        "cfd_pos",
        "cfd_node",
        "cfd_edge",
        "tuned_cfd",
    ]
    table_rows: list[dict[str, str]] = []
    sdf_files: list[tuple[Path, str]] = []
    for row in rows:
        filename = (row.get("filename") or "").strip()
        tag = _normalize_tag(row.get("tag"))
        smiles = (row.get("smiles") or "").strip()
        if filename:
            sdf_files.append((sdf_dir / filename, tag))
        if not smiles:
            continue
        table_rows.append(
            {
                "smiles": smiles,
                "filename": filename,
                "tag": tag,
                "cfd_traj": (row.get("cfd_traj") or "").strip(),
                "cfd_pos": (row.get("cfd_pos") or "").strip(),
                "cfd_node": (row.get("cfd_node") or "").strip(),
                "cfd_edge": (row.get("cfd_edge") or "").strip(),
                "tuned_cfd": tuned_map.get(filename, ""),
            }
        )
    if not table_rows:
        raise ValueError("PocketXMol generated no molecules with valid SMILES")

    combined_sdf = artifacts_dir / "generated_molecules.sdf"
    ligand_count = _write_combined_sdf(sdf_files, combined_sdf)
    if ligand_count == 0:
        raise ValueError("PocketXMol did not produce any parseable molecule SDF")

    smiles_csv = artifacts_dir / "SMILES.csv"
    with smiles_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=table_columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(table_rows)

    trajectory_files = _copy_trajectories(exp_dir, artifacts_dir)
    tag_counts = _tag_counts(rows)
    elapsed = (
        round(max(0.0, time.time() - float(start_ts)), 3)
        if start_ts
        else 0.0
    )
    outputs: dict[str, Any] = {
        "task_family": "smallmol",
        "generation_mode": metadata.get("mode"),
        "smiles_file": "artifacts/SMILES.csv",
        "combined_sdf": "artifacts/generated_molecules.sdf",
        "molecule_count": len(table_rows),
        "ligand_count": ligand_count,
        "total_generated_count": len(rows),
        "tag_counts": tag_counts,
        "exp_dir_name": exp_dir.name,
        "n_samples": metadata.get("n_samples"),
        "batch_size": metadata.get("batch_size"),
        "num_steps": metadata.get("num_steps"),
        "seed": metadata.get("seed"),
        "model_variant": metadata.get("model_variant"),
        "run_tuned_ranker": bool(metadata.get("run_tuned_ranker")),
        "tuned_ranked": bool(tuned_map),
        "tuned_ranker_file": "ranking/tuned_cfd.csv" if tuned_csv else "",
        "trajectory_files": trajectory_files,
    }
    metrics: dict[str, Any] = {
        "generated_count": len(table_rows),
        "ligand_count": ligand_count,
        "batch_size": metadata.get("batch_size"),
        "n_steps": metadata.get("num_steps"),
        "elapsed_seconds": elapsed,
        "tuned_ranked": bool(tuned_map),
        **tag_counts,
    }
    return {
        "success": True,
        "task_family": "smallmol",
        "outputs": outputs,
        "metrics": metrics,
    }


def _finalize_peptide(
    *,
    output_dir: Path,
    artifacts_dir: Path,
    exp_dir: Path,
    metadata: dict[str, Any],
    tuned_map: dict[str, str],
    tuned_csv: str,
    robust_dir: str,
    start_ts: str,
) -> dict[str, Any]:
    sdf_dir = _sdf_dir_for(exp_dir)
    fieldnames, rows = read_gen_info(exp_dir / "gen_info.csv")
    if not rows:
        raise ValueError("PocketXMol gen_info.csv has no generated peptides")

    peptides_pdb_dir = artifacts_dir / "peptides_pdb"
    peptides_pdb_dir.mkdir(parents=True, exist_ok=True)

    robust_src = Path(robust_dir).resolve() if robust_dir else None
    robust_dest_dir = artifacts_dir / "PDB_robust"
    robust_pdb_names: set[str] = set()
    robust_files: list[str] = []
    robust_all_copied: list[str] = []
    if robust_src is not None and robust_src.is_dir():
        for source in sorted(robust_src.iterdir()):
            if not source.is_file():
                continue
            robust_dest_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, robust_dest_dir / source.name)
            rel = f"artifacts/PDB_robust/{source.name}"
            robust_all_copied.append(rel)
            if source.suffix.lower() == ".pdb":
                robust_pdb_names.add(source.name)
                robust_files.append(rel)

    table_columns = list(fieldnames)
    for required in ("aaseq", "smiles", "tag"):
        if required not in table_columns:
            table_columns.append(required)
    for extra in ("pdb_filename", "pdb_robust_filename", "tuned_cfd"):
        if extra not in table_columns:
            table_columns.append(extra)

    table_rows: list[dict[str, str]] = []
    sdf_files: list[tuple[Path, str]] = []
    pdb_files: list[str] = []
    for row in rows:
        filename = (row.get("filename") or "").strip()
        tag = _normalize_tag(row.get("tag"))
        if not filename:
            continue
        pdb_source = sdf_dir / filename
        pdb_rel = ""
        if pdb_source.is_file():
            shutil.copy2(pdb_source, peptides_pdb_dir / pdb_source.name)
            pdb_rel = f"artifacts/peptides_pdb/{pdb_source.name}"
            pdb_files.append(pdb_rel)
        sdf_name = (
            filename.replace(".pdb", "_mol.sdf")
            if filename.lower().endswith(".pdb")
            else f"{Path(filename).stem}_mol.sdf"
        )
        sdf_files.append((sdf_dir / sdf_name, tag))

        output_row = {column: (row.get(column) or "") for column in fieldnames}
        for required in ("aaseq", "smiles", "tag"):
            if required not in output_row:
                output_row[required] = row.get(required, "") or ""
        output_row["tag"] = tag
        output_row["pdb_filename"] = pdb_rel
        output_row["pdb_robust_filename"] = (
            f"artifacts/PDB_robust/{filename}"
            if filename in robust_pdb_names
            else ""
        )
        output_row["tuned_cfd"] = tuned_map.get(filename, "")
        table_rows.append(output_row)

    if not table_rows:
        raise ValueError("PocketXMol generated no peptide rows")

    combined_sdf = artifacts_dir / "generated_peptides.sdf"
    ligand_count = _write_combined_sdf(sdf_files, combined_sdf)
    if ligand_count == 0:
        raise ValueError("PocketXMol did not produce any parseable peptide SDF")

    table_path = artifacts_dir / "generated_peptides.csv"
    with table_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=table_columns, lineterminator="\n")
        writer.writeheader()
        for row in table_rows:
            writer.writerow({column: row.get(column, "") for column in table_columns})

    archive_path = artifacts_dir / "peptides_pdb.tar.gz"
    with tarfile.open(archive_path, "w:gz") as archive:
        for rel in pdb_files:
            source = output_dir / rel
            if source.is_file():
                archive.add(source, arcname=rel[len("artifacts/") :])
        for rel in robust_all_copied:
            source = output_dir / rel
            if source.is_file():
                archive.add(source, arcname=rel[len("artifacts/") :])

    trajectory_files = _copy_trajectories(exp_dir, artifacts_dir)
    tag_counts = _tag_counts(rows)
    elapsed = (
        round(max(0.0, time.time() - float(start_ts)), 3)
        if start_ts
        else 0.0
    )
    effective_len = metadata.get("effective_peptide_length")
    outputs: dict[str, Any] = {
        "task_family": "peptide",
        "peptide_mode": metadata.get("mode"),
        "peptides_file": "artifacts/generated_peptides.csv",
        "combined_sdf": "artifacts/generated_peptides.sdf",
        "peptide_count": len(table_rows),
        "ligand_count": ligand_count,
        "total_generated_count": len(rows),
        "tag_counts": tag_counts,
        "peptides_pdb_dir": "artifacts/peptides_pdb",
        "peptides_pdb_archive": "artifacts/peptides_pdb.tar.gz",
        "pdb_files": pdb_files,
        "pdb_robust_dir": "artifacts/PDB_robust" if robust_files else "",
        "pdb_robust_files": robust_files,
        "pdb_robust_count": len(robust_files),
        "enable_naa_robust_pdb": bool(metadata.get("enable_naa_robust_pdb", True)),
        "effective_peptide_length": effective_len,
        "exp_dir_name": exp_dir.name,
        "n_samples": metadata.get("n_samples"),
        "batch_size": metadata.get("batch_size"),
        "num_steps": metadata.get("num_steps"),
        "seed": metadata.get("seed"),
        "model_variant": metadata.get("model_variant"),
        "run_tuned_ranker": bool(metadata.get("run_tuned_ranker")),
        "tuned_ranked": bool(tuned_map),
        "tuned_ranker_file": "ranking/tuned_cfd.csv" if tuned_csv else "",
        "trajectory_files": trajectory_files,
    }
    metrics: dict[str, Any] = {
        "generated_count": len(table_rows),
        "ligand_count": ligand_count,
        "batch_size": metadata.get("batch_size"),
        "n_steps": metadata.get("num_steps"),
        "elapsed_seconds": elapsed,
        "pdb_robust_count": len(robust_files),
        "tuned_ranked": bool(tuned_map),
        **tag_counts,
    }
    return {
        "success": True,
        "task_family": "peptide",
        "outputs": outputs,
        "metrics": metrics,
    }


def cmd_finalize(args: argparse.Namespace) -> int:
    output_dir = Path(args.output_dir).resolve()
    artifacts_dir = output_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    exp_dir = Path(args.exp_dir).resolve()
    metadata = json.loads(Path(args.metadata_json).read_text(encoding="utf-8"))
    tuned_csv = (args.tuned_csv or "").strip()
    tuned_map = load_tuned_map(Path(tuned_csv).resolve()) if tuned_csv else {}

    family = str(metadata.get("task_family") or "").lower()
    try:
        if family == "peptide":
            payload = _finalize_peptide(
                output_dir=output_dir,
                artifacts_dir=artifacts_dir,
                exp_dir=exp_dir,
                metadata=metadata,
                tuned_map=tuned_map,
                tuned_csv=tuned_csv,
                robust_dir=(args.robust_dir or "").strip(),
                start_ts=args.start_ts,
            )
        elif family == "smallmol":
            payload = _finalize_smallmol(
                output_dir=output_dir,
                artifacts_dir=artifacts_dir,
                exp_dir=exp_dir,
                metadata=metadata,
                tuned_map=tuned_map,
                tuned_csv=tuned_csv,
                start_ts=args.start_ts,
            )
        else:
            raise ValueError(f"unknown task_family in metadata: {family!r}")
    except (FileNotFoundError, ValueError) as exc:
        return write_failure(
            output_dir,
            str(exc),
            code="NO_VALID_MOLECULES",
            details=str(exp_dir),
            start_ts=args.start_ts,
            task_family=family,
        )
    write_json(output_dir / "result.json", payload)
    return 0


def write_failure(
    output_dir: Path,
    message: str,
    *,
    code: str = "MODEL_EXECUTION_FAILED",
    details: str = "",
    start_ts: str = "",
    task_family: str = "",
) -> int:
    elapsed = round(max(0.0, time.time() - float(start_ts)), 3) if start_ts else 0.0
    payload: dict[str, Any] = {
        "success": False,
        "error": {"code": code, "message": message, "details": details},
        "metrics": {"elapsed_seconds": elapsed},
    }
    if task_family:
        payload["task_family"] = task_family
    write_json(Path(output_dir).resolve() / "result.json", payload)
    return 1


def main() -> int:
    args = parse_args()
    if args.command == "prepare":
        return cmd_prepare(args)
    if args.command == "finalize":
        return cmd_finalize(args)
    if args.command == "fail":
        return write_failure(
            Path(args.output_dir).resolve(),
            args.message,
            code=args.code,
            details=args.details,
            start_ts=args.start_ts,
            task_family=args.task_family,
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
