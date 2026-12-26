import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadProjectStructureInventory,
  loadTargetStructureTree
} from './useProjectStructures'

const api = vi.hoisted(() => ({
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  listTargets: vi.fn()
}))
vi.mock('@/api/targets', () => api)

function structure(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    protein_id: 'pr-1',
    source_type: 'IMPORTED',
    structure_urn: `file:${id}`,
    structure_file_id: id,
    prepared_urn: null,
    prepared_file_id: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides
  }
}

describe('靶点/项目结构清单加载 (U15/U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('展开行加载：部分蛋白结构失败要如实记录，不当成没有结构', async () => {
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'p-1',
        name: 'EGFR',
        proteins: [
          { id: 'pr-1', target_id: 't-1', name: 'KD' },
          { id: 'pr-2', target_id: 't-1', name: 'Full' }
        ]
      }
    })
    api.listStructures
      .mockResolvedValueOnce({ data: { items: [structure('s-1')] } })
      .mockRejectedValueOnce(new Error('500'))

    const tree = await loadTargetStructureTree('p-1', 't-1')
    const first = tree.proteins[0]!
    const second = tree.proteins[1]!
    expect(first.loadFailed).toBe(false)
    expect(first.structures.map(item => item.id)).toEqual(['s-1'])
    expect(second.loadFailed).toBe(true)
    expect(second.structures).toEqual([])
    expect(tree.failedProteinIds).toEqual(['pr-2'])
  })

  it('靶点不属于当前项目时拒绝加载，避免串项目数据', async () => {
    api.getTarget.mockResolvedValue({
      data: { id: 't-x', project_id: 'p-other', name: 'Foreign', proteins: [] }
    })
    await expect(loadTargetStructureTree('p-1', 't-x')).rejects.toThrow('does not belong')
    expect(api.listStructures).not.toHaveBeenCalled()
  })

  it('项目结构清单：汇总结构、导入目标，并记录部分加载失败', async () => {
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-1', project_id: 'p-1', name: 'EGFR' },
          { id: 't-2', project_id: 'p-1', name: 'ALK' },
          { id: 't-foreign', project_id: 'p-other', name: 'Other' }
        ],
        total: 3
      }
    })
    api.getTarget.mockImplementation(async (targetId: string) => {
      if (targetId === 't-1') {
        return {
          data: {
            id: 't-1',
            project_id: 'p-1',
            name: 'EGFR',
            proteins: [
              { id: 'pr-1', target_id: 't-1', name: 'KD' },
              { id: 'pr-break', target_id: 't-1', name: 'Broken' }
            ]
          }
        }
      }
      if (targetId === 't-2') {
        return {
          data: { id: 't-2', project_id: 'p-1', name: 'ALK', proteins: [] }
        }
      }
      throw new Error('should not query foreign target')
    })
    api.listStructures.mockImplementation(async (proteinId: string) => {
      if (proteinId === 'pr-1') {
        return {
          data: {
            items: [
              structure('s-2', { created_at: '2026-01-03T00:00:00Z' }),
              structure('s-1', { created_at: '2026-01-02T00:00:00Z' })
            ]
          }
        }
      }
      throw new Error('list failed')
    })

    const inventory = await loadProjectStructureInventory('p-1')
    expect(api.listTargets).toHaveBeenCalledWith('p-1', { page: 1, page_size: 100 })
    expect(inventory.targetCount).toBe(2)
    expect(inventory.proteinCount).toBe(2)
    expect(inventory.entries.map(entry => entry.structure.id)).toEqual(['s-2', 's-1'])
    expect(inventory.entries[0]).toMatchObject({
      targetId: 't-1',
      targetName: 'EGFR',
      proteinId: 'pr-1',
      proteinName: 'KD'
    })
    expect(inventory.failedProteinIds).toEqual(['pr-break'])
    expect(inventory.failedTargets).toEqual([])
    expect(inventory.importableProteins).toEqual([
      expect.objectContaining({ proteinId: 'pr-1', structureCount: 2 }),
      expect.objectContaining({ proteinId: 'pr-break', structureCount: null })
    ])
  })

  it('项目结构清单：单个靶点详情失败时记录失败而不是当作空项目', async () => {
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-1', project_id: 'p-1', name: 'EGFR' },
          { id: 't-2', project_id: 'p-1', name: 'ALK' }
        ],
        total: 2
      }
    })
    api.getTarget
      .mockRejectedValueOnce(new Error('403'))
      .mockResolvedValueOnce({ data: { id: 't-2', project_id: 'p-1', name: 'ALK', proteins: [] } })

    const inventory = await loadProjectStructureInventory('p-1')
    expect(inventory.failedTargets).toEqual([{ id: 't-1', name: 'EGFR' }])
    expect(inventory.entries).toEqual([])
    expect(inventory.importableProteins).toEqual([])
  })
})
