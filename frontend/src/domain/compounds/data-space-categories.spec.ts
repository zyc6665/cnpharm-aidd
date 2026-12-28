import { describe, expect, it } from 'vitest'
import { classifyArtifactCategory, matchesDataSpaceCategory } from './data-space-categories'
import type { TypedArtifact } from '@/types/artifacts'

function makeArtifact(overrides: Partial<TypedArtifact>): TypedArtifact {
  return {
    id: 'a-1',
    project_id: 'p-1',
    artifact_type: 'dataset',
    semantic_type: 'dataset',
    name: 'dataset',
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
    ...overrides,
  } as TypedArtifact
}

describe('data-space-categories', () => {
  it('classifies core artifact types into the 5 business categories', () => {
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'protein_structure' }))).toBe('protein')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'binding_pocket' }))).toBe('pocket')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'ligand_structure' }))).toBe('small_molecule')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'compound_set' }))).toBe('small_molecule')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'md_trajectory' }))).toBe('simulation')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'run_report' }))).toBe('simulation')
  })

  it('routes peptide datasets and tables into peptide category', () => {
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'dataset', name: '多肽候选集' }))).toBe('peptide')
    expect(classifyArtifactCategory(makeArtifact({ artifact_type: 'molecule_table', name: 'peptide_scores' }))).toBe('peptide')
    expect(matchesDataSpaceCategory(makeArtifact({ artifact_type: 'dataset', name: 'peptide.fasta' }), 'all')).toBe(true)
    expect(matchesDataSpaceCategory(makeArtifact({ artifact_type: 'dataset', name: 'peptide.fasta' }), 'peptide')).toBe(true)
  })
})
