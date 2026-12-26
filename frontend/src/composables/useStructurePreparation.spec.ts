import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTH_CLEARED_EVENT } from '@/utils/auth-storage'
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

const queuedSubmission = {
  data: { task_id: 'task-new', status: 'queued', queue_position: 1, priority: 'normal' }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}

describe('useStructurePreparation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    permission.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
    permission.prepareStructure.mockResolvedValue(queuedSubmission)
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

    permission.lookupStructurePreparationTasks.mockRejectedValueOnce({
      response: { data: { message: '任务查询服务不可用' } }
    })
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'unknown',
      reason: 'lookup_failed',
      detail: '任务查询服务不可用'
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

  it('未准备时提交前复核任务并只发一次 prepare 请求，连续点击防重', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })
    permission.lookupStructurePreparationTasks.mockClear()

    const pending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pending.promise)
    const first = preparation.submit(structure())
    const second = preparation.submit(structure())
    const third = preparation.submit(structure())
    expect(await second).toEqual({ ok: false, reason: 'busy' })
    expect(await third).toEqual({ ok: false, reason: 'busy' })
    await flushPromises()

    // 提交前复核一次活动任务，确认仍为未准备后才发出一次准备请求。
    expect(permission.lookupStructurePreparationTasks).toHaveBeenCalledTimes(1)
    expect(permission.prepareStructure).toHaveBeenCalledTimes(1)

    pending.resolve(queuedSubmission)
    const firstResult = await first
    expect(firstResult).toMatchObject({ ok: true, taskId: 'task-new' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-new',
      taskStatus: 'queued'
    })
    expect(preparation.isSubmitting('structure-1')).toBe(false)
  })

  it('提交前复核发现其他页面/标签已排队时阻止重复提交', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ id: 'task-other-tab', status: 'queued' })],
      truncated: false
    })

    const result = await preparation.submit(structure())
    expect(result).toEqual({ ok: false, reason: 'in_progress' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-other-tab'
    })
  })

  it('提交前复核失败时转入未知并阻断提交，不误发准备请求', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    permission.lookupStructurePreparationTasks.mockRejectedValueOnce({
      response: { data: { message: '任务列表暂不可用' } }
    })

    const result = await preparation.submit(structure())
    expect(result).toEqual({ ok: false, reason: 'unknown' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'unknown',
      reason: 'lookup_failed',
      detail: '任务列表暂不可用'
    })
    expect(await preparation.submit(structure())).toEqual({ ok: false, reason: 'unknown' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
  })

  it('失败状态允许重试；缺少结构文件时准确拦截', async () => {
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

  it('服务端明确拒绝保持 submit_failed；超时无响应转入未知且禁止直接重复提交', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())
    permission.prepareStructure.mockRejectedValueOnce({
      response: { status: 500, data: { message: '缺少工具版本' } }
    })
    const failed = await preparation.submit(structure())
    expect(failed).toMatchObject({ ok: false, reason: 'submit_failed' })
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })

    permission.prepareStructure.mockRejectedValueOnce({
      isAxiosError: true,
      code: 'ECONNABORTED',
      message: 'timeout of 30000ms exceeded'
    })
    const uncertain = await preparation.submit(structure())
    expect(uncertain).toMatchObject({ ok: false, reason: 'submit_uncertain' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'unknown',
      reason: 'submit_uncertain',
      taskId: null
    })

    const retry = await preparation.submit(structure())
    expect(retry).toEqual({ ok: false, reason: 'unknown' })
    expect(permission.prepareStructure).toHaveBeenCalledTimes(2)

    // 重新核实以任务记录为准：服务端已收到则转回进行中。
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [task({ id: 'task-accepted', status: 'running' })],
      truncated: false
    })
    await preparation.resolve(structure())
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-accepted'
    })
  })

  it('同一结构的迟到查询不覆盖新结果', async () => {
    const preparation = useStructurePreparation('project-1')
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    permission.lookupStructurePreparationTasks
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)

    const oldQuery = preparation.resolve(structure())
    const newQuery = preparation.resolve(structure())
    second.resolve({ tasks: [task({ status: 'failure', error_message: 'new' })], truncated: false })
    await newQuery
    first.resolve({ tasks: [task({ status: 'running' })], truncated: false })
    await oldQuery

    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'failed',
      reason: 'new'
    })
  })

  it('换项目后旧准备回执不写状态，也不误删新提交的 submitting 标记', async () => {
    const projectId = ref('project-1')
    const preparation = useStructurePreparation(projectId)
    await preparation.resolve(structure())

    const oldPending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => oldPending.promise)
    const oldSubmit = preparation.submit(structure())
    await flushPromises()
    expect(preparation.isSubmitting('structure-1')).toBe(true)

    projectId.value = 'project-2'
    expect(preparation.states.value).toEqual({})
    expect(preparation.isSubmitting('structure-1')).toBe(false)

    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [],
      truncated: false
    })
    await preparation.resolve(structure())
    const newPending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => newPending.promise)
    const newSubmit = preparation.submit(structure())
    await flushPromises()
    expect(permission.prepareStructure).toHaveBeenCalledTimes(2)
    expect(preparation.isSubmitting('structure-1')).toBe(true)

    oldPending.resolve(queuedSubmission)
    expect(await oldSubmit).toEqual({ ok: false, reason: 'stale' })
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })
    expect(preparation.isSubmitting('structure-1')).toBe(true)

    newPending.resolve({
      data: { task_id: 'task-new-scope', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await newSubmit).toMatchObject({ ok: true, taskId: 'task-new-scope' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-new-scope'
    })
    expect(preparation.isSubmitting('structure-1')).toBe(false)
  })

  it('登出/项目清空后在途回执不写状态', async () => {
    const projectId = ref('project-1')
    const preparation = useStructurePreparation(projectId)
    await preparation.resolve(structure())

    const pending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pending.promise)
    const inFlight = preparation.submit(structure())
    await flushPromises()

    projectId.value = ''
    pending.resolve({
      data: { task_id: 'task-logout', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await inFlight).toEqual({ ok: false, reason: 'stale' })
    expect(preparation.states.value).toEqual({})
    expect(preparation.submittingIds.value).toEqual({})
  })

  it('AUTH_CLEARED_EVENT 认证清理时作废在途回执并释放提交标记', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())

    const pending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pending.promise)
    const inFlight = preparation.submit(structure())
    await flushPromises()
    expect(preparation.isSubmitting('structure-1')).toBe(true)

    window.dispatchEvent(new CustomEvent(AUTH_CLEARED_EVENT))
    expect(preparation.states.value).toEqual({})
    expect(preparation.submittingIds.value).toEqual({})

    pending.resolve({
      data: { task_id: 'task-auth-cleared', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await inFlight).toEqual({ ok: false, reason: 'stale' })
    expect(preparation.states.value).toEqual({})
  })

  it('组件卸载（作用域销毁）后在途回执不写状态', async () => {
    const projectId = ref('project-1')
    const scope = effectScope()
    let preparation!: ReturnType<typeof useStructurePreparation>
    scope.run(() => {
      preparation = useStructurePreparation(projectId)
    })
    await preparation.resolve(structure())

    const pending = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pending.promise)
    const inFlight = preparation.submit(structure())
    await flushPromises()
    scope.stop()

    pending.resolve({
      data: { task_id: 'task-unmounted', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await inFlight).toEqual({ ok: false, reason: 'stale' })
    expect(preparation.states.value['structure-1']).toEqual({ status: 'idle', taskId: null })
    expect(await preparation.submit(structure())).toEqual({ ok: false, reason: 'stale' })
  })

  it('进行中的旧状态查询不覆盖已提交状态', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())

    const oldLookup = deferred<unknown>()
    permission.lookupStructurePreparationTasks.mockImplementationOnce(() => oldLookup.promise)
    const staleQuery = preparation.resolve(structure())
    permission.lookupStructurePreparationTasks.mockResolvedValueOnce({
      tasks: [],
      truncated: false
    })

    const pendingPrepare = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pendingPrepare.promise)
    const pendingSubmit = preparation.submit(structure())
    await flushPromises()
    pendingPrepare.resolve({
      data: { task_id: 'task-submitted', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await pendingSubmit).toMatchObject({ ok: true, taskId: 'task-submitted' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-submitted'
    })

    oldLookup.resolve({
      tasks: [task({ id: 'task-stale-query', status: 'failure', error_message: '旧查询' })],
      truncated: false
    })
    expect(await staleQuery).toMatchObject({ status: 'preparing', taskId: 'task-submitted' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-submitted'
    })
  })

  it('提交后启动的新查询优先，旧提交回执不覆盖查询结果', async () => {
    const preparation = useStructurePreparation('project-1')
    await preparation.resolve(structure())

    const pendingPrepare = deferred<typeof queuedSubmission>()
    permission.prepareStructure.mockImplementationOnce(() => pendingPrepare.promise)
    const pendingSubmit = preparation.submit(structure())
    await flushPromises()

    const newLookup = deferred<unknown>()
    permission.lookupStructurePreparationTasks.mockImplementationOnce(() => newLookup.promise)
    const newQuery = preparation.resolve(structure())
    newLookup.resolve({
      tasks: [task({ id: 'task-new-query', status: 'running' })],
      truncated: false
    })
    await newQuery
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-new-query'
    })

    pendingPrepare.resolve({
      data: { task_id: 'task-old-receipt', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    expect(await pendingSubmit).toEqual({ ok: false, reason: 'stale' })
    expect(preparation.states.value['structure-1']).toMatchObject({
      status: 'preparing',
      taskId: 'task-new-query'
    })
  })

  it('提交内部状态查询期间换项目：不写状态且不发准备请求', async () => {
    const projectId = ref('project-1')
    const preparation = useStructurePreparation(projectId)
    const lookup = deferred<unknown>()
    permission.lookupStructurePreparationTasks.mockImplementationOnce(() => lookup.promise)
    const pending = preparation.submit(structure())
    projectId.value = 'project-2'
    lookup.resolve({ tasks: [], truncated: false })

    expect(await pending).toEqual({ ok: false, reason: 'stale' })
    expect(permission.prepareStructure).not.toHaveBeenCalled()
    expect(preparation.states.value).toEqual({})
    expect(preparation.submittingIds.value).toEqual({})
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
