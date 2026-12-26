import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadProjectStructureInventory,
  loadTargetStructureTree,
  mergeProjectStructureInventories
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
    expect(inventory.failedTargets).toEqual([{ id: 't-1', name: 'EGFR', reason: '403' }])
    expect(inventory.entries).toEqual([])
    expect(inventory.importableProteins).toEqual([])
  })

  it('第 2,001 个靶点可通过分页参数加载，不被静默截断', async () => {
    const structure2001 = structure('s-2001', { protein_id: 'pr-2001' })
    api.listTargets.mockResolvedValue({
      data: {
        items: [{ id: 't-2001', project_id: 'p-1', name: 'Target-2001' }],
        total: 2001
      }
    })
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-2001',
        project_id: 'p-1',
        name: 'Target-2001',
        proteins: [{ id: 'pr-2001', target_id: 't-2001', name: 'P-2001' }]
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [structure2001] } })

    const page21 = await loadProjectStructureInventory('p-1', { page: 21, pageSize: 100 })
    expect(api.listTargets).toHaveBeenCalledWith('p-1', { page: 21, page_size: 100 })
    expect(page21.entries.map(entry => entry.structure.id)).toEqual(['s-2001'])
    expect(page21.totalTargets).toBe(2001)
    expect(page21.listComplete).toBe(true)
    // 只加载了第 21 页的 1 个靶点，仍不能宣称已覆盖全部 2001 个靶点
    expect(page21.complete).toBe(false)
    expect(page21.targetCount).toBe(1)
  })

  it('分页未加载完时保留总数与下一页，合并后去重并恢复完整覆盖', async () => {
    const t1 = { id: 't-1', project_id: 'p-1', name: 'T1' }
    const t2 = { id: 't-2', project_id: 'p-1', name: 'T2' }
    const t3 = { id: 't-3', project_id: 'p-1', name: 'T3' }
    api.listTargets
      .mockResolvedValueOnce({ data: { items: [t1, t2], total: 3 } })
      .mockResolvedValueOnce({ data: { items: [t3], total: 3 } })
    api.getTarget.mockImplementation(async (targetId: string) => ({
      data: {
        id: targetId,
        project_id: 'p-1',
        name: targetId === 't-3' ? 'T3' : targetId === 't-2' ? 'T2' : 'T1',
        proteins: [{ id: `${targetId}-p`, target_id: targetId, name: `${targetId}-protein` }]
      }
    }))
    api.listStructures.mockImplementation(async (proteinId: string) => ({
      data: { items: proteinId === 't-3-p' ? [structure('s-3')] : [] }
    }))

    const first = await loadProjectStructureInventory('p-1', { page: 1, pageSize: 2 })
    expect(first.hasMoreTargets).toBe(true)
    expect(first.nextPage).toBe(2)
    expect(first.listComplete).toBe(false)
    expect(first.complete).toBe(false)
    expect(first.entries).toEqual([])

    const second = await loadProjectStructureInventory('p-1', { page: 2, pageSize: 2 })
    const merged = mergeProjectStructureInventories(first, second)
    expect(merged.entries.map(entry => entry.structure.id)).toEqual(['s-3'])
    expect(merged.targetCount).toBe(3)
    expect(merged.hasMoreTargets).toBe(false)
    expect(merged.listComplete).toBe(true)
    expect(merged.complete).toBe(true)
  })

  it('全部靶点详情失败或部分蛋白结构失败时不宣称空项目并保留原因', async () => {
    api.listTargets.mockResolvedValue({
      data: { items: [{ id: 't-1', project_id: 'p-1', name: 'EGFR' }], total: 1 }
    })
    api.getTarget.mockRejectedValueOnce({ response: { data: { message: '无权限读取靶点' } } })
    const allFailed = await loadProjectStructureInventory('p-1')
    expect(allFailed.failedTargets).toEqual([
      { id: 't-1', name: 'EGFR', reason: '无权限读取靶点' }
    ])
    expect(allFailed.entries).toEqual([])
    expect(allFailed.complete).toBe(false)

    api.getTarget.mockResolvedValueOnce({
      data: {
        id: 't-1',
        project_id: 'p-1',
        name: 'EGFR',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'KD' }]
      }
    })
    api.listStructures.mockRejectedValueOnce({ response: { data: { message: '结构接口 503' } } })
    const proteinFailed = await loadProjectStructureInventory('p-1')
    expect(proteinFailed.entries).toEqual([])
    expect(proteinFailed.complete).toBe(false)
    expect(proteinFailed.failedProteins).toEqual([
      {
        targetId: 't-1',
        targetName: 'EGFR',
        proteinId: 'pr-1',
        proteinName: 'KD',
        reason: '结构接口 503'
      }
    ])
    expect(proteinFailed.importableProteins[0]).toMatchObject({ structureCount: null })
  })

  it('已有靶点但无蛋白时记录可直达的添加蛋白目标', async () => {
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-1', project_id: 'p-1', name: 'EGFR' },
          { id: 't-2', project_id: 'p-1', name: 'ALK' }
        ],
        total: 2
      }
    })
    api.getTarget.mockImplementation(async (targetId: string) => ({
      data: {
        id: targetId,
        project_id: 'p-1',
        name: targetId === 't-1' ? 'EGFR' : 'ALK',
        proteins: [
          { id: `${targetId}-p`, target_id: targetId, name: 'P' }
        ]
      }
    }))
    api.listStructures.mockResolvedValue({ data: { items: [] } })
    const inventory = await loadProjectStructureInventory('p-1')
    expect(inventory.targetsWithoutProteins).toEqual([])

    api.getTarget.mockResolvedValueOnce({
      data: { id: 't-1', project_id: 'p-1', name: 'EGFR-no-protein', proteins: [] }
    })
    const withNoProtein = await loadProjectStructureInventory('p-1', { page: 1, pageSize: 1 })
    expect(withNoProtein.targetsWithoutProteins).toEqual([
      { targetId: 't-1', targetName: 'EGFR-no-protein' }
    ])
  })
})
