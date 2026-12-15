/** 只转换已有替代工具的历史标识。 */
const replacements = new Map([
  ['builtin-ligand-preparation', 'ligand-preparation'],
  ['builtin-protein-preparation', 'protein-preparation'],
  ['builtin-rdkit-conformer', 'rdkit-conformer'],
  ['builtin-rdkit-properties', 'rdkit-properties'],
  ['builtin-sdf-to-pdb', 'sdf-to-pdb'],
  ['builtin-sdf-to-smiles-csv', 'sdf-to-smiles-csv'],
  ['builtin-vina-docking', 'vina-docking'],
])

export function resolveToolchainSlug(slug: string): string {
  return replacements.get(slug) ?? slug
}
