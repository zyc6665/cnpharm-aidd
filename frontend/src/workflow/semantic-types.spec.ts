import { describe, expect, it } from 'vitest'
import type { TypedArtifact } from '@/types/artifacts'
import { filterCompatibleProjectArtifacts } from '@/domain/tools'
import { normalizeWorkflowSemanticType } from './semantic-types'

function makeTypedArtifact(type: string): TypedArtifact {
  return {
    id: `art-${type}`,
    project_id: 'project-1',
    artifact_type: type,
    semantic_type: type,
    standard_type: type,
    standard_version: 1,
    name: `${type}.file`,
    latest_version: {
      id: `ver-${type}`,
      version: 1,
      filename: `${type}.file`,
      content_type: 'application/octet-stream',
      size_bytes: 128,
      sha256: 'abc',
      status: 'available',
      created_at: '2026-12-29T00:00:00Z',
    },
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
  }
}

describe('semantic-types standard aliases', () => {
  it('将全部无版本后缀的标准类型别名规范化为 @1', () => {
    expect(normalizeWorkflowSemanticType('protein_structure')).toBe('protein_structure@1')
    expect(normalizeWorkflowSemanticType('binding_pocket')).toBe('binding_pocket@1')
    expect(normalizeWorkflowSemanticType('ligand_structure')).toBe('ligand_structure@1')
    expect(normalizeWorkflowSemanticType('molecule_table')).toBe('molecule_table@1')
    expect(normalizeWorkflowSemanticType('run_report')).toBe('run_report@1')
  })

  it('单步工具筛选能匹配项目中的口袋、配体与分子表产物', () => {
    const artifacts = [
      makeTypedArtifact('protein_structure'),
      makeTypedArtifact('binding_pocket'),
      makeTypedArtifact('ligand_structure'),
      makeTypedArtifact('molecule_table'),
    ]

    expect(
      filterCompatibleProjectArtifacts({ name: 'protein_pdb', type: 'protein_structure@1', required: true }, artifacts)
    ).toHaveLength(1)
    expect(
      filterCompatibleProjectArtifacts({ name: 'binding_pocket', type: 'binding_pocket@1', required: false }, artifacts)
    ).toHaveLength(1)
    expect(
      filterCompatibleProjectArtifacts({ name: 'ligand_sdf', type: 'ligand_structure@1', required: false }, artifacts)
    ).toHaveLength(1)
    expect(
      filterCompatibleProjectArtifacts({ name: 'ligand_smiles', type: 'molecule_table@1', required: false }, artifacts)
    ).toHaveLength(1)
  })
})
