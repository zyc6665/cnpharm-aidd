import { describe, expect, it } from 'vitest'
import { structureOptionLabel, structureSourceLabel } from './structure-option'
import type { ProteinStructureDetail } from '@/types/targets'

function makeStructure(overrides: Partial<ProteinStructureDetail> = {}): ProteinStructureDetail {
  return {
    id: '12345678-abcd-ef00-1234-567890abcdef',
    protein_id: 'prot-1',
    source_type: 'IMPORTED',
    structure_urn: 'file:raw-1',
    structure_file_id: 'raw-1',
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: null,
    plddt_mean: null,
    plddt_urn: null,
    plddt_file_id: null,
    model: { name: null, version: null },
    tool: { name: null, version: null },
    task_id: null,
    created_at: '2026-11-11T10:50:00Z',
    updated_at: '2026-11-11T10:50:00Z',
    ...overrides
  }
}

describe('structureOptionLabel', () => {
  it('prefers display_name over filename and appends concise metadata', () => {
    const label = structureOptionLabel(
      makeStructure({
        display_name: 'EGFR 3HTB 激酶域',
        filename: '3htb.pdb',
        prepared_file_id: 'prep-1',
        plddt_mean: 91.44
      })
    )
    expect(label).toBe('EGFR 3HTB 激酶域（导入 · 已准备 · pLDDT 91.4）')
  })

  it('falls back to filename when display_name is absent', () => {
    const label = structureOptionLabel(
      makeStructure({
        filename: '3htb.pdb',
        source_type: 'PREDICTED'
      })
    )
    expect(label).toBe('3htb.pdb（预测）')
  })

  it('falls back to localized source, model, time and short id when names are missing', () => {
    const label = structureOptionLabel(
      makeStructure({
        source_type: 'PREDICTED',
        model: { name: 'Boltz-2', version: '2.0' }
      })
    )
    expect(label).toContain('预测结构 · Boltz-2')
    expect(label).toContain('（12345678）')
    expect(label).not.toContain('PREDICTED')
  })

  it('maps source_type codes to localized labels', () => {
    expect(structureSourceLabel('IMPORTED')).toBe('导入结构')
    expect(structureSourceLabel('PREDICTED')).toBe('预测结构')
    expect(structureSourceLabel('PREPARED')).toBe('准备结构')
    expect(structureSourceLabel(null)).toBe('结构')
  })
})
