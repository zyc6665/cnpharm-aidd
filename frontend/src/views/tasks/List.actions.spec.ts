import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive } from 'vue'
import i18n from '@/locales'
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
  userStore: { isAdmin: true, user: { id: 'admin-1' } },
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

const PassthroughStub = defineComponent({ template: '<div><slot /></div>' })

const ATableStub = defineComponent({
  name: 'ATableStub',
  props: { columns: { type: Array, default: () => [] }, dataSource: { type: Array, default: () => [] } },
  template: `
    <div class="table-stub">
      <div v-for="row in dataSource" :key="row.id" class="table-row" :data-id="row.id">
        <template v-for="column in columns" :key="column.key">
          <div class="table-cell" :data-col="column.key">
            <slot name="bodyCell" :column="column" :record="row" />
          </div>
        </template>
      </div>
    </div>
  `,
})

const ADropdownStub = defineComponent({
  name: 'ADropdownStub',
  template:
    '<div class="dropdown-stub"><slot /><div class="dropdown-overlay"><slot name="overlay" /></div></div>',
})

const AMenuItemStub = defineComponent({
  name: 'AMenuItemStub',
  emits: ['click'],
  template: '<div class="menu-item" @click.stop="$emit(\'click\')"><slot /></div>',
})

const AButtonStub = defineComponent({
  name: 'AButtonStub',
  emits: ['click'],
  template: '<button type="button" @click.stop="$emit(\'click\')"><slot /></button>',
})

const ATagStub = defineComponent({
  props: { visible: { type: Boolean, default: true } },
  emits: ['close'],
  template: '<span v-if="visible" class="tag-stub" @click="$emit(\'close\')"><slot /></span>',
})

const stubs = {
  'a-tabs': defineComponent({
    props: { activeKey: { type: String, default: '' } },
    template: '<div class="tabs-stub"><slot /></div>',
  }),
  'a-tab-pane': PassthroughStub,
  'a-tag': ATagStub,
  'a-badge': PassthroughStub,
  'a-table': ATableStub,
  'a-dropdown': ADropdownStub,
  'a-menu': PassthroughStub,
  'a-menu-item': AMenuItemStub,
  'a-menu-divider': true,
  'a-pagination': true,
  'a-input-search': PassthroughStub,
  'a-select': PassthroughStub,
  'a-select-option': PassthroughStub,
  'a-range-picker': PassthroughStub,
  'a-button': AButtonStub,
  'a-space': PassthroughStub,
  'a-switch': PassthroughStub,
  'a-progress': PassthroughStub,
  'a-alert': PassthroughStub,
  AppPageHeader: true,
  AppFilterBar: PassthroughStub,
  AppEmptyState: true,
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
  DownOutlined: true,
}

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    name: '分子生成任务',
    status: 'success',
    progress: 100,
    created_at: '2026-12-26T00:00:00Z',
    tool_slug: 'pocket2mol',
    tool: { name: '工具' },
    ...overrides,
  }
}

function mountList() {
  return mount(ListView, { global: { plugins: [i18n], stubs } })
}

describe('TaskCenter List actions (U22)', () => {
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
  })

  it('成功任务的主操作是查看结果，删除收进「更多」菜单', async () => {
    mocks.tasksStore.tasks = [makeTask()]
    mocks.tasksStore.viewCounts.all = 1
    mocks.tasksStore.total = 1
    const wrapper = mountList()
    await flushPromises()

    expect(wrapper.find('[data-testid="tasks-open-result"]').exists()).toBe(true)
    const deleteAction = wrapper.get('[data-testid="tasks-delete-action"]')
    expect(deleteAction.element.closest('.dropdown-overlay')).toBeTruthy()

    await deleteAction.trigger('click')
    await flushPromises()
    expect(mocks.tasksStore.deleteTask).toHaveBeenCalledWith('task-1')
  })

  it('点击任务名称进入详情，更多菜单提供查看详情入口', async () => {
    mocks.tasksStore.tasks = [makeTask()]
    mocks.tasksStore.viewCounts.all = 1
    const wrapper = mountList()
    await flushPromises()

    await wrapper.get('.tasks-table__name').trigger('click')
    expect(mocks.router.push).toHaveBeenCalledWith({
      path: '/tasks/task-1',
      query: { from: '/tasks' }
    })

    await wrapper.get('[data-testid="tasks-open-detail"]').trigger('click')
    expect(mocks.router.push).toHaveBeenCalledTimes(2)
  })

  it('失败任务不展示查看结果主操作，更多菜单提供重试与删除', async () => {
    mocks.tasksStore.tasks = [makeTask({ id: 'task-failed', status: 'failure', progress: 30 })]
    mocks.tasksStore.viewCounts.all = 1
    const wrapper = mountList()
    await flushPromises()

    expect(wrapper.find('[data-testid="tasks-open-result"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tasks-retry-action"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tasks-delete-action"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tasks-cancel-action"]').exists()).toBe(false)
  })
})
