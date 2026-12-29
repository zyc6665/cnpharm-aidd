import { describe, expect, it } from 'vitest'
import {
  applyMat4ToPoint,
  buildAlignedExportFilename,
  buildComponentExportFilename,
  detectStructureFormat,
  extractPdbLigands,
  extractPdbLigandText,
  extractPdbProteinOnlyText,
  extractPdbResidueText,
  isComparisonArtifactType,
  isIdentityMatrix,
  isSupportedComparisonFile,
  pickNextPyMolColor,
  PYMOL_COLOR_PRESETS,
  selectAlignmentInliers,
  transformPdbCoordinates,
  transformSdfCoordinates,
} from './structure-export'

describe('structure-export helpers', () => {
  it('detects supported structure formats and artifact types', () => {
    expect(detectStructureFormat('1m17.pdb')).toBe('pdb')
    expect(detectStructureFormat('model.CIF')).toBe('mmcif')
    expect(detectStructureFormat('complex.mmcif')).toBe('mmcif')
    expect(detectStructureFormat('ligand.sdf')).toBe('sdf')
    expect(detectStructureFormat('ligand.mol2')).toBe('mol2')
    expect(detectStructureFormat('table.csv')).toBe('other')
    expect(isSupportedComparisonFile('protein.pdb')).toBe(true)
    expect(isSupportedComparisonFile('report.json')).toBe(false)
    expect(isComparisonArtifactType('protein_structure')).toBe(true)
    expect(isComparisonArtifactType('binding_pocket@1')).toBe(true)
    expect(isComparisonArtifactType('ligand_structure')).toBe(true)
    expect(isComparisonArtifactType('molecule_table')).toBe(false)
  })

  it('cycles PyMOL colors without duplicating used colors first', () => {
    const first = pickNextPyMolColor([])
    const second = pickNextPyMolColor([first])
    expect(first).toBe(PYMOL_COLOR_PRESETS[0]!.hex)
    expect(second).not.toBe(first)
    expect(pickNextPyMolColor(PYMOL_COLOR_PRESETS.map(p => p.hex))).toBe(PYMOL_COLOR_PRESETS[0]!.hex)
  })

  it('applies column-major 4x4 transform matrix to PDB ATOM/HETATM records and preserves metadata', () => {
    // 90 deg rotation around Z + translation (10, 20, 30)
    const mat = [
      0, 1, 0, 0,
      -1, 0, 0, 0,
      0, 0, 1, 0,
      10, 20, 30, 1,
    ]
    expect(isIdentityMatrix(mat)).toBe(false)
    expect(applyMat4ToPoint(1, 2, 3, mat)).toEqual([8, 21, 33])

    const pdb = [
      'REMARK   1 ALIGNMENT TEST',
      'ATOM      1  CA  ALA A   1       1.000   2.000   3.000  1.00 20.00           C  ',
      'HETATM    2  C1  LIG A 900       0.000   0.000   0.000  1.00 10.00           C  ',
      'CONECT    1    2',
      'END',
    ].join('\n')

    const transformed = transformPdbCoordinates(pdb, mat)
    const lines = transformed.split('\n')
    expect(lines[0]).toBe('REMARK   1 ALIGNMENT TEST')
    expect(lines[1]!.slice(30, 54)).toBe('   8.000  21.000  33.000')
    expect(lines[1]!.slice(54)).toBe('  1.00 20.00           C  ')
    expect(lines[2]!.slice(30, 54)).toBe('  10.000  20.000  30.000')
    expect(lines[3]).toBe('CONECT    1    2')
    expect(lines[4]).toBe('END')
  })

  it('leaves PDB text unchanged for identity matrix', () => {
    const pdb = 'ATOM      1  CA  ALA A   1       1.000   2.000   3.000  1.00 20.00           C  '
    const identity = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]
    expect(isIdentityMatrix(identity)).toBe(true)
    expect(transformPdbCoordinates(pdb, identity)).toBe(pdb)
  })

  it('transforms V2000 SDF atom block coordinates and preserves tail metadata', () => {
    const translate = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      5, -2, 1, 1,
    ]
    const sdf = [
      'lig1',
      '  RDKit',
      '',
      '  1  0  0  0  0  0  0  0  0  0999 V2000',
      '    1.0000    2.0000    3.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      'M  END',
      '> <SCORE>',
      '-8.5',
      '$$$$',
    ].join('\n')

    const out = transformSdfCoordinates(sdf, translate)
    expect(out).toContain('    6.0000    0.0000    4.0000 C   0  0')
    expect(out).toContain('> <SCORE>\n-8.5\n$$$$')
  })

  it('builds aligned export filenames cleanly', () => {
    expect(buildAlignedExportFilename('1m17.pdb', 'pdb', true)).toBe('1m17_aligned.pdb')
    expect(buildAlignedExportFilename('1m17.pdb', 'cif', true)).toBe('1m17_aligned.cif')
    expect(buildAlignedExportFilename('model.mmcif', 'cif', false)).toBe('model.cif')
    expect(buildAlignedExportFilename('ligand.sdf', 'sdf', true)).toBe('ligand_aligned.sdf')
  })

  it('prunes flexible loop outliers while protecting minimum core size', () => {
    const dists = [0.2, 0.3, 0.4, 0.5, 0.3, 0.4, 0.6, 0.2, 0.3, 0.5, 25.0, 60.0]
    expect(selectAlignmentInliers(dists, 12.0, { cutoffFactor: 2.0, minFloor: 0.5, minKeep: 10 })).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ])
    // Too few inliers left -> returns null so caller stops pruning
    expect(selectAlignmentInliers([0.1, 0.2, 50, 60, 70, 80, 90, 100, 110, 120], 2.0, { minKeep: 10 })).toBeNull()
  })

  it('extracts a single aligned ligand with filtered CONECT records and strips water/buffer priority', () => {
    const complex = [
      'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  ',
      'HETATM    2  C1  IRE A1022       1.000   2.000   3.000  1.00 10.00           C  ',
      'HETATM    3  N1  IRE A1022       2.000   2.000   3.000  1.00 10.00           N  ',
      'HETATM    4  S   SO4 A1099       5.000   5.000   5.000  1.00 15.00           S  ',
      'HETATM    5  O   HOH A2001       9.000   9.000   9.000  1.00 30.00           O  ',
      'CONECT    2    1    3',
      'CONECT    4    5',
      'END',
    ].join('\n')

    const ligands = extractPdbLigands(complex)
    expect(ligands.map(l => l.resName)).toEqual(['IRE', 'SO4'])
    expect(ligands[0]?.isBuffer).toBe(false)
    expect(ligands[0]?.atomCount).toBe(2)
    expect(ligands[1]?.isBuffer).toBe(true)

    const translate = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      10, -2, 5, 1,
    ]
    const ligandPdb = extractPdbLigandText(complex, ligands[0]!, translate)
    expect(ligandPdb).not.toContain('ATOM')
    expect(ligandPdb).not.toContain('SO4')
    expect(ligandPdb).not.toContain('HOH')
    expect(ligandPdb).toContain('  11.000   0.000   8.000')
    expect(ligandPdb).toContain('  12.000   0.000   8.000')
    expect(ligandPdb).toContain('CONECT    2    3')
    expect(ligandPdb).not.toContain('CONECT    2    1')
    expect(ligandPdb).not.toContain('CONECT    4')

    const proteinOnly = extractPdbProteinOnlyText(complex, translate)
    expect(proteinOnly).toContain('  10.000  -2.000   5.000')
    expect(proteinOnly).not.toContain('HETATM')

    const residueOnly = extractPdbResidueText(complex, { resName: 'ALA', chainId: 'A', resSeq: 1, insCode: '' }, translate)
    expect(residueOnly).toContain('  10.000  -2.000   5.000')
    expect(residueOnly).not.toContain('HETATM')

    expect(buildComponentExportFilename('2ITY.pdb', 'IRE', 'pdb', true)).toBe('2ITY_IRE_aligned.pdb')
    expect(buildComponentExportFilename('2ITY.pdb', 'protein', 'pdb', false)).toBe('2ITY_protein.pdb')
  })
})
