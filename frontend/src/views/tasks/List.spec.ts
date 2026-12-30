import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive } from 'vue'
import i18n from '@/locales'
import { ALL_DESIGN_TOOL_SLUGS } from '@/domain/design/runs'
import { listProjects } from '@/api/projects'
import ListView from './List.vue'

const mocks = vi.hoisted(() => ({
  route: { params: {} as Record<string, string>, query: {} as Record<string, unknown> },
  router: { push: vi.fn(), replace: vi.fn() },
  tasksStore: null as unknown as {
    tasks: unknown[]
    loading: boolean
    loadError: boolean
    total: number
    viewCounts: Record<string, number>
    fetchTasks: ReturnType<typeof vi.fn>
    fetchTaskCounts: ReturnType<typeof vi.fn>
    cancelTask: ReturnType<typeof vi.fn>
    retryTask: ReturnType<typeof vi.fn>
    deleteTask: ReturnType<typeof vi.fn>
  },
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

vi.mock('@/stores', () => ({
  useTasksStore: () => mocks.tasksStore,
  useToolsStore: () => mocks.toolsStore,
  useUserStore: () => mocks.userStore,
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
  template: '<button class="page-next" type="button" @click="$emit(\'change\', 2, pageSize)"></button>',
})

const AEmptyStub = defineComponent({
  name: 'AEmptyStub',
  props: { title: { type: String, default: '' } },
  template: '<div class="empty-stub">{{ title }}</div>',
})

const PassthroughStub = defineComponent({
  template: '<div><slot /></div>',
})

const ASelectStub = defineComponent({
  name: 'ASelectStub',
  props: { value: { type: [String, Number], default: undefined } },
  emits: ['change', 'update:value'],
  template: `<select :value="value ?? ''" @change="$emit('update:value', ($event.target).value); $emit('change', ($event.target).value)"><slot /></select>`,
})

const ASelectOptionStub = defineComponent({
  name: 'ASelectOptionStub',
  props: { value: { type: [String, Number], default: '' }, label: { type: String, default: '' } },
  template: '<option :value="value" :data-label="label"><slot /></option>',
})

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

function installStoreFixtures() {
  mocks.tasksStore.tasks = [
    makeTask('task-success-1', 'success'),
    makeTask('task-success-2', 'success'),
    makeTask('task-failure-1', 'failure'),
    makeTask('task-running-1', 'running'),
  ]
  mocks.tasksStore.total = 2
  mocks.tasksStore.viewCounts = {
    all: 4,
    running: 1,
    history: 3,
    needs_attention: 1,
    recent_results: 2,
  }
}

function mountList() {
  return mount(ListView, {
    global: {
      plugins: [i18n],
      stubs: {
        'a-tabs': ATabsStub,
        'a-tab-pane': ATabPaneStub,
        'a-tag': ATagStub,
        'a-badge': ABadgeStub,
        'a-table': ATableStub,
        'a-pagination': APaginationStub,
        'a-input-search': PassthroughStub,
        'a-select': ASelectStub,
        'a-select-option': ASelectOptionStub,
        'a-range-picker': PassthroughStub,
        'a-button': defineComponent({ template: '<button><slot /></button>' }),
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
        AppInlineError: PassthroughStub,
        ProjectWorkspaceNav: true,
        SkeletonList: true,
        LoadingBar: true,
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
}

describe('TaskCenter List 最近已完成筛选', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.route.params = {}
    mocks.route.query = {}
    mocks.tasksStore = reactive({
      tasks: [],
      loading: false,
      loadError: false,
      total: 0,
      viewCounts: { all: 0, running: 0, history: 0, needs_attention: 0, recent_results: 0 },
      fetchTasks: vi.fn().mockResolvedValue(undefined),
      fetchTaskCounts: vi.fn().mockResolvedValue(undefined),
      cancelTask: vi.fn().mockResolvedValue(undefined),
      retryTask: vi.fn().mockResolvedValue(undefined),
      deleteTask: vi.fn().mockResolvedValue(undefined),
    })
    installStoreFixtures()
  })

  it('URL 携带 view=recent_results 时请求、计数、选中态与列表同口径', async () => {
    mocks.route.query = { view: 'recent_results' }
    const wrapper = mountList()
    await flushPromises()

    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'recent_results',
      page: 1,
      page_size: 10,
    }))
    const countParams = mocks.tasksStore.fetchTaskCounts.mock.calls[
      mocks.tasksStore.fetchTaskCounts.mock.calls.length - 1
    ]?.[0]
    expect(countParams).not.toHaveProperty('view')

    expect(wrapper.findComponent(ATabsStub).props('activeKey')).toBe('recent_results')
    expect(wrapper.find('[data-testid="tasks-recent-results-filter"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tasks-recent-results-filter"]').text()).toBe('最近已完成')

    const renderedIds = wrapper.findAll('.table-row').map(row => row.attributes('data-id'))
    expect(renderedIds).toEqual(['task-success-1', 'task-success-2'])
    const panes = wrapper.findAll('.tab-pane-stub')
    const recentPane = panes[panes.length - 1]
    expect(recentPane?.text()).toContain('最近已完成')
    expect(recentPane?.find('.badge-stub').text()).toBe('2')
  })

  it('最近已完成下翻页不丢筛选', async () => {
    mocks.route.query = { view: 'recent_results' }
    mocks.tasksStore.total = 25
    mocks.tasksStore.viewCounts.recent_results = 25
    const wrapper = mountList()
    await flushPromises()

    await wrapper.find('.page-next').trigger('click')
    await flushPromises()

    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'recent_results',
      page: 2,
    }))
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  it('移除最近已完成标签后回到全部任务', async () => {
    mocks.route.query = { view: 'recent_results' }
    const wrapper = mountList()
    await flushPromises()

    await wrapper.find('[data-testid="tasks-recent-results-filter"]').trigger('click')
    await flushPromises()

    expect(mocks.router.replace).toHaveBeenCalledWith({ query: {} })
    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'all',
      page: 1,
    }))
    expect(wrapper.find('[data-testid="tasks-recent-results-filter"]').exists()).toBe(false)
    expect(wrapper.findComponent(ATabsStub).props('activeKey')).toBe('all')
  })

  it('切换标签时同步 view 参数，并从全部任务进入最近已完成', async () => {
    const wrapper = mountList()
    await flushPromises()

    await wrapper.find('.tab-recent').trigger('click')
    await flushPromises()

    expect(mocks.router.replace).toHaveBeenCalledWith({ query: { view: 'recent_results' } })
    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'recent_results',
    }))
    expect(wrapper.findComponent(ATabsStub).props('activeKey')).toBe('recent_results')
  })

  it('保留设计任务旧入口 type=design，切换视图后仍按设计工具筛选', async () => {
    mocks.route.query = { type: 'design' }
    const wrapper = mountList()
    await flushPromises()

    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'all',
      tool_slugs: [...ALL_DESIGN_TOOL_SLUGS],
    }))

    await wrapper.find('.tab-running').trigger('click')
    await flushPromises()

    expect(mocks.router.replace).toHaveBeenCalledWith({ query: { type: 'design', view: 'running' } })
    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'running',
      tool_slugs: [...ALL_DESIGN_TOOL_SLUGS],
    }))
    wrapper.unmount()
  })

  it('最近已完成叠加设计任务筛选时，清除筛选保留设计任务筛选参数', async () => {
    mocks.route.query = { type: 'design', view: 'recent_results' }
    const wrapper = mountList()
    await flushPromises()

    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'recent_results',
      tool_slugs: [...ALL_DESIGN_TOOL_SLUGS],
    }))
    expect(wrapper.find('[data-testid="tasks-recent-results-filter"]').exists()).toBe(true)

    await wrapper.find('[data-testid="tasks-recent-results-filter"]').trigger('click')
    await flushPromises()

    expect(mocks.router.replace).toHaveBeenCalledWith({ query: { type: 'design' } })
    expect(mocks.tasksStore.fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({
      view: 'all',
      page: 1,
      tool_slugs: [...ALL_DESIGN_TOOL_SLUGS],
    }))
    expect(wrapper.find('[data-testid="tasks-recent-results-filter"]').exists()).toBe(false)
    expect(wrapper.findComponent(ATabsStub).props('activeKey')).toBe('all')
  })

  it('筛选栏支持在全部项目与指定项目间切换并保留筛选 query', async () => {
    vi.mocked(listProjects).mockResolvedValue({
      data: {
        items: [
          { id: 'project-1', name: '项目一' },
          { id: 'project-2', name: '项目二' },
        ],
      },
    } as never)
    mocks.route.query = { view: 'running', type: 'design' }
    const wrapper = mountList()
    await flushPromises()

    const select = wrapper.get('[data-testid="tasks-project-filter"]')
    expect((select.element as HTMLSelectElement).value).toBe('')
    expect(select.findAll('option').map(opt => opt.text())).toEqual(['项目一', '项目二'])

    await select.setValue('project-2')
    expect(mocks.router.push).toHaveBeenCalledWith({
      path: '/projects/project-2/tasks',
      query: { view: 'running', type: 'design' },
    })
  })

  it('在项目任务列表内清除项目筛选时切回 /tasks 并保留筛选 query', async () => {
    vi.mocked(listProjects).mockResolvedValue({
      data: {
        items: [{ id: 'project-1', name: '项目一' }],
      },
    } as never)
    mocks.route.params = { projectId: 'project-1' }
    mocks.route.query = { view: 'history', project_id: 'project-1' }
    const wrapper = mountList()
    await flushPromises()

    const select = wrapper.get('[data-testid="tasks-project-filter"]')
    expect((select.element as HTMLSelectElement).value).toBe('project-1')

    wrapper.findComponent({ name: 'ASelectStub' }).vm.$emit('change', undefined)
    await flushPromises()
    expect(mocks.router.push).toHaveBeenCalledWith({
      path: '/tasks',
      query: { view: 'history' },
    })
  })

  it('类型筛选未选时为空占位，清除后移除 type 参数', async () => {
    mocks.route.query = { view: 'running', type: 'design' }
    const wrapper = mountList()
    await flushPromises()

    const typeSelect = wrapper.get('[data-testid="tasks-type-filter"]')
    expect((typeSelect.element as HTMLSelectElement).value).toBe('design')
    expect(typeSelect.findAll('option').map(opt => opt.attributes('value'))).not.toContain('all')

    await typeSelect.trigger('change')
    const selects = wrapper.findAllComponents({ name: 'ASelectStub' })
    selects[2]!.vm.$emit('change', undefined)
    await flushPromises()

    expect(mocks.router.replace).toHaveBeenCalledWith({ query: { view: 'running' } })
  })
})
