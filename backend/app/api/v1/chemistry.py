"""Chemistry utility APIs (stateless RDKit helpers)."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, File, Form, UploadFile
from starlette.concurrency import run_in_threadpool

from app.auth.dependencies import get_current_user
from app.chemistry.substructure import extract_substructure_smarts
from app.common.exceptions import ValidationException
from app.common.responses import success_response
from app.models.users import User

router = APIRouter()

#: 单个分子文件上限（10 MB），避免无界内存读取。
MAX_STRUCTURE_UPLOAD_BYTES = 10 * 1024 * 1024


def _parse_selected_indices(raw: str) -> list[int]:
    text = (raw or "").strip()
    if not text:
        raise ValidationException("selected_indices 不能为空")
    try:
        parsed = json.loads(text)
    except ValueError:
        parts = [item for item in text.replace(",", " ").split() if item]
        try:
            parsed = [int(item) for item in parts]
        except ValueError as exc:
            raise ValidationException("selected_indices 必须为整数数组或空格/逗号分隔的下标") from exc
    if not isinstance(parsed, list) or any(
        not isinstance(item, int) or isinstance(item, bool) for item in parsed
    ):
        raise ValidationException("selected_indices 必须为整数数组")
    return parsed


@router.post("/substructure-smarts", summary="根据选中原子生成重原子子结构 SMARTS")
async def generate_substructure_smarts(
    file: UploadFile = File(..., description="模板分子文件（SDF / MOL / MOL2 / PDB）"),
    selected_indices: str = Form(..., description="0 基原子下标 JSON 数组或空格/逗号分隔字符串"),
    _current_user: User = Depends(get_current_user),
):
    """解析上传分子文件并基于选中的重原子下标返回规范 SMARTS（剔除显式氢）。"""
    indices = _parse_selected_indices(selected_indices)
    content = await file.read(MAX_STRUCTURE_UPLOAD_BYTES + 1)
    if len(content) > MAX_STRUCTURE_UPLOAD_BYTES:
        raise ValidationException("分子文件大小不能超过 10 MB")
    filename = file.filename or "ligand.sdf"
    result = await run_in_threadpool(
        extract_substructure_smarts, content, filename, indices
    )
    return success_response(
        data={
            "smarts": result.smarts,
            "smiles": result.smiles,
            "selected_heavy_indices": result.selected_heavy_indices,
            "atom_count": result.atom_count,
            "heavy_atom_count": result.heavy_atom_count,
        }
    )
