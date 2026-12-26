import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildKnownPreparationTask,
  resolvePreparationState,
  type PreparationTaskSnapshot
} from '@/domain/targets/preparation'
import { useStructurePreparation } from '@/composables/useStructurePreparation'
import type { ProteinStructureDetail } from '@/types/targets'

const permission = vi.hoisted(() => ({
  lookupStructurePreparationTasks: vi.fn(),
  prepareStructure: vi.fn()
}))

vi.mock('@/api/targets', () => permission)

function structure(overrides: Partial<ProteinStructureDetail> = {}): ProteinStructureDetail {
  return {
    id: 'structure-1',
    protein_id: 'protein-1',
    source_type: 'IMPORTED',
    structure_urn: 'file:file-1',
    structure_file_id: 'file-1',
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: 'abc',
    plddt_mean: null,
    plddt_urn: null,
    plddt_file_id: null,
    model: { name: null, version: null },
    tool: { name: null, version: null },
    task_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides
  }
}

function task(overrides: Partial<PreparationTaskSnapshot> = {}): PreparationTaskSnapshot {
  return {
    id: 'task-1',
    status: 'running',
    progress: 30,
    created_at: '2026-01-01T09:00:00Z',
    domain: { kind: 'structure_preparation', structure_id: 'structure-1' },
    ...overrides
  }
}

describe('useStructurePreparation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    permission.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
    permission.prepareStructure.mockResolvedValue({
      data: { task_id: 'task-new', status: 'queued', queue_position: 1, priority: 'normal' }
    })
  })

  it('refresh 时从后端重新推导四类状态，不使用旧内存状态冒充真值', async () => {
    const preparation = useStructurePreparation('project-1')
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ status: 'running' })],
      truncated: false
    })
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-1'
    })

    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ status: 'failure', error_message: '准备失败' })],
      truncated: false
    })
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'failed',
      reason: '准备失败'
    })

    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ status: 'success' })],
      truncated: false
    })
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'unknown',
      reason: 'success_without_artifact'
    })

    permission.lookupStructurePreparationTasks.mockRejectedValueOnce(new Error('503'))
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'unknown',
      reason: 'lookup_failed'
    })
  })

  it('结构行已有 prepared 产物时不需要查任务即为就绪', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure({ prepared_urn: 'file:prepared-1', prepared_file_id: 'prepared-1' }))
    expect(preparation.states.value['structure-1']).toEqual({
      status: 'ready',
      taskId: null,
      taskStatus: null
    })
    expect(permission.lookupStructurePreparationTasks).not.toHaveBeenCalled()
  })

  it('进行中状态提交被拦截，不发 prepare 请求', async () => {
    const preparation = useStructurePreparation('project-1')
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ status: 'queued' })],
      truncated: false
    })
    await preparation.resolve(structure())
    const result = await preparation.submit(structure())
    expect(result).toEqual({ ok: false, reason: 'in_progress' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
  })

  it('未准备时提交准备只发一次请求，连续点击防重，状态以提交回执为后端真值', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })

    let resolvePrepare!: (value: unknown) => void
    permission.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const first = preparation.submit(structure())
    const second = preparation.submit(structure())
    const third = preparation.submit(structure())
    expect(permission.prepareStructure).toHaveBeenCalledTimes(1)
    expect(await second).toEqual({ ok: false, reason: 'busy' })
    expect(await third).toEqual({ ok: false, reason: 'busy' })

    resolvePrepare({
      data: { task_id: 'task-new', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    const firstResult = await first
    expect(firstResult).toMatchObject({ ok: true, taskId: 'task-new' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-new',
      taskStatus: 'queued'
    })
    expect(preparation.isSubmitting('structure-1')).toBe(false)
  })

  it('失败后允许重试；缺少结构文件时准确拦截', async () => {
    const preparation = useStructurePreparation('project-1')
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ status: 'failure', error_message: 'boom' })],
      truncated: false
    })
    await preparation.resolve(structure())
    const result = await preparation.submit(structure())
    expect(result).toMatchObject({ ok: true, taskId: 'task-new' })
    expect(permission.prepareStructure).toHaveBeenCalledTimes(1)

    permission.prepareStructure.mockClear()
    const bare = structure({ id: 'structure-bare', structure_urn: null, structure_file_id: null })
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({ tasks: [], truncated: false })
    await preparation.resolve(bare)
    const blocked = await preparation.submit(bare)
    expect(blocked).toEqual({ ok: false, reason: 'missing_structure_file' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
  })

  it('准备提交失败不伪造失败任务状态，返回 submit_failed', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    permission.prepareStructure.mockRejectedValueOnce(new Error('network'))
    const result = await preparation.submit(structure())
    expect(result).toMatchObject({ ok: false, reason: 'submit_failed' })
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })
  })

  it('同一结构的迟到查询不覆盖新结果', async () => {
    const preparation = useStructurePreparation('project-1')
    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    permission.lookupStructurePreparationTasks
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve }))

    const first = preparation.resolve(structure())
    const second = preparation.resolve(structure())
    resolveSecond({ tasks: [task({ status: 'failure', error_message: 'new' })], truncated: false })
    await second
    resolveFirst({ tasks: [task({ status: 'running' })], truncated: false })
    await first

    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'failed',
      reason: 'new'
    })
  })
})

describe('preparation helpers re-exported through domain', () => {
  it('known task snapshot is matched by structure id', () => {
    const known = buildKnownPreparationTask('task-x', 'structure-1', 'queued')
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: [],
        knownTask: known
      })
    ).toMatchObject({ status: 'preparing', taskId: 'task-x' })
  })
})
