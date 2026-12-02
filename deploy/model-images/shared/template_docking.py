"""Shared RDKit template conformer generation and pose filtering for docking."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from math import isfinite, sqrt

from rdkit import Chem
from rdkit.Chem import AllChem, rdFMCS, rdMolAlign, rdqueries, rdShapeHelpers

try:
    from rdkit.Chem import rdShapeAlign
except ImportError:  # Older RDKit builds do not ship this module.
    rdShapeAlign = None


@dataclass(frozen=True)
class CoreMatchResult:
    template_atom_indices: tuple[int, ...]
    target_atom_indices: tuple[int, ...]


@dataclass(frozen=True)
class TemplateConformerBundle:
    conformers: list[Chem.Mol]
    template_atom_indices: tuple[int, ...]
    target_atom_indices: tuple[int, ...]
    mode: str
    fallback_count: int = 0
    shape_scores: tuple[float, ...] = ()


@dataclass(frozen=True)
class CoreFilterResult:
    passed_mols: list[Chem.Mol]
    rejected_count: int
    rmsd_values: list[float]


def match_template_core(
    template_mol: Chem.Mol,
    target_mol: Chem.Mol,
    *,
    core_smarts: str | None = None,
    min_core_atoms: int = 5,
) -> CoreMatchResult:
    """Return paired heavy-atom indices into the original input molecules."""
    if min_core_atoms < 1:
        raise ValueError("min_core_atoms must be positive")

    if core_smarts is None:
        # Explicit hydrogens should not influence the choice of the common core.
        mcs = rdFMCS.FindMCS(
            [Chem.RemoveAllHs(template_mol), Chem.RemoveAllHs(target_mol)],
            ringMatchesRingOnly=True,
            completeRingsOnly=True,
            matchValences=False,
        )
        query = Chem.MolFromSmarts(mcs.smartsString) if mcs.numAtoms else None
    else:
        query = Chem.MolFromSmarts(core_smarts)
        if query is None or query.GetNumAtoms() == 0:
            raise ValueError("core_smarts must be a valid, non-empty SMARTS pattern")

    pairs = tuple(
        (i, j)
        for i, j in zip(
            template_mol.GetSubstructMatch(query) if query is not None else (),
            target_mol.GetSubstructMatch(query) if query is not None else (),
        )
        if template_mol.GetAtomWithIdx(i).GetAtomicNum() > 1
        and target_mol.GetAtomWithIdx(j).GetAtomicNum() > 1
    )
    if len(pairs) < min_core_atoms:
        raise ValueError(f"Matched only {len(pairs)} heavy core atoms; need at least {min_core_atoms}")
    return CoreMatchResult(tuple(i for i, _ in pairs), tuple(j for _, j in pairs))


def _get_3d_conformer(mol: Chem.Mol, name: str) -> Chem.Conformer:
    if not mol.GetNumConformers() or not mol.GetConformer().Is3D():
        raise ValueError(f"{name} must have a 3D conformer")
    return mol.GetConformer()


def _force_field(mol: Chem.Mol, confId: int = -1):
    properties = AllChem.MMFFGetMoleculeProperties(mol)
    if properties is not None:
        return AllChem.MMFFGetMoleculeForceField(mol, properties, confId=confId)
    if AllChem.UFFHasAllMoleculeParams(mol):
        return AllChem.UFFGetMoleculeForceField(mol, confId=confId)
    raise ValueError("Target molecule has neither MMFF nor UFF parameters")


def _mapped_core(
    template_conf: Chem.Conformer, match: CoreMatchResult, target: Chem.Mol
) -> tuple[Chem.Mol, str]:
    # ConstrainedEmbed performs its own substructure match. Unique atom-property
    # queries make it use exactly our mapping even when the core is symmetric.
    prop = "_TemplateDockingCoreIndex"
    while any(atom.HasProp(prop) for atom in target.GetAtoms()):
        prop += "_"
    query = Chem.RWMol()
    conf = Chem.Conformer(len(match.template_atom_indices))
    for order, (i, j) in enumerate(zip(match.template_atom_indices, match.target_atom_indices)):
        target.GetAtomWithIdx(j).SetIntProp(prop, order)
        query.AddAtom(rdqueries.HasIntPropWithValueQueryAtom(prop, order))
        conf.SetAtomPosition(order, template_conf.GetAtomPosition(i))
    query.AddConformer(conf)
    return query.GetMol(), prop


def _etkdg(seed: int):
    params = AllChem.ETKDGv3()
    params.randomSeed = seed
    return params


def _generate_mcs_conformers(
    template: Chem.Mol, target: Chem.Mol, match: CoreMatchResult, num_confs: int, seed: int
) -> TemplateConformerBundle:
    core, core_prop = _mapped_core(template.GetConformer(), match, target)
    atom_map = list(zip(match.target_atom_indices, match.template_atom_indices))
    conformers = []
    fallback_count = 0
    for offset in range(num_confs):
        conf_seed = (seed + offset) % (2**31)
        for use_tethers in (False, True):
            try:
                pose = AllChem.ConstrainedEmbed(
                    Chem.Mol(target), core, useTethers=use_tethers,
                    randomseed=conf_seed, getForceField=_force_field,
                )
            except (ValueError, RuntimeError):
                continue
            fallback_used = False
            break
        else:
            pose = Chem.Mol(target)
            if AllChem.EmbedMolecule(pose, _etkdg(conf_seed)) < 0:
                raise ValueError(f"Could not generate 3D conformer {offset + 1} with ETKDGv3")
            rdMolAlign.AlignMol(pose, template, atomMap=atom_map)
            ff = _force_field(pose)
            for idx in match.target_atom_indices:
                ff.AddFixedPoint(idx)
            ff.Initialize()
            ff.Minimize(maxIts=200)
            fallback_count += 1
            fallback_used = True

        for idx in match.target_atom_indices:
            pose.GetAtomWithIdx(idx).ClearProp(core_prop)
        pose.SetBoolProp("fallback_used", fallback_used)
        conformers.append(pose)

    return TemplateConformerBundle(
        conformers, match.template_atom_indices, match.target_atom_indices,
        "mcs", fallback_count,
    )


def _generate_shape_conformers(
    template: Chem.Mol, target: Chem.Mol, num_confs: int, seed: int
) -> TemplateConformerBundle:
    # Embed a larger pool so ranking can select the best poses rather than just reorder them.
    conf_ids = AllChem.EmbedMultipleConfs(target, 2 * num_confs, _etkdg(seed))
    if len(conf_ids) == 0:
        raise ValueError("Could not generate any shape conformers with ETKDGv3")

    shape_align = getattr(rdShapeAlign, "AlignMol", None)
    ranked = []
    for conf_id in conf_ids:
        pose = Chem.Mol(target, confId=conf_id)
        if shape_align is not None:
            score, _ = shape_align(template, pose, useColors=False)
        else:
            rdMolAlign.GetO3A(pose, template).Align()
            score = 1.0 - rdShapeHelpers.ShapeTanimotoDist(template, pose)
        ranked.append((score, pose))
    ranked.sort(key=lambda item: item[0], reverse=True)
    best = ranked[:num_confs]
    return TemplateConformerBundle(
        [pose for _, pose in best], (), (), "shape",
        shape_scores=tuple(score for score, _ in best),
    )


def generate_template_conformers(
    template_mol: Chem.Mol,
    target_mol: Chem.Mol,
    *,
    mode: str = "mcs",
    core_smarts: str | None = None,
    num_confs: int = 10,
    seed: int = 42,
    min_core_atoms: int = 5,
) -> TemplateConformerBundle:
    """Generate single-conformer molecules aligned to the template's 3D frame.

    Existing target atom indices are preserved; added hydrogens are appended.
    Shape mode has no atom mapping and can return fewer poses if embedding does.
    Neither input molecule is changed.
    """
    if mode not in ("mcs", "shape"):
        raise ValueError(f"Unknown template docking mode: {mode!r}")
    if num_confs < 1:
        raise ValueError("num_confs must be positive")
    if not 0 <= seed < 2**31:
        raise ValueError("seed must be between 0 and 2**31 - 1")
    _get_3d_conformer(template_mol, "template_mol")

    if mode == "mcs":
        match = match_template_core(
            template_mol, target_mol, core_smarts=core_smarts, min_core_atoms=min_core_atoms,
        )
        target = Chem.AddHs(target_mol)
        target.RemoveAllConformers()
        return _generate_mcs_conformers(template_mol, target, match, num_confs, seed)

    target = Chem.AddHs(target_mol)
    target.RemoveAllConformers()
    # Some RDKit alignment implementations compute properties on the reference.
    return _generate_shape_conformers(Chem.Mol(template_mol), target, num_confs, seed)


def compute_in_place_core_rmsd(
    template_mol: Chem.Mol,
    docked_mol: Chem.Mol,
    template_indices: Sequence[int],
    target_indices: Sequence[int],
) -> float:
    """Measure RMSD in Å in the current coordinates, without fitting either pose."""
    if len(template_indices) == 0 or len(template_indices) != len(target_indices):
        raise ValueError("Core index sequences must be non-empty and have the same length")
    template = _get_3d_conformer(template_mol, "template_mol")
    docked = _get_3d_conformer(docked_mol, "docked_mol")
    squared_sum = 0.0
    for i, j in zip(template_indices, target_indices):
        if not (0 <= i < template.GetNumAtoms() and 0 <= j < docked.GetNumAtoms()):
            raise ValueError(f"Core atom index out of range: template={i}, target={j}")
        displacement = template.GetAtomPosition(int(i)) - docked.GetAtomPosition(int(j))
        squared_sum += displacement.LengthSq()
    return sqrt(squared_sum / len(template_indices))


def filter_poses_by_core_rmsd(
    template_mol: Chem.Mol,
    docked_mols: Sequence[Chem.Mol],
    template_indices: Sequence[int],
    target_indices: Sequence[int],
    *,
    max_core_rmsd: float = 2.0,
) -> CoreFilterResult:
    """Annotate each input pose and return those at or below the RMSD threshold."""
    if not isfinite(max_core_rmsd) or max_core_rmsd < 0:
        raise ValueError("max_core_rmsd must be finite and non-negative")
    passed_mols = []
    rmsd_values = []
    for mol in docked_mols:
        rmsd = compute_in_place_core_rmsd(template_mol, mol, template_indices, target_indices)
        mol.SetProp("core_rmsd", str(rmsd))
        rmsd_values.append(rmsd)
        if rmsd <= max_core_rmsd:
            passed_mols.append(mol)
    return CoreFilterResult(passed_mols, len(rmsd_values) - len(passed_mols), rmsd_values)
