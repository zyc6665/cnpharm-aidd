"""Open-source protein preparation with PDBFixer, OpenMM and Open Babel."""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.schemas.protein_preparation import ProteinPreparationOptions


WATER_RESIDUES = {"HOH", "WAT", "H2O"}
METAL_RESIDUES = {
    "AG", "AL", "AU", "BA", "CA", "CD", "CO", "CR", "CU", "FE", "HG", "K",
    "LI", "MG", "MN", "NA", "NI", "PB", "PT", "ZN",
}
COFACTOR_RESIDUES = {
    "ATP", "ADP", "AMP", "FAD", "FMN", "NAD", "NADH", "NAG", "SAM", "HEM",
    "PLP", "COA", "GDP", "GTP", "UDP", "UTP",
}
BUFFER_RESIDUES = {
    "SO4", "PO4", "GOL", "EDO", "DMS", "CL", "ACT", "PEG", "MPD", "TRS",
    "MES", "BME", "FMT", "CIT", "TAR", "EPE", "HEPES", "IMD", "ACE", "NME",
    "NH2", "UNK", "DOD", "SOL", "TIP", "TIP3",
}


class ProteinPreparationError(RuntimeError):
    """Raised when protein preparation cannot produce a requested output."""


class OpenSourcePreparationUnavailable(ProteinPreparationError):
    """Raised when the optional open-source protein repair stack is unavailable."""


@dataclass(frozen=True)
class PreparedProteinFile:
    role: str
    path: Path
    content_type: str


@dataclass(frozen=True)
class ProteinPreparationResult:
    files: dict[str, PreparedProteinFile]
    report: dict[str, Any]
    warnings: list[str]


def prepare_protein(
    source_path: Path,
    options: ProteinPreparationOptions,
    *,
    advanced_options: dict[str, Any] | None = None,
    output_dir: Path,
) -> ProteinPreparationResult:
    if not source_path.exists():
        raise ProteinPreparationError(f"蛋白结构文件不存在: {source_path}")

    output_dir.mkdir(parents=True, exist_ok=True)
    requested_formats = set(options.output_formats)
    prepared_pdb = output_dir / "prepared.pdb"
    advanced_options = advanced_options if isinstance(advanced_options, dict) else {}
    warnings: list[str] = []
    preparation_engine = "pdbfixer-openmm"
    fallback_reason: str | None = None
    executed_steps: dict[str, bool] = {}

    extracted_ligands: list[dict[str, Any]] = []
    extracted_files: dict[str, PreparedProteinFile] = {}
    if options.extract_ligands:
        extracted_ligands, extracted_files, extract_warnings = extract_ligands_from_pdb(
            source_path, output_dir
        )
        warnings.extend(extract_warnings)

    try:
        executed_steps, open_source_warnings = _run_open_source_preparation(
            source_path,
            prepared_pdb,
            options,
            advanced_options=advanced_options,
            output_dir=output_dir,
        )
        warnings.extend(open_source_warnings)
    except OpenSourcePreparationUnavailable as exc:
        preparation_engine = "open-source-basic-fallback"
        fallback_reason = str(exc)
        _write_prepared_pdb(
            source_path,
            prepared_pdb,
            remove_water=options.remove_water,
            keep_metals=options.keep_metals,
            keep_cofactors=options.keep_cofactors,
            remove_non_target_ligands=options.remove_non_target_ligands,
        )
        warnings.extend(_local_preparation_warnings(options))
        warnings.insert(0, fallback_reason)
        executed_steps = {
            "remove_small_molecules": True,
            "fill_missing_side_chains": False,
            "fill_missing_loops": False,
            "add_hydrogens": False,
            "modify_protonation_at_ph": False,
            "optimize_hydrogen_bonding": False,
            "energy_minimization": False,
        }
    except Exception as exc:
        raise ProteinPreparationError(f"开源蛋白预处理失败: {exc}") from exc

    files: dict[str, PreparedProteinFile] = dict(extracted_files)
    if "prepared_pdb" in requested_formats:
        files["prepared_pdb"] = PreparedProteinFile(
            role="prepared_pdb",
            path=prepared_pdb,
            content_type="chemical/x-pdb",
        )

    missing_tools: list[str] = []
    if "receptor_pdbqt" in requested_formats:
        # 缺 obabel 时只跳过 PDBQT 这一项产物，不把整次制备判为失败：
        # 制备本身产出的 prepared.pdb 是完整可用的（预览、口袋预测、下游都能吃），
        # 而对接受阻这件事必须写进 report 与 warning，不能悄悄少一个文件。
        if shutil.which("obabel"):
            receptor_pdbqt = output_dir / "receptor.pdbqt"
            convert_prepared_pdb_to_pdbqt(prepared_pdb, receptor_pdbqt, rigid=True)
            files["receptor_pdbqt"] = PreparedProteinFile(
                role="receptor_pdbqt",
                path=receptor_pdbqt,
                content_type="chemical/x-pdbqt",
            )
        else:
            missing_tools.append("obabel")
            warnings.append(
                "执行环境未安装 obabel，未生成 receptor.pdbqt；对接任务需要它，"
                "安装 openbabel 后重新执行结构准备即可"
            )

    report = {
        "status": "degraded" if (fallback_reason or missing_tools) else "prepared",
        "missing_tools": missing_tools,
        "engine": preparation_engine,
        "implementation": "open-source",
        "fallback_reason": fallback_reason,
        "source_path": str(source_path),
        "options": options.model_dump(),
        "advanced_options": advanced_options or {},
        "steps": {
            "fill_missing_side_chains": executed_steps.get("fill_missing_side_chains", False),
            "fill_missing_loops": executed_steps.get("fill_missing_loops", False),
            "add_hydrogens": executed_steps.get("add_hydrogens", False),
            "modify_protonation_at_ph": options.ph,
            "optimize_hydrogen_bonding": executed_steps.get("optimize_hydrogen_bonding", False),
            "remove_small_molecules": executed_steps.get("remove_small_molecules", False),
            "extract_ligands": bool(options.extract_ligands and extracted_ligands),
            "energy_minimization": executed_steps.get("energy_minimization", False),
        },
        "requested_steps": {
            "fill_missing_side_chains": options.fill_missing_side_chains,
            "fill_missing_loops": options.fill_missing_loops,
            "add_hydrogens": options.add_hydrogens,
            "modify_protonation_at_ph": options.add_hydrogens,
            "optimize_hydrogen_bonding": options.optimize_hydrogen_bonding,
            "remove_small_molecules": options.remove_non_target_ligands,
            "extract_ligands": options.extract_ligands,
            "energy_minimization": options.energy_minimization,
        },
        "extracted_ligands": extracted_ligands,
        "warnings": warnings,
        "files": {role: str(file.path) for role, file in files.items()},
    }
    return ProteinPreparationResult(files=files, report=report, warnings=warnings)


def _run_open_source_preparation(
    source_path: Path,
    prepared_pdb: Path,
    options: ProteinPreparationOptions,
    *,
    advanced_options: dict[str, Any],
    output_dir: Path,
) -> None:
    try:
        from pdbfixer import PDBFixer
    except ImportError as exc:
        raise OpenSourcePreparationUnavailable(
            "未安装开源蛋白修复依赖 PDBFixer，请安装 backend/requirements.txt"
        ) from exc

    filtered_source = output_dir / "filtered_input.pdb"
    _write_prepared_pdb(
        source_path,
        filtered_source,
        remove_water=options.remove_water,
        keep_metals=options.keep_metals,
        keep_cofactors=options.keep_cofactors,
        remove_non_target_ligands=options.remove_non_target_ligands,
    )
    fixer = PDBFixer(filename=str(filtered_source))
    fixer.findMissingResidues()
    if not options.fill_missing_loops:
        fixer.missingResidues = {}
    fixer.findNonstandardResidues()
    fixer.replaceNonstandardResidues()
    fixer.findMissingAtoms()
    if options.fill_missing_side_chains or options.fill_missing_loops:
        fixer.addMissingAtoms()

    executed_steps = {
        "fill_missing_side_chains": options.fill_missing_side_chains,
        "fill_missing_loops": options.fill_missing_loops,
        "add_hydrogens": False,
        "modify_protonation_at_ph": False,
        "optimize_hydrogen_bonding": False,
        "remove_small_molecules": True,
        "energy_minimization": False,
    }
    warnings: list[str] = []
    if options.add_hydrogens:
        fixer.addMissingHydrogens(options.ph)
        executed_steps["add_hydrogens"] = True
        executed_steps["modify_protonation_at_ph"] = True
    if options.optimize_hydrogen_bonding:
        warnings.append(
            "PDBFixer/OpenMM 未提供独立的氢键网络重定向步骤，当前通过质子化与能量最小化进行局部优化"
        )

    positions = fixer.positions
    if options.energy_minimization:
        try:
            positions = _minimize_openmm(fixer.topology, positions)
            executed_steps["energy_minimization"] = True
            executed_steps["optimize_hydrogen_bonding"] = options.optimize_hydrogen_bonding
        except OpenSourcePreparationUnavailable as exc:
            warnings.append(str(exc))
        except Exception as exc:
            warnings.append(f"OpenMM 能量最小化未执行: {exc}")

    try:
        from openmm.app import PDBFile
    except ImportError as exc:
        raise OpenSourcePreparationUnavailable(
            "未安装开源结构写出依赖 OpenMM，请安装 backend/requirements.txt"
        ) from exc

    with prepared_pdb.open("w", encoding="utf-8") as handle:
        PDBFile.writeFile(fixer.topology, positions, handle, keepIds=True)
    return executed_steps, warnings


def _minimize_openmm(topology: Any, positions: Any) -> Any:
    try:
        from openmm import LangevinIntegrator, unit
        from openmm.app import ForceField, NoCutoff, Simulation
    except ImportError as exc:
        raise OpenSourcePreparationUnavailable(
            "未安装开源能量优化依赖 OpenMM，请安装 backend/requirements.txt"
        ) from exc

    forcefield = ForceField("amber14-all.xml")
    system = forcefield.createSystem(
        topology,
        nonbondedMethod=NoCutoff,
        constraints=None,
    )
    integrator = LangevinIntegrator(
        300 * unit.kelvin,
        1 / unit.picosecond,
        0.002 * unit.picoseconds,
    )
    simulation = Simulation(topology, system, integrator)
    simulation.context.setPositions(positions)
    simulation.minimizeEnergy(maxIterations=500)
    return simulation.context.getState(getPositions=True).getPositions()


def _local_preparation_warnings(options: ProteinPreparationOptions) -> list[str]:
    warnings: list[str] = []
    if options.fill_missing_side_chains:
        warnings.append("基础清理兜底未执行缺失侧链重建")
    if options.fill_missing_loops:
        warnings.append("基础清理兜底未执行缺失 loop 重建")
    if options.add_hydrogens:
        warnings.append("基础清理兜底未执行氢原子补全")
    if options.optimize_hydrogen_bonding:
        warnings.append("基础清理兜底未执行氢键网络优化")
    if options.energy_minimization:
        warnings.append("基础清理兜底未执行能量最小化")
    return warnings


def convert_prepared_pdb_to_pdbqt(source_path: Path, target_path: Path, *, rigid: bool) -> None:
    obabel = shutil.which("obabel")
    if not obabel:
        raise ProteinPreparationError("蛋白制备需要 obabel 将 prepared PDB 转为 receptor PDBQT")

    argv = [obabel, "-ipdb", str(source_path), "-opdbqt", "-O", str(target_path)]
    if rigid:
        argv.append("-xr")

    result = subprocess.run(argv, capture_output=True, text=True, check=False)
    if result.returncode != 0 or not target_path.exists():
        detail = (result.stderr or result.stdout or "OpenBabel PDBQT 转换失败").strip()
        raise ProteinPreparationError(f"蛋白 PDBQT 转换失败: {detail}")


def _write_prepared_pdb(
    source_path: Path,
    target_path: Path,
    *,
    remove_water: bool,
    keep_metals: bool,
    keep_cofactors: bool,
    remove_non_target_ligands: bool,
) -> None:
    source_lines = source_path.read_text(encoding="utf-8", errors="ignore").splitlines()
    kept_lines = [
        line
        for line in source_lines
        if not _is_removed_line(
            line,
            remove_water=remove_water,
            keep_metals=keep_metals,
            keep_cofactors=keep_cofactors,
            remove_non_target_ligands=remove_non_target_ligands,
        )
    ]
    target_path.write_text("\n".join(kept_lines).rstrip() + "\n", encoding="utf-8")


def _is_extractable_ligand_resname(res_name: str) -> bool:
    code = res_name.strip().upper()
    if not code:
        return False
    if code in WATER_RESIDUES or code in METAL_RESIDUES or code in COFACTOR_RESIDUES:
        return False
    if code in BUFFER_RESIDUES:
        return False
    return True


def _try_convert_ligand_pdb_to_sdf(pdb_path: Path, sdf_path: Path) -> tuple[bool, str | None]:
    """将拆出的配体 PDB 转为保留真实键级（芳香/双/三键）的 SDF。

    返回 ``(created, warning)``：
    - 优先使用 Open Babel 根据 3D 几何推断键级（PDB CONECT 不含键级信息，直接用 RDKit
      ``MolFromPDBFile`` 会把芳香环/炔基全降成单键，严重污染下游 ADMET/对接）；
    - 无 ``obabel`` 时仅在 RDKit ``DetermineBondOrders`` 成功恢复键级后才写出 SDF；
    - 若无法可靠恢复键级，则宁可跳过 SDF 并给出告警，绝不输出「全单键假分子」。
    """
    obabel = shutil.which("obabel")
    if obabel:
        result = subprocess.run(
            [obabel, "-ipdb", str(pdb_path), "-osdf", "-O", str(sdf_path)],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode == 0 and sdf_path.exists() and sdf_path.stat().st_size > 0:
            try:
                from rdkit import Chem

                check_mol = Chem.MolFromMolFile(str(sdf_path), removeHs=False, sanitize=True)
                if check_mol is None:
                    return True, "extracted_ligand.sdf 已由 Open Babel 生成，但 RDKit 价态校验未通过，建议复核"
            except Exception:
                pass
            return True, None
        detail = (result.stderr or result.stdout or "obabel 转换失败").strip()
        return False, f"共晶配体 SDF 转换失败（已保留无损 PDB）：{detail}"

    try:
        from rdkit import Chem
        from rdkit.Chem import rdDetermineBonds

        mol = Chem.MolFromPDBFile(str(pdb_path), removeHs=False, sanitize=False)
        if mol is not None and mol.GetNumAtoms() > 0:
            Chem.SanitizeMol(
                mol,
                Chem.SanitizeFlags.SANITIZE_ALL ^ Chem.SanitizeFlags.SANITIZE_PROPERTIES,
            )
            rdDetermineBonds.DetermineBondOrders(mol, charge=0)
            writer = Chem.SDWriter(str(sdf_path))
            try:
                writer.write(mol)
            finally:
                writer.close()
            if sdf_path.exists() and sdf_path.stat().st_size > 0:
                return True, None
    except Exception as exc:
        return False, f"未安装 obabel 且 RDKit 自动推断键级失败（已保留无损 PDB）：{exc}"

    return False, "未安装 obabel，无法可靠恢复配体键级，已跳过 SDF 生成（已保留无损 PDB）"


def extract_ligands_from_pdb(
    source_path: Path,
    output_dir: Path,
) -> tuple[list[dict[str, Any]], dict[str, PreparedProteinFile], list[str]]:
    """在清理 HETATM 前拆出原始复合物中的共晶小分子配体并保留原始坐标与内部 CONECT 键。"""
    lines = source_path.read_text(encoding="utf-8", errors="ignore").splitlines()
    grouped_lines: dict[tuple[str, str, str, str], list[str]] = {}
    grouped_coords: dict[tuple[str, str, str, str], list[tuple[float, float, float]]] = {}
    grouped_serials: dict[tuple[str, str, str, str], set[int]] = {}

    for line in lines:
        if not line.startswith("HETATM") or len(line) < 54:
            continue
        res_name = line[17:20].strip().upper()
        if not _is_extractable_ligand_resname(res_name):
            continue
        chain_id = line[21:22].strip() or "A"
        res_seq = line[22:26].strip()
        ins_code = line[26:27].strip()
        try:
            x = float(line[30:38])
            y = float(line[38:46])
            z = float(line[46:54])
        except ValueError:
            continue
        key = (res_name, chain_id, res_seq, ins_code)
        grouped_lines.setdefault(key, []).append(line)
        grouped_coords.setdefault(key, []).append((x, y, z))
        serial_raw = line[6:11].strip()
        if serial_raw.isdigit():
            grouped_serials.setdefault(key, set()).add(int(serial_raw))

    if not grouped_lines:
        return [], {}, []

    # 按重原子/原子数降序排列，主配体（最大有机分子）排第一。
    ordered_keys = sorted(
        grouped_lines.keys(),
        key=lambda k: (-len(grouped_lines[k]), k),
    )
    metadata_list: list[dict[str, Any]] = []
    for key in ordered_keys:
        res_name, chain_id, res_seq, ins_code = key
        coords = grouped_coords[key]
        n = len(coords)
        cx = round(sum(p[0] for p in coords) / n, 3)
        cy = round(sum(p[1] for p in coords) / n, 3)
        cz = round(sum(p[2] for p in coords) / n, 3)
        metadata_list.append(
            {
                "res_name": res_name,
                "chain_id": chain_id,
                "res_seq": res_seq,
                "ins_code": ins_code,
                "atom_count": n,
                "center": {"x": cx, "y": cy, "z": cz},
                "is_primary": key == ordered_keys[0],
            }
        )

    primary_key = ordered_keys[0]
    p_res, p_chain, p_seq, _p_ins = primary_key
    p_serials = grouped_serials.get(primary_key, set())
    conect_lines: list[str] = []
    if p_serials:
        for line in lines:
            if not line.startswith("CONECT"):
                continue
            src_raw = line[6:11].strip()
            if not src_raw.isdigit():
                continue
            src = int(src_raw)
            if src not in p_serials:
                continue
            neighbors: list[str] = []
            for pos in range(11, len(line), 5):
                nb_raw = line[pos:pos + 5].strip()
                if not nb_raw.isdigit():
                    continue
                nb = int(nb_raw)
                if nb in p_serials:
                    neighbors.append(f"{nb:>5d}")
            if neighbors:
                conect_lines.append(f"CONECT{src:>5d}{''.join(neighbors)}")

    ligand_pdb = output_dir / "extracted_ligand.pdb"
    pdb_content = "\n".join(
        [
            f"REMARK   1 EXTRACTED LIGAND {p_res} CHAIN {p_chain} RESSEQ {p_seq}",
            *grouped_lines[primary_key],
            *conect_lines,
            "END",
        ]
    ) + "\n"
    ligand_pdb.write_text(pdb_content, encoding="utf-8")

    extracted_files: dict[str, PreparedProteinFile] = {
        "ligand_pdb": PreparedProteinFile(
            role="ligand_pdb",
            path=ligand_pdb,
            content_type="chemical/x-pdb",
        )
    }
    warnings: list[str] = []
    ligand_sdf = output_dir / "extracted_ligand.sdf"
    sdf_created, sdf_warning = _try_convert_ligand_pdb_to_sdf(ligand_pdb, ligand_sdf)
    if sdf_created and ligand_sdf.exists() and ligand_sdf.stat().st_size > 0:
        extracted_files["ligand_sdf"] = PreparedProteinFile(
            role="ligand_sdf",
            path=ligand_sdf,
            content_type="chemical/x-mdl-sdfile",
        )
    if sdf_warning:
        warnings.append(sdf_warning)

    return metadata_list, extracted_files, warnings


def _is_removed_water_line(line: str, remove_water: bool) -> bool:
    if not remove_water or not line.startswith(("ATOM", "HETATM")):
        return False
    residue_name = line[17:20].strip().upper() if len(line) >= 20 else ""
    return residue_name in WATER_RESIDUES


def _is_removed_line(
    line: str,
    *,
    remove_water: bool,
    keep_metals: bool,
    keep_cofactors: bool,
    remove_non_target_ligands: bool,
) -> bool:
    if _is_removed_water_line(line, remove_water):
        return True
    if not remove_non_target_ligands or not line.startswith("HETATM"):
        return False
    residue_name = line[17:20].strip().upper() if len(line) >= 20 else ""
    if keep_metals and residue_name in METAL_RESIDUES:
        return False
    if keep_cofactors and residue_name in COFACTOR_RESIDUES:
        return False
    return True
