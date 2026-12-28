"""RDKit-backed substructure SMARTS extraction for template docking.

输入分子文件保留原始原子顺序（``removeHs=False``），确保前端画板传来的 0 基
``selected_indices`` 与原始 SDF/MOL/MOL2/PDB 文件严格对齐；随后过滤显式氢原子，
仅基于所选重原子子图生成规范 SMARTS（及可选的可读 SMILES）。

约定与边界：
- ``isomericSmarts=False`` 为刻意选择：模板母核约束不希望因手性标记（``@``/``@@``）
  过度收紧匹配范围；
- PDB / MOL2 建议提供单分子、无 AltLoc 的结构，避免解析器丢弃重复原子导致行序与原子下标偏差。
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any, Sequence

from app.chemistry.conversion import first_sdf_record_bytes
from app.common.exceptions import ValidationException

SUPPORTED_EXTENSIONS = frozenset({"sdf", "sd", "mol", "mol2", "pdb"})


@dataclass(frozen=True)
class SubstructureSmartsResult:
    """子结构 SMARTS 提取结果。"""

    smarts: str
    smiles: str | None
    selected_heavy_indices: list[int]
    atom_count: int
    heavy_atom_count: int


def _require_rdkit() -> Any:
    try:
        from rdkit import Chem
    except Exception as exc:  # pragma: no cover - 依赖缺失路径
        raise ValidationException("服务器未安装 RDKit，无法生成子结构 SMARTS") from exc
    return Chem


def _finalize_unsanitized(Chem: Any, mol: Any) -> Any:
    """尝试对 sanitize=False 解析得到的分子补齐价态与芳香性，失败时统一转 4xx 校验错误。"""
    try:
        Chem.SanitizeMol(mol)
    except Exception:
        try:
            mol.UpdatePropertyCache(strict=False)
            Chem.SetAromaticity(mol)
        except Exception as exc:
            raise ValidationException("无法解析上传的分子文件，请检查文件格式与结构完整性") from exc
    return mol


def _load_molecule(content: bytes, filename: str) -> Any:
    Chem = _require_rdkit()
    if not content or not content.strip():
        raise ValidationException("分子文件内容为空")

    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValidationException("仅支持 SDF / MOL / MOL2 / PDB 格式的分子文件")

    mol = None
    if ext in {"sdf", "sd", "mol"}:
        record = first_sdf_record_bytes(content)
        supplier = Chem.ForwardSDMolSupplier(
            io.BytesIO(record),
            sanitize=True,
            removeHs=False,
            strictParsing=False,
        )
        for candidate in supplier:
            if candidate is not None and candidate.GetNumAtoms() > 0:
                mol = candidate
                break
        if mol is None:
            raw_supplier = Chem.ForwardSDMolSupplier(
                io.BytesIO(record),
                sanitize=False,
                removeHs=False,
                strictParsing=False,
            )
            for candidate in raw_supplier:
                if candidate is not None and candidate.GetNumAtoms() > 0:
                    mol = candidate
                    break
            if mol is not None:
                mol = _finalize_unsanitized(Chem, mol)
    elif ext == "mol2":
        text = content.decode("utf-8", errors="replace")
        mol = Chem.MolFromMol2Block(text, sanitize=True, removeHs=False)
        if mol is None:
            mol = Chem.MolFromMol2Block(text, sanitize=False, removeHs=False)
            if mol is not None:
                mol = _finalize_unsanitized(Chem, mol)
    elif ext == "pdb":
        text = content.decode("utf-8", errors="replace")
        mol = Chem.MolFromPDBBlock(text, sanitize=True, removeHs=False)
        if mol is None:
            mol = Chem.MolFromPDBBlock(text, sanitize=False, removeHs=False)
            if mol is not None:
                mol = _finalize_unsanitized(Chem, mol)

    if mol is None or mol.GetNumAtoms() == 0:
        raise ValidationException("无法解析上传的分子文件，请检查文件格式与结构完整性")
    return mol


def extract_substructure_smarts(
    content: bytes,
    filename: str,
    selected_indices: Sequence[int],
) -> SubstructureSmartsResult:
    """根据原始 0 基原子下标生成重原子子结构 SMARTS。"""
    Chem = _require_rdkit()
    mol = _load_molecule(content, filename)
    atom_count = mol.GetNumAtoms()
    heavy_atom_count = sum(1 for atom in mol.GetAtoms() if atom.GetAtomicNum() > 1)

    unique_indices = sorted(set(selected_indices))
    if not unique_indices:
        raise ValidationException("请至少选择一个重原子")

    for idx in unique_indices:
        if not isinstance(idx, int) or isinstance(idx, bool) or idx < 0 or idx >= atom_count:
            raise ValidationException(
                f"原子下标 {idx} 超出范围（有效区间 0..{atom_count - 1}）"
            )

    heavy_selected = [
        idx for idx in unique_indices if mol.GetAtomWithIdx(idx).GetAtomicNum() > 1
    ]
    if not heavy_selected:
        raise ValidationException("选区仅包含氢原子，请至少选择一个重原子")

    smarts = Chem.MolFragmentToSmarts(
        mol,
        atomsToUse=heavy_selected,
        isomericSmarts=False,
    )
    if not smarts or Chem.MolFromSmarts(smarts) is None:
        raise ValidationException("未能为当前选区生成有效的子结构 SMARTS")

    smiles: str | None = None
    try:
        candidate = Chem.MolFragmentToSmiles(
            mol,
            atomsToUse=heavy_selected,
            isomericSmiles=False,
        )
        if candidate and Chem.MolFromSmiles(candidate) is not None:
            smiles = candidate
    except Exception:
        smiles = None

    return SubstructureSmartsResult(
        smarts=smarts,
        smiles=smiles,
        selected_heavy_indices=heavy_selected,
        atom_count=atom_count,
        heavy_atom_count=heavy_atom_count,
    )
