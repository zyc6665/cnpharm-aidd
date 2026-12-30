import { describe, expect, it } from 'vitest'
import type { TypedArtifact } from '@/types/artifacts'
import {
  formatProjectArtifactDisplay,
  formatStandardArtifactLabel,
  formatToolDate,
  getToolStatusColor,
} from './detail-display'
import { formatToolStatCount } from './listing'

function makeArtifact(overrides: Partial<TypedArtifact> = {}): TypedArtifact {
  return {
    id: 'artifact-1',
    project_id: 'project-1',
    artifact_type: 'protein_structure@1',
    semantic_type: 'protein_structure@1',
    name: 'Target Protein',
    latest_version: {
      id: 'version-1',
      version: 3,
      filename: 'target.pdb',
      content_type: 'chemical/x-pdb',
      size_bytes: 123,
      sha256: 'abc',
      status: 'available',
      created_at: '2026-08-02T00:00:00Z',
    },
    created_at: '2026-08-02T00:00:00Z',
    updated_at: '2026-08-02T00:00:00Z',
    ...overrides,
  }
}

describe('tool detail display rules', () => {
  it('统计计数缺失时显示占位符，真零显示 0（与列表页同一规则）', () => {
    expect(formatToolStatCount(undefined)).toBe('-')
    expect(formatToolStatCount(null)).toBe('-')
    expect(formatToolStatCount(0)).toBe('0')
    expect(formatToolStatCount(999)).toBe('999')
    expect(formatToolStatCount(1200)).toBe('1.2k')
    expect(formatToolStatCount(15500)).toBe('1.6w')
  })

  it('maps tool status values to Ant Design tag colors', () => {
    expect(getToolStatusColor('draft')).toBe('default')
    expect(getToolStatusColor('published')).toBe('success')
    expect(getToolStatusColor('disabled')).toBe('warning')
    expect(getToolStatusColor('deprecated')).toBe('error')
    expect(getToolStatusColor('unknown')).toBe('default')
  })

  it('formats dates through the native locale formatter', () => {
    expect(formatToolDate('2026-08-02T00:00:00Z')).toBe(
      new Date('2026-08-02T00:00:00Z').toLocaleDateString()
    )
  })

  it('builds readable standard artifact option labels', () => {
    expect(formatStandardArtifactLabel(makeArtifact())).toBe(
      'Target Protein · v3'
    )

    expect(formatStandardArtifactLabel(makeArtifact({ name: '' }))).toBe(
      'target.pdb · v3'
    )
  })

  it('区分同名任务产物与上传文件，并突出 receptor_pdbqt / prepared_pdb 角色', () => {
    const lddm = makeArtifact({
      name: 'ligands',
      latest_version: {
        id: 'v1',
        version: 1,
        filename: 'generated_molecules.sdf',
        content_type: 'chemical/x-mdl-sdfile',
        size_bytes: 100,
        sha256: 'a',
        status: 'available',
        source_task_id: '1d9cc137-0000-0000-0000-000000000000',
        created_at: '2026-12-29T00:00:00Z',
        files: [{ id: 'f1', role: 'structure_file', file_id: 'f1', filename: 'generated_molecules.sdf', is_primary: true, sort_order: 0, download_url: '' }],
      },
      updated_at: '2026-12-29T01:42:00Z',
    })
    const lddmDisplay = formatProjectArtifactDisplay(lddm, {
      taskNameById: { '1d9cc137-0000-0000-0000-000000000000': '分子生成 · LDDM' },
      labels: { uploaded: '原始上传', preparedPdb: '含 prepared_pdb', receptorPdbqt: '含 receptor_pdbqt' },
    })
    expect(lddmDisplay.primary).toBe('分子生成 · LDDM · ligands')
    expect(lddmDisplay.meta).toBe('generated_molecules.sdf · v1 · 2026-12-29')
    expect(lddmDisplay.searchLabel).toContain('LDDM')

    const prepared = makeArtifact({
      name: 'Prepared structure',
      latest_version: {
        id: 'v2',
        version: 1,
        filename: 'prepared.pdb',
        content_type: 'chemical/x-pdb',
        size_bytes: 200,
        sha256: 'b',
        status: 'available',
        source_task_id: 'bf63e071-0000-0000-0000-000000000000',
        created_at: '2026-11-11T00:00:00Z',
        files: [{ id: 'f2', role: 'prepared_pdb', file_id: 'f2', filename: 'prepared.pdb', is_primary: true, sort_order: 0, download_url: '' }],
      },
      updated_at: '2026-11-11T14:11:00Z',
    })
    const preparedDisplay = formatProjectArtifactDisplay(prepared, {
      labels: { uploaded: '原始上传', preparedPdb: '含 prepared_pdb', receptorPdbqt: '含 receptor_pdbqt', taskPrefix: id => `任务 ${id}` },
    })
    expect(preparedDisplay.meta).toContain('含 prepared_pdb')
    expect(preparedDisplay.meta).toContain('任务 bf63e071')

    const uploaded = makeArtifact({
      name: 'egfr-1m17.pdb',
      latest_version: {
        id: 'v3',
        version: 1,
        filename: 'egfr-1m17.pdb',
        content_type: 'chemical/x-pdb',
        size_bytes: 300,
        sha256: 'c',
        status: 'available',
        created_at: '2026-11-26T00:00:00Z',
      },
      updated_at: '2026-11-26T10:21:00Z',
    })
    const uploadedDisplay = formatProjectArtifactDisplay(uploaded, {
      labels: { uploaded: '原始上传' },
    })
    expect(uploadedDisplay.primary).toBe('egfr-1m17.pdb')
    expect(uploadedDisplay.meta).toBe('v1 · 原始上传 · 2026-11-26')
  })
})
