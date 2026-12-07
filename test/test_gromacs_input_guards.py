"""Regression tests for GROMACS MD input guards.

Cover the two failure modes that used to surface only deep inside a run:
silently stripped co-crystallised HETATM ligands in apo mode, and ligands that
are not actually placed in the receptor pocket (undocked or clashing poses).
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
IMAGE_DIR = REPO_ROOT / "deploy" / "model-images" / "k8s" / "gromacs"

if str(IMAGE_DIR) not in sys.path:
    sys.path.insert(0, str(IMAGE_DIR))

_spec = importlib.util.spec_from_file_location(
    "gromacs_platform_input_guards", IMAGE_DIR / "gromacs_platform.py"
)
gromacs = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
sys.modules[_spec.name] = gromacs
_spec.loader.exec_module(gromacs)


def _pdb_atom(record, serial, name, resname, chain, resseq, x, y, z, element):
    return (
        f"{record:<6}{serial:>5} {name:<4} {resname:>3} {chain:1}{resseq:>4}    "
        f"{x:>8.3f}{y:>8.3f}{z:>8.3f}{1.0:>6.2f}{20.0:>6.2f}          {element:>2}"
    )


def _write_pdb(path: Path, atoms, record: str = "HETATM", chain: str = "L", resseq: int = 1):
    lines = [
        _pdb_atom(record, index, f"{symbol}{index}", "LIG", chain, resseq, x, y, z, symbol)
        for index, (symbol, x, y, z) in enumerate(atoms, start=1)
    ]
    path.write_text("\n".join([*lines, "END"]) + "\n", encoding="utf-8")


def _write_sdf(path: Path, atoms):
    lines = [
        "ligand",
        "  aidd",
        "",
        f"{len(atoms):>3}{0:>3}  0  0  0  0  0  0  0  0999 V2000",
    ]
    for symbol, x, y, z in atoms:
        lines.append(
            f"{x:>10.4f}{y:>10.4f}{z:>10.4f} {symbol:<3} 0  0  0  0  0  0  0  0  0  0  0  0"
        )
    lines.extend(["M  END", "$$$$"])
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _write_mol2(path: Path, atoms):
    lines = [
        "@<TRIPOS>MOLECULE",
        "ligand",
        f"{len(atoms):>4}{0:>4}{0:>4}{0:>4}{0:>4}",
        "SMALL",
        "NO_CHARGES",
        "",
        "@<TRIPOS>ATOM",
    ]
    for index, (symbol, x, y, z) in enumerate(atoms, start=1):
        lines.append(
            f"{index:>7} {symbol}{index:<3} {x:>10.4f} {y:>10.4f} {z:>10.4f} "
            f"{symbol}.3 1 LIG 0.0000"
        )
    lines.extend(["@<TRIPOS>BOND", "@<TRIPOS>END"])
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# A docked ligand whose closest heavy atom sits 2.5 A from the receptor; the
# hydrogen at the origin would be a false clash if hydrogens were not filtered.
DOCKED_POSE = [
    ("C", 2.5, 0.0, 0.0),
    ("C", 3.5, 0.0, 0.0),
    ("C", 3.0, 1.0, 0.4),
    ("O", 2.8, -0.5, -0.6),
    ("H", 0.0, 0.0, 0.0),
]
DISTANT_POSE = [
    ("C", 20.0, 20.0, 20.0),
    ("C", 21.0, 20.0, 20.0),
    ("C", 20.5, 21.0, 20.4),
    ("O", 20.4, 19.5, 20.6),
]
CLASH_POSE = [
    ("C", 0.1, 0.0, 0.0),
    ("C", 1.1, 0.0, 0.0),
    ("C", 0.6, 0.8, 0.4),
    ("O", 0.6, -0.8, 0.3),
]
FLAT_2D_POSE = [
    ("C", 2.5, 0.0, 0.0),
    ("C", 3.5, 0.0, 0.0),
    ("C", 3.0, 1.0, 0.0),
    ("O", 3.0, -1.0, 0.0),
]
ALL_ZERO_POSE = [
    ("C", 0.0, 0.0, 0.0),
    ("C", 0.0, 0.0, 0.0),
    ("C", 0.0, 0.0, 0.0),
    ("O", 0.0, 0.0, 0.0),
]


def _write_receptor(path: Path) -> None:
    lines = [
        _pdb_atom("ATOM", 1, "CA", "ALA", "A", 1, 0.0, 0.0, 0.0, "C"),
        _pdb_atom("ATOM", 2, "CA", "ALA", "A", 2, 10.0, 0.0, 0.0, "C"),
        _pdb_atom("ATOM", 3, "H", "ALA", "A", 3, 2.5, 0.0, 0.0, "H"),
        "END",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _ligand_with_hetero(path: Path) -> None:
    lines = [
        _pdb_atom("ATOM", 1, "CA", "ALA", "A", 1, 0.0, 0.0, 0.0, "C"),
        _pdb_atom("ATOM", 2, "CA", "ALA", "A", 2, 10.0, 0.0, 0.0, "C"),
        _pdb_atom("HETATM", 10, "C1", "AQ4", "A", 401, 30.0, 30.0, 30.0, "C"),
        _pdb_atom("HETATM", 11, "C2", "AQ4", "A", 401, 31.0, 30.0, 30.0, "C"),
        _pdb_atom("HETATM", 12, "C3", "AQ4", "A", 401, 30.5, 31.0, 30.4, "C"),
        _pdb_atom("HETATM", 13, "N1", "AQ4", "A", 401, 30.4, 29.5, 30.6, "N"),
        _pdb_atom("HETATM", 14, "O1", "AQ4", "A", 401, 29.5, 30.0, 30.0, "O"),
        _pdb_atom("HETATM", 15, "O2", "AQ4", "A", 401, 31.5, 30.0, 30.0, "O"),
        _pdb_atom("HETATM", 16, "H1", "AQ4", "A", 401, 32.0, 30.0, 30.0, "H"),
        _pdb_atom("HETATM", 20, "O", "HOH", "A", 501, 5.0, 5.0, 5.0, "O"),
        _pdb_atom("HETATM", 21, "NA", "NA", "A", 502, 6.0, 6.0, 6.0, "NA"),
        _pdb_atom("HETATM", 22, "CL", "CL", "A", 503, 7.0, 7.0, 7.0, "CL"),
        _pdb_atom("HETATM", 23, "MG", "MG", "A", 504, 8.0, 8.0, 8.0, "MG"),
        _pdb_atom("HETATM", 24, "S", "SO4", "A", 505, 9.0, 9.0, 9.0, "S"),
        _pdb_atom("HETATM", 25, "O", "SO4", "A", 505, 9.5, 9.0, 9.0, "O"),
        "END",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _water_ions_only(path: Path) -> None:
    lines = [
        _pdb_atom("ATOM", 1, "CA", "ALA", "A", 1, 0.0, 0.0, 0.0, "C"),
        _pdb_atom("ATOM", 2, "CA", "ALA", "A", 2, 10.0, 0.0, 0.0, "C"),
        _pdb_atom("HETATM", 20, "O", "HOH", "A", 501, 5.0, 5.0, 5.0, "O"),
        _pdb_atom("HETATM", 21, "NA", "NA", "A", 502, 6.0, 6.0, 6.0, "NA"),
        _pdb_atom("HETATM", 22, "CL", "CL", "A", 503, 7.0, 7.0, 7.0, "CL"),
        _pdb_atom("HETATM", 23, "MG", "MG", "A", 504, 8.0, 8.0, 8.0, "MG"),
        _pdb_atom("HETATM", 24, "S", "SO4", "A", 505, 9.0, 9.0, 9.0, "S"),
        _pdb_atom("HETATM", 25, "O", "SO4", "A", 505, 9.5, 9.0, 9.0, "O"),
        "END",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def test_sanitize_pdb_reports_organic_hetatm_only(tmp_path: Path):
    source = tmp_path / "receptor.pdb"
    _ligand_with_hetero(source)
    clean = tmp_path / "clean.pdb"

    summary = gromacs.sanitize_pdb(source, clean)

    assert summary["dropped_hetero_ligands"] == [
        {"resname": "AQ4", "chain": "A", "resseq": "401", "heavy_atoms": 6}
    ]
    assert summary["dropped_hetatm_count"] == 13
    clean_text = clean.read_text(encoding="utf-8")
    assert "AQ4" not in clean_text
    assert "HOH" not in clean_text
    assert clean_text.startswith("ATOM")


def test_sanitize_pdb_ignores_water_ions_and_buffers(tmp_path: Path):
    source = tmp_path / "receptor.pdb"
    _water_ions_only(source)
    clean = tmp_path / "clean.pdb"

    summary = gromacs.sanitize_pdb(source, clean)

    assert summary["dropped_hetero_ligands"] == []
    assert summary["dropped_hetatm_count"] == 6


def test_apo_input_guards_record_warning_and_stdout(tmp_path: Path, capsys):
    source = tmp_path / "receptor.pdb"
    _ligand_with_hetero(source)
    clean = tmp_path / "clean.pdb"
    summary = gromacs.sanitize_pdb(source, clean)

    guards = gromacs.evaluate_input_guards(clean, summary)

    assert guards["dropped_hetero_ligands"] == [
        {"resname": "AQ4", "chain": "A", "resseq": "401", "heavy_atoms": 6}
    ]
    assert guards["ligand_receptor_min_distance_angstrom"] is None
    assert len(guards["warnings"]) == 1
    warning = guards["warnings"][0]
    assert "co-crystallized" in warning
    assert "apo" in warning
    assert "ligand_sdf" in warning
    assert "WARNING" in capsys.readouterr().out


def test_apo_input_guards_do_not_warn_for_water_and_ions_only(tmp_path: Path):
    source = tmp_path / "receptor.pdb"
    _water_ions_only(source)
    clean = tmp_path / "clean.pdb"
    summary = gromacs.sanitize_pdb(source, clean)

    guards = gromacs.evaluate_input_guards(clean, summary)

    assert guards["warnings"] == []
    assert guards["dropped_hetero_ligands"] == []


def test_complex_mode_records_ligand_distance_without_apo_warning(tmp_path: Path):
    source = tmp_path / "receptor.pdb"
    _ligand_with_hetero(source)
    clean = tmp_path / "clean.pdb"
    summary = gromacs.sanitize_pdb(source, clean)
    ligand = tmp_path / "ligand.sdf"
    _write_sdf(ligand, DOCKED_POSE)

    guards = gromacs.evaluate_input_guards(clean, summary, ligand_sdf=ligand)

    assert guards["warnings"] == []
    assert guards["dropped_hetero_ligands"] == [
        {"resname": "AQ4", "chain": "A", "resseq": "401", "heavy_atoms": 6}
    ]
    assert guards["ligand_receptor_min_distance_angstrom"] == pytest.approx(2.5, abs=1e-3)


def test_input_guards_skip_distance_for_custom_mode0(tmp_path: Path):
    source = tmp_path / "receptor.pdb"
    _ligand_with_hetero(source)
    clean = tmp_path / "clean.pdb"
    summary = gromacs.sanitize_pdb(source, clean)
    ligand = tmp_path / "ligand.sdf"
    _write_sdf(ligand, DISTANT_POSE)

    guards = gromacs.evaluate_input_guards(
        clean,
        summary,
        ligand_sdf=ligand,
        custom_itp=tmp_path / "ligand.itp",
    )

    assert guards["warnings"] == []
    assert guards["ligand_receptor_min_distance_angstrom"] is None


@pytest.mark.parametrize(
    "suffix,writer",
    [(".sdf", _write_sdf), (".mol", _write_sdf), (".pdb", _write_pdb), (".mol2", _write_mol2)],
)
def test_geometry_accepts_docked_pose(tmp_path: Path, suffix: str, writer):
    receptor = tmp_path / "protein_clean.pdb"
    _write_receptor(receptor)
    ligand = tmp_path / f"ligand{suffix}"
    writer(ligand, DOCKED_POSE)

    geometry = gromacs.check_receptor_ligand_geometry(receptor, ligand)

    assert geometry["min_distance_angstrom"] == pytest.approx(2.5, abs=1e-3)
    assert geometry["ligand_heavy_atoms"] == 4
    assert geometry["receptor_heavy_atoms"] == 2


@pytest.mark.parametrize(
    "suffix,writer",
    [(".sdf", _write_sdf), (".pdb", _write_pdb)],
)
@pytest.mark.parametrize(
    "atoms,message",
    [
        (DISTANT_POSE, "binding pocket"),
        (CLASH_POSE, "overlap"),
        (FLAT_2D_POSE, "flat/2D"),
        (ALL_ZERO_POSE, "all zero"),
    ],
)
def test_geometry_rejects_invalid_poses(tmp_path: Path, suffix, writer, atoms, message):
    receptor = tmp_path / "protein_clean.pdb"
    _write_receptor(receptor)
    ligand = tmp_path / f"ligand{suffix}"
    writer(ligand, atoms)

    with pytest.raises(SystemExit, match=message):
        gromacs.check_receptor_ligand_geometry(receptor, ligand)


def test_validate_ligand_3d_rejects_empty_and_flat_coordinates():
    with pytest.raises(SystemExit, match="no heavy-atom"):
        gromacs.validate_ligand_3d([])
    with pytest.raises(SystemExit, match="flat/2D"):
        gromacs.validate_ligand_3d([("C", x, y, 0.0) for x, y in ((0, 0), (3, 0), (0, 3), (3, 3))])


def test_min_heavy_atom_distance_returns_none_beyond_cutoff():
    protein = [(0.0, 0.0, 0.0)]
    assert gromacs.min_heavy_atom_distance(protein, [(20.0, 20.0, 20.0)]) is None


def test_main_records_input_guard_fields_in_metadata_and_report(tmp_path: Path, monkeypatch):
    input_dir = tmp_path / "input"
    input_dir.mkdir()
    (input_dir / "protein.pdb").write_text(
        "\n".join([
            _pdb_atom("ATOM", 1, "CA", "ALA", "A", 1, 0.0, 0.0, 0.0, "C"),
            "END",
        ]) + "\n",
        encoding="utf-8",
    )
    output_dir = tmp_path / "out"
    output_dir.mkdir()
    params_path = tmp_path / "params.json"
    params_path.write_text(json.dumps({
        "input_files": {"protein_pdb": "protein.pdb"},
        "params": {"nsteps": 2500, "dt": 0.002, "temperature": 300.0},
    }), encoding="utf-8")
    dropped = [{"resname": "AQ4", "chain": "A", "resseq": "401", "heavy_atoms": 6}]
    warning = "The receptor PDB contained co-crystallized ligand(s); use ligand_sdf for complex MD."

    def fake_run_pipeline(protein, work, **kwargs):
        work.mkdir(parents=True, exist_ok=True)
        (work / "topology.pdb").write_text("ATOM      1  CA  ALA A   1       0.000   0.000   0.000\n", encoding="utf-8")
        (work / "trajectory.dcd").write_bytes(b"dcd")
        xtc = work / "md.xtc"
        xtc.write_bytes(b"xtc")
        gro = work / "md.gro"
        gro.write_text("gro\n", encoding="utf-8")
        return {
            "duration_ns": 5.0,
            "trajectory_xtc": str(xtc),
            "trajectory_gro": str(gro),
            "ligand": None,
            "warnings": [warning],
            "dropped_hetero_ligands": dropped,
            "ligand_receptor_min_distance_angstrom": 2.5,
        }

    monkeypatch.setattr(gromacs, "run_pipeline", fake_run_pipeline)
    monkeypatch.setattr(gromacs, "write_analysis_csv", lambda work, target, **kw: Path(target).write_text("time\n"))
    monkeypatch.setattr(gromacs, "write_rmsf_csv", lambda *args, **kwargs: False)
    monkeypatch.setattr(
        gromacs, "run_interactions_postprocess",
        lambda *args, **kwargs: {"mode": "skipped", "engine": "skipped", "summary": {}},
    )
    monkeypatch.setattr(
        gromacs, "run_trajectory_movie_postprocess",
        lambda *args, **kwargs: gromacs._empty_movie_summary([]),
    )
    monkeypatch.setattr(sys, "argv", [
        "gromacs_platform.py", "--task-id", "t1",
        "--input-dir", str(input_dir), "--output-dir", str(output_dir),
        "--params-json", str(params_path), "--work-dir", str(tmp_path / "work"),
    ])

    class _ExitCalled(Exception):
        pass

    monkeypatch.setattr(gromacs.os, "_exit", lambda code: (_ for _ in ()).throw(_ExitCalled(code)))
    with pytest.raises(_ExitCalled):
        gromacs.main()

    metadata = json.loads((output_dir / "artifacts" / "metadata.json").read_text(encoding="utf-8"))
    report = json.loads((output_dir / "artifacts" / "report.json").read_text(encoding="utf-8"))
    for payload in (metadata, report):
        assert payload["dropped_hetero_ligands"] == dropped
        assert payload["ligand_receptor_min_distance_angstrom"] == 2.5
        assert payload["warnings"] == [warning]
