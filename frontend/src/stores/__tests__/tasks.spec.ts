import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getTaskCounts as apiGetTaskCounts,
  getTaskDetail as apiGetTaskDetail,
  getTaskList as apiGetTaskList,
  prepareTaskRun as apiPrepareTaskRun,
} from '@/api/tasks'
import { useTasksStore } from '../tasks'

vi.mock('@/api/tasks', () => ({
  getTaskList: vi.fn(),
  getTaskDetail: vi.fn(),
  getTaskCounts: vi.fn(),
  createTask: vi.fn(),
  cancelTask: vi.fn(),
  retryTask: vi.fn(),
  deleteTask: vi.fn(),
  prepareTaskRun: vi.fn(),
}))

describe('useTasksStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(apiPrepareTaskRun).mockReset()
    vi.mocked(apiGetTaskCounts).mockReset()
    vi.mocked(apiGetTaskList).mockReset()
    vi.mocked(apiGetTaskDetail).mockReset()
  })

  it('loads task system view counts without replacing current task page', async () => {
    vi.mocked(apiGetTaskCounts).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { all: 5, running: 2, history: 3, needs_attention: 1, recent_results: 1 },
    } as never)

    const store = useTasksStore()
    store.tasks = [{
      id: 'task-existing',
      tool_id: 'tool-existing',
      status: 'success',
      progress: 100,
      created_at: '2026-08-20T00:00:00Z',
    }]

    const counts = await store.fetchTaskCounts({ project_id: 'project-1', keyword: 'invalid SDF' })

    expect(apiGetTaskCounts).toHaveBeenCalledWith({
      project_id: 'project-1',
      keyword: 'invalid SDF',
    })
    expect(counts).toEqual({ all: 5, running: 2, history: 3, needs_attention: 1, recent_results: 1 })
    expect(store.viewCounts).toEqual({
      all: 5,
      running: 2,
      history: 3,
      needs_attention: 1,
      recent_results: 1,
    })
    expect(store.tasks).toHaveLength(1)
  })

  it('previews task run preparation without mutating task list state', async () => {
    const preview = {
      ready: false,
      project_id: 'project-1',
      tool_id: 'tool-lvpocket',
      tool_version_id: 'version-lvpocket',
      params: {},
      file_ids: [],
      input_bindings: {},
      requested_input_bindings: { protein: 'artifact-version-raw' },
      standard_input_uploads: {},
      binding_decisions: {
        protein: {
          status: 'needs_preparation',
          reason: 'Protein input requires a prepared PDB role.',
        },
      },
      blocked_reason: 'Protein input requires a prepared PDB role.',
      resource_snapshot: null,
    }
    vi.mocked(apiPrepareTaskRun).mockResolvedValue({ code: 200, message: 'ok', data: preview } as never)

    const store = useTasksStore()
    store.tasks = [{
      id: 'task-existing',
      tool_id: 'tool-existing',
      status: 'success',
      progress: 100,
      created_at: '2026-08-20T00:00:00Z',
    }]
    store.total = 1

    const result = await store.prepareTaskRun({
      tool_id: 'tool-lvpocket',
      project_id: 'project-1',
      params: {},
      input_bindings: { protein: 'artifact-version-raw' },
    })

    expect(apiPrepareTaskRun).toHaveBeenCalledWith({
      tool_id: 'tool-lvpocket',
      project_id: 'project-1',
      params: {},
      input_bindings: { protein: 'artifact-version-raw' },
    })
    expect(result).toEqual(preview)
    expect(store.tasks).toHaveLength(1)
    expect(store.total).toBe(1)
    expect(store.loading).toBe(false)
  })

  it('刷新任务详情不影响列表的加载态', async () => {
    // 详情页在任务运行时会反复刷新；如果详情和列表共用一个 loading，
    // 每来一条进度事件，列表页（以及详情页自己）都会被切成骨架屏。
    let resolveDetail: (value: unknown) => void = () => undefined
    vi.mocked(apiGetTaskDetail).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveDetail = resolve
        }) as never
    )

    const store = useTasksStore()
    store.loading = true // 模拟列表正在加载
    const pending = store.fetchTaskDetail('task-1')

    expect(store.detailLoading).toBe(true)
    expect(store.loading).toBe(true) // 列表的加载态不被详情的请求改写

    resolveDetail({
      code: 200,
      message: 'ok',
      data: { id: 'task-1', status: 'running', progress: 42 },
    })
    await pending

    expect(store.detailLoading).toBe(false)
    expect(store.loading).toBe(true)
    expect(store.currentTask?.id).toBe('task-1')
  })

  it('列表请求乱序：旧筛选的成功页晚到时不覆盖新筛选的列表与总数', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskList).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.view === 'all' ? 'all' : 'recent_results', request)
      return request.promise
    })
    const store = useTasksStore()

    const staleRequest = store.fetchTasks({ view: 'recent_results', page: 2, page_size: 10 })
    const currentRequest = store.fetchTasks({ view: 'all', page: 1, page_size: 10 })
    expect(store.loading).toBe(true)

    pending.get('all')!.resolve(taskListResponse(
      [{ id: 'all-success', status: 'success' }, { id: 'all-failure', status: 'failure' }],
      19
    ))
    await currentRequest
    expect(store.tasks.map(task => task.id)).toEqual(['all-success', 'all-failure'])
    expect(store.total).toBe(19)
    expect(store.loading).toBe(false)

    // 迟到的旧「最近已完成」第 2 页响应不能覆盖全部任务列表、总数与完成标记
    pending.get('recent_results')!.resolve(taskListResponse(
      [{ id: 'recent-11', status: 'success' }, { id: 'recent-12', status: 'success' }],
      12
    ))
    await staleRequest
    expect(store.tasks.map(task => task.id)).toEqual(['all-success', 'all-failure'])
    expect(store.total).toBe(19)
    expect(store.loading).toBe(false)
    expect(store.loadError).toBe(false)
  })

  it('列表请求乱序：旧请求先返回但新请求仍在途时不写入，加载态保持到新请求完成', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskList).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.view === 'all' ? 'all' : 'recent_results', request)
      return request.promise
    })
    const store = useTasksStore()

    const staleRequest = store.fetchTasks({ view: 'recent_results', page: 1, page_size: 10 })
    const currentRequest = store.fetchTasks({ view: 'all', page: 1, page_size: 10 })

    pending.get('recent_results')!.resolve(taskListResponse(
      [{ id: 'stale-success', status: 'success' }],
      12
    ))
    await staleRequest
    expect(store.tasks).toEqual([])
    expect(store.total).toBe(0)
    expect(store.loading).toBe(true)
    expect(store.loadError).toBe(false)

    pending.get('all')!.resolve(taskListResponse(
      [{ id: 'current-failure', status: 'failure' }],
      19
    ))
    await currentRequest
    expect(store.tasks.map(task => task.id)).toEqual(['current-failure'])
    expect(store.total).toBe(19)
    expect(store.loading).toBe(false)
  })

  it('列表错误态：旧请求失败不置错误，当前请求失败才置错误', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskList).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.view === 'all' ? 'all' : 'recent_results', request)
      return request.promise
    })
    const store = useTasksStore()
    store.tasks = [{
      id: 'task-existing',
      tool_id: 'tool-existing',
      status: 'success',
      progress: 100,
      created_at: '2026-08-20T00:00:00Z',
    }]
    store.total = 5

    const staleRequest = store.fetchTasks({ view: 'recent_results', page: 2, page_size: 10 })
    const currentRequest = store.fetchTasks({ view: 'all', page: 1, page_size: 10 })

    pending.get('recent_results')!.reject(new Error('旧筛选请求失败'))
    await expect(staleRequest).rejects.toThrow('旧筛选请求失败')
    expect(store.loadError).toBe(false)
    expect(store.loading).toBe(true)
    expect(store.tasks.map(task => task.id)).toEqual(['task-existing'])
    expect(store.total).toBe(5)

    pending.get('all')!.reject(new Error('当前筛选请求失败'))
    await expect(currentRequest).rejects.toThrow('当前筛选请求失败')
    expect(store.loadError).toBe(true)
    expect(store.loading).toBe(false)
    expect(store.tasks.map(task => task.id)).toEqual(['task-existing'])
    expect(store.total).toBe(5)
  })

  it('列表错误态：当前请求失败后，迟到的旧成功响应不清除错误也不覆盖列表', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskList).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.view === 'all' ? 'all' : 'recent_results', request)
      return request.promise
    })
    const store = useTasksStore()
    store.tasks = [{
      id: 'task-existing',
      tool_id: 'tool-existing',
      status: 'success',
      progress: 100,
      created_at: '2026-08-20T00:00:00Z',
    }]
    store.total = 5

    const staleRequest = store.fetchTasks({ view: 'recent_results', page: 1, page_size: 10 })
    const currentRequest = store.fetchTasks({ view: 'all', page: 1, page_size: 10 })

    pending.get('all')!.reject(new Error('当前筛选请求失败'))
    await expect(currentRequest).rejects.toThrow('当前筛选请求失败')
    expect(store.loadError).toBe(true)

    pending.get('recent_results')!.resolve(taskListResponse(
      [{ id: 'stale-success', status: 'success' }],
      12
    ))
    await staleRequest
    expect(store.loadError).toBe(true)
    expect(store.tasks.map(task => task.id)).toEqual(['task-existing'])
    expect(store.total).toBe(5)
  })

  it('计数请求乱序：只接纳最新一次计数响应，旧响应不覆盖标签计数', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskCounts).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.project_id ?? '', request)
      return request.promise
    })
    const store = useTasksStore()

    const staleCounts = store.fetchTaskCounts({ project_id: 'project-a' })
    const currentCounts = store.fetchTaskCounts({ project_id: 'project-b' })
    pending.get('project-b')!.resolve(countsResponse(19, 12))
    await currentCounts
    expect(store.viewCounts).toEqual({
      all: 19,
      running: 3,
      history: 16,
      needs_attention: 3,
      recent_results: 12,
    })

    pending.get('project-a')!.resolve(countsResponse(7, 5))
    await staleCounts
    expect(store.viewCounts).toEqual({
      all: 19,
      running: 3,
      history: 16,
      needs_attention: 3,
      recent_results: 12,
    })

    // 旧计数先返回、新计数仍在途：旧响应同样不写入
    const staleCountsFirst = store.fetchTaskCounts({ project_id: 'project-c' })
    const currentCountsLater = store.fetchTaskCounts({ project_id: 'project-d' })
    pending.get('project-c')!.resolve(countsResponse(3, 1))
    await staleCountsFirst
    expect(store.viewCounts).toEqual({
      all: 19,
      running: 3,
      history: 16,
      needs_attention: 3,
      recent_results: 12,
    })

    pending.get('project-d')!.resolve(countsResponse(25, 15))
    await currentCountsLater
    expect(store.viewCounts).toEqual({
      all: 25,
      running: 3,
      history: 16,
      needs_attention: 3,
      recent_results: 15,
    })
  })

  it('全量拉取与分页列表共用请求序号，迟到的全量结果不覆盖新列表', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<never>>>()
    vi.mocked(apiGetTaskList).mockImplementation((params) => {
      const request = deferred<never>()
      pending.set(params?.page_size === 100 ? 'all-pages' : 'latest', request)
      return request.promise
    })
    const store = useTasksStore()

    const staleAll = store.fetchAllTasks({ view: 'recent_results' })
    const current = store.fetchTasks({ view: 'all', page: 1, page_size: 10 })
    pending.get('latest')!.resolve(taskListResponse(
      [{ id: 'latest-failure', status: 'failure' }],
      19
    ))
    await current
    expect(store.tasks.map(task => task.id)).toEqual(['latest-failure'])
    expect(store.total).toBe(19)

    pending.get('all-pages')!.resolve(taskListResponse(
      [{ id: 'stale-all-success', status: 'success' }],
      1
    ))
    await staleAll
    expect(store.tasks.map(task => task.id)).toEqual(['latest-failure'])
    expect(store.total).toBe(19)
    expect(store.loading).toBe(false)
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function taskListResponse(
  items: Array<{ id: string; status: string }>,
  total: number
): never {
  return {
    code: 200,
    message: 'ok',
    data: {
      items: items.map(item => ({
        id: item.id,
        tool_id: 'tool-1',
        status: item.status,
        progress: 0,
        created_at: '2026-12-26T00:00:00Z',
      })),
      total,
      page: 1,
      page_size: 10,
    },
  } as never
}

function countsResponse(all: number, recentResults: number): never {
  return {
    code: 200,
    message: 'ok',
    data: {
      all,
      running: 3,
      history: 16,
      needs_attention: 3,
      recent_results: recentResults,
    },
  } as never
}
