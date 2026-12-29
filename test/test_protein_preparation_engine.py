"""Protein preparation engine tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.protein_preparation import engine
from app.schemas.protein_preparation import ProteinPreparationOptions


def test_prepare_protein_removes_water_and_returns_requested_roles(tmp_path, monkeypatch):
    source = tmp_path / "raw.pdb"
    source.write_text(
        "ATOM      1  N   ALA A   1       0.000   0.000   0.000\n"
        "HETATM    2  O   HOH A 101       1.000   1.000   1.000\n"
        "END\n",
        encoding="utf-8",
    )

    def fake_convert(prepared_pdb: Path, receptor_pdbqt: Path, *, rigid: bool):
        assert rigid is True
        assert "HOH" not in prepared_pdb.read_text(encoding="utf-8")
        receptor_pdbqt.write_text("REMARK receptor pdbqt\n", encoding="utf-8")

    monkeypatch.setattr(engine, "convert_prepared_pdb_to_pdbqt", fake_convert)
    # 缺 obabel 时引擎会跳过 PDBQT（只记 warning），这条用例要覆盖「有 obabel」那条路
    monkeypatch.setattr(engine.shutil, "which", lambda name: "/usr/bin/obabel")
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(remove_water=True),
        advanced_options={"chain_selection": ["A"]},
        output_dir=tmp_path / "out",
    )

    assert set(result.files) == {"prepared_pdb", "receptor_pdbqt"}
    assert "HOH" not in result.files["prepared_pdb"].path.read_text(encoding="utf-8")
    assert result.files["receptor_pdbqt"].content_type == "chemical/x-pdbqt"
    assert result.report["options"]["ph"] == 7.4
    assert result.report["advanced_options"] == {"chain_selection": ["A"]}


def test_prepare_protein_can_emit_prepared_pdb_without_external_conversion(tmp_path, monkeypatch):
    source = tmp_path / "raw.pdb"
    source.write_text(
        "ATOM      1  N   ALA A   1       0.000   0.000   0.000\n"
        "HETATM    2  O   WAT A 101       1.000   1.000   1.000\n"
        "END\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("未安装开源蛋白修复依赖 PDBFixer，请安装 backend/requirements.txt")
        ),
    )
    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        advanced_options=None,
        output_dir=tmp_path / "out",
    )

    assert set(result.files) == {"prepared_pdb"}
    assert "WAT" not in result.files["prepared_pdb"].path.read_text(encoding="utf-8")
    assert result.report["fallback_reason"] == "未安装开源蛋白修复依赖 PDBFixer，请安装 backend/requirements.txt"
    assert result.warnings


def test_prepare_protein_auto_fallback_reports_unexecuted_advanced_steps(tmp_path, monkeypatch):
    source = tmp_path / "raw.pdb"
    source.write_text(
        "ATOM      1  N   ALA A   1       0.000   0.000   0.000\n"
        "END\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out",
    )

    assert result.report["fallback_reason"] == "PDBFixer 不可用"
    assert result.report["warnings"] == result.warnings
    assert any("缺失侧链" in warning for warning in result.warnings)
    assert any("能量最小化" in warning for warning in result.warnings)


def test_convert_prepared_pdb_to_pdbqt_uses_rigid_openbabel_option(
    tmp_path,
    monkeypatch,
):
    source = tmp_path / "prepared.pdb"
    target = tmp_path / "receptor.pdbqt"
    source.write_text("ATOM      1  N   ALA A   1       0.000   0.000   0.000\nEND\n")
    captured: dict[str, list[str]] = {}

    class FakeCompletedProcess:
        returncode = 0
        stdout = ""
        stderr = ""

    def fake_run(argv, *, capture_output, text, check):
        captured["argv"] = argv
        target.write_text("REMARK receptor pdbqt\n", encoding="utf-8")
        return FakeCompletedProcess()

    monkeypatch.setattr(engine.shutil, "which", lambda name: "/usr/bin/obabel")
    monkeypatch.setattr(engine.subprocess, "run", fake_run)

    engine.convert_prepared_pdb_to_pdbqt(source, target, rigid=True)

    assert captured["argv"] == [
        "/usr/bin/obabel",
        "-ipdb",
        str(source),
        "-opdbqt",
        "-O",
        str(target),
        "-xr",
    ]


def test_prepare_protein_report_declares_open_source_backend(tmp_path, monkeypatch):
    source = tmp_path / "raw.pdb"
    source.write_text("ATOM      1  N   ALA A   1       0.000   0.000   0.000\nEND\n")
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out",
    )

    assert result.report["engine"] == "open-source-basic-fallback"
    assert result.report["implementation"] == "open-source"
    assert result.report["status"] == "degraded"


def test_prepare_protein_keeps_prepared_pdb_when_obabel_is_missing(tmp_path, monkeypatch):
    """缺 obabel 只该少一个 PDBQT 产物，不该把整次制备判为失败。

    真机现象：结构详情页点「结构准备」，任务 10 秒就 failed，错误是
    「未知错误：蛋白制备需要 obabel 将 prepared PDB 转为 receptor PDBQT」——
    而 prepared.pdb 其实已经算出来了。环境缺件要写进 warnings / missing_tools，
    让用户看到「产物在、对接准备没做完」，而不是一句失败。
    """
    source = tmp_path / "raw.pdb"
    source.write_text("ATOM      1  N   ALA A   1       0.000   0.000   0.000\nEND\n")
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )
    monkeypatch.setattr(engine.shutil, "which", lambda name: None)

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb", "receptor_pdbqt"]),
        output_dir=tmp_path / "out",
    )

    assert set(result.files) == {"prepared_pdb"}
    assert result.files["prepared_pdb"].path.exists()
    assert result.report["missing_tools"] == ["obabel"]
    assert result.report["status"] == "degraded"
    assert any("obabel" in warning for warning in result.warnings)


def test_prepare_protein_extracts_ligand_skips_buffer_and_water_with_sdf(tmp_path, monkeypatch):
    source = tmp_path / "complex.pdb"
    source.write_text(
        "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \n"
        "HETATM    2  C1  AQ4 A 999      10.000   0.000   0.000  1.00 15.00           C  \n"
        "HETATM    3  C2  AQ4 A 999      11.500   0.000   0.000  1.00 15.00           C  \n"
        "HETATM    4  O1  AQ4 A 999      12.500   1.000   0.000  1.00 15.00           O  \n"
        "HETATM    5  S   SO4 A1001      20.000  20.000  20.000  1.00 30.00           S  \n"
        "HETATM    6  O   HOH A2001       5.000   5.000   5.000  1.00 30.00           O  \n"
        "CONECT    2    1    3\n"
        "CONECT    3    2    4\n"
        "CONECT    5    6\n"
        "END\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out",
    )

    assert "prepared_pdb" in result.files
    assert "ligand_pdb" in result.files
    prepared_text = result.files["prepared_pdb"].path.read_text(encoding="utf-8")
    assert "AQ4" not in prepared_text
    assert "SO4" not in prepared_text
    assert "HOH" not in prepared_text

    ligand_text = result.files["ligand_pdb"].path.read_text(encoding="utf-8")
    assert "AQ4" in ligand_text
    assert "ATOM" not in ligand_text
    assert "SO4" not in ligand_text
    assert "HOH" not in ligand_text
    assert "CONECT    2    3" in ligand_text
    assert "CONECT    2    1" not in ligand_text
    assert "CONECT    5" not in ligand_text

    assert len(result.report["extracted_ligands"]) == 1
    meta = result.report["extracted_ligands"][0]
    assert meta["res_name"] == "AQ4"
    assert meta["atom_count"] == 3
    assert meta["is_primary"] is True
    assert meta["center"] == {"x": 11.333, "y": 0.333, "z": 0.0}
    assert result.report["steps"]["extract_ligands"] is True
    # 存在 obabel 时会自动生成保留真实键级的 extracted_ligand.sdf
    if engine.shutil.which("obabel"):
        assert "ligand_sdf" in result.files
        assert result.files["ligand_sdf"].path.stat().st_size > 0


def test_prepare_protein_can_disable_extract_ligands(tmp_path, monkeypatch):
    source = tmp_path / "complex.pdb"
    source.write_text(
        "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \n"
        "HETATM    2  C1  AQ4 A 999      10.000   0.000   0.000  1.00 15.00           C  \n"
        "END\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"], extract_ligands=False),
        output_dir=tmp_path / "out",
    )

    assert set(result.files) == {"prepared_pdb"}
    assert result.report["extracted_ligands"] == []
    assert result.report["steps"]["extract_ligands"] is False


def test_prepare_protein_keeps_ligand_pdb_when_sdf_conversion_fails(tmp_path, monkeypatch):
    source = tmp_path / "complex.pdb"
    source.write_text(
        "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \n"
        "HETATM    2  C1  ZZZ A 999      10.000   0.000   0.000  1.00 15.00           C  \n"
        "END\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )
    monkeypatch.setattr(engine, "_lookup_ccd_smiles", lambda res_name: None)
    monkeypatch.setattr(
        engine,
        "_try_convert_ligand_pdb_to_sdf",
        lambda pdb_path, sdf_path: (False, "模拟 SDF 转换失败（已保留无损 PDB）"),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out",
    )

    assert "ligand_pdb" in result.files
    assert "ligand_sdf" not in result.files
    assert any("SDF 转换失败" in w for w in result.warnings)


def test_prepare_protein_detects_covalent_link_and_warns(tmp_path, monkeypatch):
    source = tmp_path / "covalent.pdb"
    source.write_text(
        "ATOM      1  SG  CYS A 797       0.000   0.000   0.000  1.00 20.00           S  \n"
        "HETATM    2  C31 ZZZ A9001       1.800   0.000   0.000  1.00 15.00           C  \n"
        "HETATM    3  C32 ZZZ A9001       3.300   0.000   0.000  1.00 15.00           C  \n"
        "LINK         SG  CYS A 797                 C31 ZZZ A9001     1555   1555  1.80  \n"
        "CONECT    2    3\n"
        "END\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )
    monkeypatch.setattr(engine, "_lookup_ccd_smiles", lambda res_name: None)
    monkeypatch.setattr(
        engine,
        "_try_convert_ligand_pdb_to_sdf",
        lambda pdb_path, sdf_path: (False, None),
    )

    result = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out",
    )

    assert "ligand_pdb" in result.files
    meta = result.report["extracted_ligands"][0]
    assert meta["covalent"] is True
    assert meta["covalent_links"] == [
        {
            "protein_res_name": "CYS",
            "protein_chain_id": "A",
            "protein_res_seq": "797",
            "protein_ins_code": "",
            "protein_atom": "SG",
            "ligand_atom": "C31",
            "distance_angstrom": 1.8,
        }
    ]
    assert any("共价配体 ZZZ" in w and "CYS A 797 SG" in w for w in result.warnings)


def test_prepare_protein_uses_ccd_index_override_and_reference_smiles_priority(
    tmp_path,
    monkeypatch,
):
    pytest.importorskip("rdkit")
    from rdkit import Chem

    source = tmp_path / "benzene.pdb"
    source.write_text(
        "ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \n"
        "HETATM    2  C1  MYL A 901       1.390   0.000   0.000  1.00 15.00           C  \n"
        "HETATM    3  C2  MYL A 901       0.695   1.204   0.000  1.00 15.00           C  \n"
        "HETATM    4  C3  MYL A 901      -0.695   1.204   0.000  1.00 15.00           C  \n"
        "HETATM    5  C4  MYL A 901      -1.390   0.000   0.000  1.00 15.00           C  \n"
        "HETATM    6  C5  MYL A 901      -0.695  -1.204   0.000  1.00 15.00           C  \n"
        "HETATM    7  C6  MYL A 901       0.695  -1.204   0.000  1.00 15.00           C  \n"
        "CONECT    2    3    7\n"
        "CONECT    3    2    4\n"
        "CONECT    4    3    5\n"
        "CONECT    5    4    6\n"
        "CONECT    6    5    7\n"
        "CONECT    7    6    2\n"
        "END\n",
        encoding="utf-8",
    )
    custom_ccd = tmp_path / "custom_ccd.tsv"
    custom_ccd.write_text("MYL\tc1ccccc1\n", encoding="utf-8")
    monkeypatch.setenv(engine.CCD_INDEX_ENV_VAR, str(custom_ccd))
    monkeypatch.setattr(
        engine,
        "_run_open_source_preparation",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            engine.OpenSourcePreparationUnavailable("PDBFixer 不可用")
        ),
    )

    ccd_res = engine.prepare_protein(
        source,
        ProteinPreparationOptions(output_formats=["prepared_pdb"]),
        output_dir=tmp_path / "out_ccd",
    )
    assert ccd_res.report["extracted_ligands"][0]["bond_order_source"] == "ccd_template"
    mol = Chem.MolFromMolFile(str(ccd_res.files["ligand_sdf"].path), sanitize=True)
    assert mol is not None
    assert Chem.MolToSmiles(mol) == "c1ccccc1"

    ref_res = engine.prepare_protein(
        source,
        ProteinPreparationOptions(
            output_formats=["prepared_pdb"],
            ligand_reference_smiles="C1CCCCC1",
        ),
        output_dir=tmp_path / "out_ref",
    )
    assert ref_res.report["extracted_ligands"][0]["bond_order_source"] == "reference_smiles"
    ref_mol = Chem.MolFromMolFile(str(ref_res.files["ligand_sdf"].path), sanitize=True)
    assert ref_mol is not None
    assert Chem.MolToSmiles(ref_mol) == "C1CCCCC1"

