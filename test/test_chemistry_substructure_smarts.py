"""Unit and API tests for RDKit substructure SMARTS extraction."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx
import pytest
from rdkit import Chem

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.auth.dependencies import get_current_user  # noqa: E402
from app.chemistry.substructure import extract_substructure_smarts  # noqa: E402
from app.common.exceptions import ValidationException  # noqa: E402
from app.main import app  # noqa: E402
from app.models.users import User, UserRole  # noqa: E402


def _make_benzamide_sdf(*, with_hs: bool) -> tuple[bytes, list[int], int]:
    """Return SDF bytes, benzene ring heavy-atom indices, and total atom count."""
    base = Chem.MolFromSmiles("c1ccc(cc1)C(=O)Nc2ccccc2")
    mol = Chem.AddHs(base) if with_hs else base
    from rdkit.Chem import AllChem

    AllChem.Compute2DCoords(mol)
    sdf = (Chem.MolToMolBlock(mol) + "$$$$\n").encode("utf-8")
    ring_atoms = list(mol.GetRingInfo().AtomRings()[0])
    return sdf, ring_atoms, mol.GetNumAtoms()


def _make_dummy_user() -> User:
    return User(
        id="user-chem-test",
        email="chem@example.invalid",
        username="chem_tester",
        password_hash="hashed",
        role=UserRole.USER.value,
    )


def test_extract_smarts_without_explicit_hs():
    sdf, ring, total = _make_benzamide_sdf(with_hs=False)
    result = extract_substructure_smarts(sdf, "benzamide.sdf", ring)
    pattern = Chem.MolFromSmarts(result.smarts)
    assert pattern is not None
    assert "[#1]" not in result.smarts
    assert result.atom_count == total
    assert result.heavy_atom_count == total
    assert result.selected_heavy_indices == sorted(ring)
    assert Chem.MolFromSmiles("Fc1ccc(cc1)C(=O)N").HasSubstructMatch(pattern)


def test_extract_smarts_with_explicit_hs_preserves_original_indices():
    sdf, ring, total = _make_benzamide_sdf(with_hs=True)
    # Include an explicit H atom index in the selection; backend must ignore H without shifting heavy indices.
    mol = Chem.MolFromMolBlock(sdf.decode("utf-8"), removeHs=False)
    h_idx = next(a.GetIdx() for a in mol.GetAtoms() if a.GetAtomicNum() == 1)
    result = extract_substructure_smarts(sdf, "benzamide_h.sdf", [*ring, h_idx])
    assert result.atom_count == total
    assert result.heavy_atom_count < total
    assert h_idx not in result.selected_heavy_indices
    assert result.selected_heavy_indices == sorted(ring)
    assert "[#1]" not in result.smarts
    assert Chem.MolFromSmarts(result.smarts) is not None


def test_extract_smarts_partial_ring_produces_valid_smarts():
    sdf, ring, _ = _make_benzamide_sdf(with_hs=False)
    subset = ring[:4]
    result = extract_substructure_smarts(sdf, "partial.sdf", subset)
    assert Chem.MolFromSmarts(result.smarts) is not None
    assert result.selected_heavy_indices == sorted(subset)


def test_extract_smarts_rejects_hydrogen_only_and_out_of_range():
    sdf, _, total = _make_benzamide_sdf(with_hs=True)
    mol = Chem.MolFromMolBlock(sdf.decode("utf-8"), removeHs=False)
    h_idx = next(a.GetIdx() for a in mol.GetAtoms() if a.GetAtomicNum() == 1)

    with pytest.raises(ValidationException, match="氢原子"):
        extract_substructure_smarts(sdf, "h_only.sdf", [h_idx])

    with pytest.raises(ValidationException, match="超出范围"):
        extract_substructure_smarts(sdf, "oob.sdf", [total + 5])

    with pytest.raises(ValidationException, match="仅支持"):
        extract_substructure_smarts(b"CCO", "bad.smi", [0])


def test_extract_smarts_from_mol2():
    mol2 = (
        "@<TRIPOS>MOLECULE\n"
        "benzene\n"
        "6 6 0 0 0\n"
        "SMALL\n"
        "NO_CHARGES\n"
        "@<TRIPOS>ATOM\n"
        "  1 C1  1.4000  0.0000  0.0000 C.ar 1 UNL 0.0\n"
        "  2 C2  0.7000  1.2124  0.0000 C.ar 1 UNL 0.0\n"
        "  3 C3 -0.7000  1.2124  0.0000 C.ar 1 UNL 0.0\n"
        "  4 C4 -1.4000  0.0000  0.0000 C.ar 1 UNL 0.0\n"
        "  5 C5 -0.7000 -1.2124  0.0000 C.ar 1 UNL 0.0\n"
        "  6 C6  0.7000 -1.2124  0.0000 C.ar 1 UNL 0.0\n"
        "@<TRIPOS>BOND\n"
        "  1 1 2 ar\n"
        "  2 2 3 ar\n"
        "  3 3 4 ar\n"
        "  4 4 5 ar\n"
        "  5 5 6 ar\n"
        "  6 6 1 ar\n"
    ).encode("utf-8")
    result = extract_substructure_smarts(mol2, "benzene.mol2", [0, 1, 2, 3, 4, 5])
    pattern = Chem.MolFromSmarts(result.smarts)
    assert pattern is not None
    assert pattern.GetNumAtoms() == 6
    assert result.heavy_atom_count == 6
    assert result.selected_heavy_indices == [0, 1, 2, 3, 4, 5]


def test_extract_smarts_from_pdb():
    base = Chem.MolFromSmiles("c1ccccc1")
    from rdkit.Chem import AllChem

    AllChem.EmbedMolecule(base, randomSeed=42)
    pdb = Chem.MolToPDBBlock(base).encode("utf-8")
    result = extract_substructure_smarts(pdb, "benzene.pdb", [0, 1, 2, 3, 4, 5])
    assert Chem.MolFromSmarts(result.smarts) is not None
    assert result.heavy_atom_count == 6


@pytest.mark.asyncio
async def test_api_substructure_smarts_endpoint_and_auth():
    sdf, ring, _ = _make_benzamide_sdf(with_hs=True)

    # Unauthenticated request must fail closed
    previous = app.dependency_overrides.pop(get_current_user, None)
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            unauth = await client.post(
                "/api/v1/chemistry/substructure-smarts",
                files={"file": ("template.sdf", sdf, "chemical/x-mdl-sdfile")},
                data={"selected_indices": json.dumps(ring)},
            )
        assert unauth.status_code == 401

        app.dependency_overrides[get_current_user] = _make_dummy_user
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            resp = await client.post(
                "/api/v1/chemistry/substructure-smarts",
                files={"file": ("template.sdf", sdf, "chemical/x-mdl-sdfile")},
                data={"selected_indices": json.dumps(ring)},
            )
            bad = await client.post(
                "/api/v1/chemistry/substructure-smarts",
                files={"file": ("template.sdf", sdf, "chemical/x-mdl-sdfile")},
                data={"selected_indices": "not-json-or-ints"},
            )
    finally:
        if previous is not None:
            app.dependency_overrides[get_current_user] = previous
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert resp.status_code == 200
    payload = resp.json()["data"]
    assert Chem.MolFromSmarts(payload["smarts"]) is not None
    assert payload["selected_heavy_indices"] == sorted(ring)
    assert "[#1]" not in payload["smarts"]
    assert bad.status_code in (400, 422)
