import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import i18n from '@/locales'
import { getTaskCounts as apiGetTaskCounts, getTaskList as apiGetTaskList } from '@/api/tasks'
import { useTasksStore } from '@/stores/tasks'
import ListView from './List.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  route: { params: {} as Record<string, string>, query: {} as Record<string, unknown> },
  router: { push: vi.fn(), replace: vi.fn() },
  toolsStore: { tools: [] as unknown[], fetchTools: vi.fn().mockResolvedValue(undefined) },
  userStore: { isAdmin: false, user: { id: 'user-1' } },
}))

vi.mock('vue-router', async () => {
  const { reactive: reactiveRoute } = await import('vue')
  const route = reactiveRoute({ params: {}, query: {} as Record<string, unknown> })
  mocks.route = route
  mocks.router.replace.mockImplementation(async (location: { query?: Record<string, unknown> }) => {
    route.query = { ...(location.query ?? {}) }
  })
  return {
    useRoute: () => route,
    useRouter: () => mocks.router,
  }
})

vi.mock('@/stores', async () => {
  const { useTasksStore: realUseTasksStore } = await import('@/stores/tasks')
  return {
    useTasksStore: realUseTasksStore,
    useToolsStore: () => mocks.toolsStore,
    useUserStore: () => mocks.userStore,
  }
})

vi.mock('@/api/tasks', () => ({
  getTaskList: vi.fn(),
  getTaskCounts: vi.fn(),
  getTaskDetail: vi.fn(),
  createTask: vi.fn(),
  prepareTaskRun: vi.fn(),
  cancelTask: vi.fn(),
  retryTask: vi.fn(),
  deleteTask: vi.fn(),
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/api/projects', () => ({
  getProjectOverview: vi.fn().mockResolvedValue({ data: { project: { id: 'project-1', name: '项目' } } }),
  listProjects: vi.fn().mockResolvedValue({ data: { items: [] } }),
}))

const ATabsStub = defineComponent({
  name: 'ATabsStub',
  props: { activeKey: { type: String, default: '' } },
  emits: ['update:activeKey', 'change'],
  methods: {
    selectTab(key: string) {
      this.$emit('update:activeKey', key)
      this.$emit('change', key)
    },
  },
  template: `
    <div class="tabs-stub" :data-active="activeKey">
      <button class="tab-all" type="button" @click="selectTab('all')"></button>
      <button class="tab-running" type="button" @click="selectTab('running')"></button>
      <button class="tab-recent" type="button" @click="selectTab('recent_results')"></button>
      <slot />
    </div>
  `,
})

const ATabPaneStub = defineComponent({
  name: 'ATabPaneStub',
  template: '<span class="tab-pane-stub"><slot name="tab" /></span>',
})

const ATagStub = defineComponent({
  name: 'ATagStub',
  props: { visible: { type: Boolean, default: true } },
  emits: ['close'],
  template: `<span v-if="visible" class="tag-stub" @click="$emit('close')"><slot /></span>`,
})

const ABadgeStub = defineComponent({
  name: 'ABadgeStub',
  props: { count: { type: Number, default: 0 } },
  template: '<span class="badge-stub" :data-count="count">{{ count }}</span>',
})

const ATableStub = defineComponent({
  name: 'ATableStub',
  props: { dataSource: { type: Array, default: () => [] } },
  template: `
    <div class="table-stub">
      <div v-for="row in dataSource" :key="row.id" class="table-row" :data-id="row.id">
        {{ row.id }}
      </div>
    </div>
  `,
})

const APaginationStub = defineComponent({
  name: 'APaginationStub',
  props: { total: { type: Number, default: 0 }, pageSize: { type: Number, default: 10 } },
  emits: ['change'],
  template: `
    <div class="pagination-stub" :data-total="total">
      <span class="pagination-total">{{ total }}</span>
      <button class="page-next" type="button" @click="$emit('change', 2, pageSize)">2</button>
    </div>
  `,
})

const AEmptyStub = defineComponent({
  name: 'AEmptyStub',
  props: { title: { type: String, default: '' } },
  template: '<div class="empty-stub">{{ title }}</div>',
})

const AppInlineErrorStub = defineComponent({
  name: 'AppInlineErrorStub',
  props: { title: { type: String, default: '' }, description: { type: String, default: '' } },
  template: `<div data-testid="tasks-inline-error"><span class="error-title">{{ title }}</span><slot /></div>`,
})

const LoadingBarStub = defineComponent({
  name: 'LoadingBarStub',
  props: { active: { type: Boolean, default: false } },
  template: '<div class="loading-bar-stub" :data-active="String(Boolean(active))" />',
})

const SkeletonListStub = defineComponent({
  name: 'SkeletonListStub',
  template: '<div data-testid="skeleton-list" />',
})

const AButtonStub = defineComponent({
  name: 'AButtonStub',
  emits: ['click'],
  template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
})

const PassthroughStub = defineComponent({
  template: '<div><slot /></div>',
})

const TAB_ORDER = ['all', 'running', 'needs_attention', 'history', 'recent_results'] as const

function makeTask(id: string, status: string) {
  return {
    id,
    tool_id: 'tool-1',
    status,
    progress: status === 'success' ? 100 : 20,
    created_at: '2026-12-26T00:00:00Z',
    tool: { name: '工具' },
  }
}

const SUCCESS_PAGE_1 = Array.from({ length: 10 }, (_, index) => makeTask(`recent-${index + 1}`, 'success'))
const SUCCESS_PAGE_2 = [makeTask('recent-11', 'success'), makeTask('recent-12', 'success')]
const ALL_PAGE_1 = [
  makeTask('all-success-1', 'success'),
  makeTask('all-success-2', 'success'),
  makeTask('all-success-3', 'success'),
  makeTask('all-success-4', 'success'),
  makeTask('all-success-5', 'success'),
  makeTask('all-failure-1', 'failure'),
  makeTask('all-running-1', 'running'),
  makeTask('all-timeout-1', 'timeout'),
  makeTask('all-queued-1', 'queued'),
  makeTask('all-canceled-1', 'canceled'),
]

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function taskListEnvelope(items: ReturnType<typeof makeTask>[], total: number): never {
  return {
    code: 200,
    message: 'ok',
    data: { items, total, page: 1, page_size: 10 },
  } as never
}

function countsEnvelope(all: number, recentResults: number): never {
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

interface ListRequestEntry {
  params: Record<string, unknown> | undefined
  request: Deferred<never>
}

function mockTaskListByCall(): ListRequestEntry[] {
  const entries: ListRequestEntry[] = []
  vi.mocked(apiGetTaskList).mockImplementation((params) => {
    const request = deferred<never>()
    entries.push({ params: params as Record<string, unknown> | undefined, request })
    return request.promise
  })
  return entries
}

function mockTaskCountsByCall(): ListRequestEntry[] {
  const entries: ListRequestEntry[] = []
  vi.mocked(apiGetTaskCounts).mockImplementation((params) => {
    const request = deferred<never>()
    entries.push({ params: params as Record<string, unknown> | undefined, request })
    return request.promise
  })
  return entries
}

function mountList() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(ListView, {
    global: {
      plugins: [pinia, i18n],
      stubs: {
        'a-tabs': ATabsStub,
        'a-tab-pane': ATabPaneStub,
        'a-tag': ATagStub,
        'a-badge': ABadgeStub,
        'a-table': ATableStub,
        'a-pagination': APaginationStub,
        'a-input-search': PassthroughStub,
        'a-select': PassthroughStub,
        'a-select-option': PassthroughStub,
        'a-range-picker': PassthroughStub,
        'a-button': AButtonStub,
        'a-space': PassthroughStub,
        'a-switch': PassthroughStub,
        'a-progress': PassthroughStub,
        'a-alert': defineComponent({
          props: { message: { type: String, default: '' } },
          template: '<div>{{ message }}</div>',
        }),
        AppPageHeader: true,
        AppFilterBar: PassthroughStub,
        AppEmptyState: AEmptyStub,
        AppInlineError: AppInlineErrorStub,
        ProjectWorkspaceNav: true,
        SkeletonList: SkeletonListStub,
        LoadingBar: LoadingBarStub,
        UnorderedListOutlined: true,
        SyncOutlined: true,
        LoadingOutlined: true,
        HistoryOutlined: true,
        CheckCircleOutlined: true,
        ReloadOutlined: true,
        DashboardOutlined: true,
        ClockCircleOutlined: true,
        CloseCircleOutlined: true,
      },
    },
  })
  return { wrapper, store: useTasksStore() }
}

function tableRowIds(wrapper: ReturnType<typeof mountList>['wrapper']) {
  return wrapper.findAll('.table-row').map(row => row.attributes('data-id'))
}

function pageTotal(wrapper: ReturnType<typeof mountList>['wrapper']) {
  return wrapper.find('.pagination-total').text()
}

function activeTabKey(wrapper: ReturnType<typeof mountList>['wrapper']) {
  return wrapper.findComponent(ATabsStub).props('activeKey')
}

function tabTexts(wrapper: ReturnType<typeof mountList>['wrapper']) {
  return wrapper.findAll('.tab-pane-stub').map(pane => pane.text().replace(/\s+/g, ''))
}

function activeTabText(wrapper: ReturnType<typeof mountList>['wrapper']) {
  const index = TAB_ORDER.indexOf(activeTabKey(wrapper) as (typeof TAB_ORDER)[number])
  const panes = wrapper.findAll('.tab-pane-stub')
  return index >= 0 ? panes[index]?.text().replace(/\s+/g, '') : ''
}

function filterTagExists(wrapper: ReturnType<typeof mountList>['wrapper']) {
  return wrapper.find('[data-testid="tasks-recent-results-filter"]').exists()
}

function loadingBarActive(wrapper: ReturnType<typeof mountList>['wrapper']) {
  const bar = wrapper.find('.loading-bar-stub')
  return bar.exists() && bar.attributes('data-active') === 'true'
}

describe('TaskCenter List 异步筛选与请求乱序（真实 tasks store）', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.route.params = {}
    mocks.route.query = {}
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  it('翻页后立刻清除筛选：迟到的最近已完成响应不覆盖全部任务列表、总数与标签', async () => {
    mocks.route.query = { view: 'recent_results' }
    const listRequests = mockTaskListByCall()
    const countRequests = mockTaskCountsByCall()
    const { wrapper } = mountList()
    await flushPromises()

    expect(listRequests).toHaveLength(1)
    expect(listRequests[0]!.params).toEqual(expect.objectContaining({
      view: 'recent_results',
      page: 1,
      page_size: 10,
    }))
    expect(countRequests).toHaveLength(1)

    // 初始列表返回（成功 10 条，共 12 条）；初始计数暂挂起，稍后用于验证计数乱序
    listRequests[0]!.request.resolve(taskListEnvelope(SUCCESS_PAGE_1, 12))
    await flushPromises()
    expect(tableRowIds(wrapper)).toEqual(SUCCESS_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('12')
    expect(activeTabKey(wrapper)).toBe('recent_results')
    expect(filterTagExists(wrapper)).toBe(true)

    // 翻页：第 2 页请求挂起，后台刷新进度条出现
    await wrapper.find('.page-next').trigger('click')
    await flushPromises()
    expect(listRequests).toHaveLength(2)
    expect(listRequests[1]!.params).toEqual(expect.objectContaining({
      view: 'recent_results',
      page: 2,
      page_size: 10,
    }))
    expect(loadingBarActive(wrapper)).toBe(true)

    // 立刻关闭「最近已完成」筛选标签 → 发出全部任务请求
    await wrapper.find('[data-testid="tasks-recent-results-filter"]').trigger('click')
    await flushPromises()
    expect(mocks.router.replace).toHaveBeenCalledWith({ query: {} })
    expect(listRequests).toHaveLength(3)
    expect(listRequests[2]!.params).toEqual(expect.objectContaining({
      view: 'all',
      page: 1,
      page_size: 10,
    }))
    expect(countRequests).toHaveLength(2)
    expect(activeTabKey(wrapper)).toBe('all')
    expect(filterTagExists(wrapper)).toBe(false)
    expect(loadingBarActive(wrapper)).toBe(true)

    // 全部任务先返回：列表、总数、选中态与标签按全部任务口径
    listRequests[2]!.request.resolve(taskListEnvelope(ALL_PAGE_1, 19))
    countRequests[1]!.request.resolve(countsEnvelope(19, 12))
    await flushPromises()
    expect(tableRowIds(wrapper)).toEqual(ALL_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('19')
    expect(activeTabKey(wrapper)).toBe('all')
    expect(activeTabText(wrapper)).toBe('全部任务19')
    expect(tabTexts(wrapper)).toContain('最近已完成12')
    // 当前请求已完成；仍在途的旧第 2 页请求不应左右当前完成标记
    expect(loadingBarActive(wrapper)).toBe(false)

    // 迟到的最近已完成第 2 页响应返回：不得覆盖列表、总数、选中态与标签
    listRequests[1]!.request.resolve(taskListEnvelope(SUCCESS_PAGE_2, 12))
    await flushPromises()
    expect(tableRowIds(wrapper)).toEqual(ALL_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('19')
    expect(activeTabKey(wrapper)).toBe('all')
    expect(activeTabText(wrapper)).toBe('全部任务19')
    expect(tabTexts(wrapper)).toContain('最近已完成12')
    expect(filterTagExists(wrapper)).toBe(false)
    expect(loadingBarActive(wrapper)).toBe(false)

    // 迟到的旧计数响应（不同口径）也不能覆盖标签计数
    countRequests[0]!.request.resolve(countsEnvelope(7, 5))
    await flushPromises()
    expect(activeTabText(wrapper)).toBe('全部任务19')
    expect(tabTexts(wrapper)).toContain('最近已完成12')
    expect(activeTabKey(wrapper)).toBe('all')
  })

  it('初始列表仍在途时切换筛选：旧响应先到不渲染且保留加载态，当前请求返回后才显示新列表', async () => {
    mocks.route.query = { view: 'recent_results' }
    const listRequests = mockTaskListByCall()
    const countRequests = mockTaskCountsByCall()
    const { wrapper } = mountList()
    await flushPromises()

    expect(listRequests).toHaveLength(1)
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(true)
    expect(loadingBarActive(wrapper)).toBe(false)

    // 初始请求未返回时切到「全部任务」
    await wrapper.find('.tab-all').trigger('click')
    await flushPromises()
    expect(mocks.router.replace).toHaveBeenCalledWith({ query: {} })
    expect(listRequests).toHaveLength(2)
    expect(listRequests[1]!.params).toEqual(expect.objectContaining({ view: 'all', page: 1 }))
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(true)
    expect(activeTabKey(wrapper)).toBe('all')

    // 旧的最近已完成响应先返回：不渲染、不结束当前加载态
    listRequests[0]!.request.resolve(taskListEnvelope(SUCCESS_PAGE_1, 12))
    await flushPromises()
    expect(wrapper.findAll('.table-row')).toHaveLength(0)
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(true)
    expect(activeTabKey(wrapper)).toBe('all')

    // 当前的全部任务响应返回后才展示新列表
    listRequests[1]!.request.resolve(taskListEnvelope(ALL_PAGE_1, 19))
    countRequests[1]!.request.resolve(countsEnvelope(19, 12))
    await flushPromises()
    expect(tableRowIds(wrapper)).toEqual(ALL_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('19')
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(false)
    expect(loadingBarActive(wrapper)).toBe(false)

    countRequests[0]!.request.resolve(countsEnvelope(7, 5))
    await flushPromises()
    expect(activeTabText(wrapper)).toBe('全部任务19')
  })

  it('旧筛选请求失败不显示列表错误态，当前筛选成功后正常展示全部任务', async () => {
    mocks.route.query = { view: 'recent_results' }
    const listRequests = mockTaskListByCall()
    const countRequests = mockTaskCountsByCall()
    const { wrapper, store } = mountList()
    await flushPromises()

    // 初始请求仍在途时关闭筛选标签
    await wrapper.find('[data-testid="tasks-recent-results-filter"]').trigger('click')
    await flushPromises()
    expect(listRequests).toHaveLength(2)
    expect(listRequests[1]!.params).toEqual(expect.objectContaining({ view: 'all', page: 1 }))
    expect(activeTabKey(wrapper)).toBe('all')

    // 旧请求失败：不应进入错误态，也不应结束当前请求的加载态
    listRequests[0]!.request.reject(new Error('旧筛选请求失败'))
    await flushPromises()
    expect(wrapper.find('[data-testid="tasks-inline-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(true)
    expect(store.loadError).toBe(false)
    expect(store.loading).toBe(true)

    listRequests[1]!.request.resolve(taskListEnvelope(ALL_PAGE_1, 19))
    countRequests[1]!.request.resolve(countsEnvelope(19, 12))
    await flushPromises()
    expect(wrapper.find('[data-testid="tasks-inline-error"]').exists()).toBe(false)
    expect(tableRowIds(wrapper)).toEqual(ALL_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('19')
    expect(activeTabKey(wrapper)).toBe('all')
    expect(filterTagExists(wrapper)).toBe(false)

    countRequests[0]!.request.resolve(countsEnvelope(7, 5))
    await flushPromises()
    expect(activeTabText(wrapper)).toBe('全部任务19')
  })

  it('当前列表请求失败显示错误态，点击重试后恢复列表并清除错误', async () => {
    mocks.route.query = {}
    const listRequests = mockTaskListByCall()
    const countRequests = mockTaskCountsByCall()
    const { wrapper, store } = mountList()
    await flushPromises()

    expect(listRequests).toHaveLength(1)
    listRequests[0]!.request.reject(new Error('当前筛选请求失败'))
    await flushPromises()
    expect(store.loadError).toBe(true)
    expect(store.loading).toBe(false)
    expect(wrapper.find('[data-testid="tasks-inline-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(false)
    expect(wrapper.findAll('.table-row')).toHaveLength(0)
    expect(wrapper.find('[data-testid="tasks-inline-error"] button').exists()).toBe(true)

    countRequests[0]!.request.resolve(countsEnvelope(19, 12))
    await flushPromises()

    await wrapper.find('[data-testid="tasks-inline-error"] button').trigger('click')
    await flushPromises()
    expect(listRequests).toHaveLength(2)
    expect(listRequests[1]!.params).toEqual(expect.objectContaining({
      view: 'all',
      page: 1,
      page_size: 10,
    }))
    expect(wrapper.find('[data-testid="skeleton-list"]').exists()).toBe(true)

    listRequests[1]!.request.resolve(taskListEnvelope(ALL_PAGE_1, 19))
    await flushPromises()
    expect(store.loadError).toBe(false)
    expect(wrapper.find('[data-testid="tasks-inline-error"]').exists()).toBe(false)
    expect(tableRowIds(wrapper)).toEqual(ALL_PAGE_1.map(task => task.id))
    expect(pageTotal(wrapper)).toBe('19')
    expect(loadingBarActive(wrapper)).toBe(false)
  })
})
