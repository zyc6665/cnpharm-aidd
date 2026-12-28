import type { TypedArtifact } from '@/types/artifacts'

export type DataSpaceCategory =
  | 'all'
  | 'protein'
  | 'pocket'
  | 'small_molecule'
  | 'peptide'
  | 'simulation'

export const DATA_SPACE_CATEGORIES: readonly DataSpaceCategory[] = [
  'all',
  'protein',
  'pocket',
  'small_molecule',
  'peptide',
  'simulation',
]

function isPeptideArtifact(artifact: TypedArtifact): boolean {
  const haystack = `${artifact.name ?? ''} ${artifact.description ?? ''} ${artifact.latest_version?.filename ?? ''}`.toLowerCase()
  return haystack.includes('peptide') || haystack.includes('多肽') || haystack.includes('fasta')
}

export function classifyArtifactCategory(artifact: TypedArtifact): DataSpaceCategory {
  switch (artifact.artifact_type) {
    case 'protein_structure':
      return 'protein'
    case 'binding_pocket':
      return 'pocket'
    case 'ligand_structure':
    case 'compound_set':
      return 'small_molecule'
    case 'molecule_table':
      return isPeptideArtifact(artifact) ? 'peptide' : 'small_molecule'
    case 'md_trajectory':
    case 'run_report':
      return 'simulation'
    case 'dataset':
      return isPeptideArtifact(artifact) ? 'peptide' : 'simulation'
    default:
      return 'simulation'
  }
}

export function matchesDataSpaceCategory(
  artifact: TypedArtifact,
  category: DataSpaceCategory
): boolean {
  if (category === 'all') return true
  return classifyArtifactCategory(artifact) === category
}
