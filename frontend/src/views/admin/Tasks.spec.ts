import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Tasks from './Tasks.vue'
import {
  cancelTask,
  deleteTask,
  getResourceWaitStats,
  getTaskDetail,
  getTaskList,
  retryTask,
} from '@/api/tasks'
import { getSystemStats } from '@/api/system'
import { getToolList } from '@/api/tools'
import i18n from '@/locales'
import type { Task } from '@/types/models'

vi.mock('ant-design-vue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ant-design-vue')>()
  return {
    ...actual,
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
    Modal: { confirm: vi.fn() },
  }
})

vi.mock('@/api/tasks', () => ({
  cancelTask: vi.fn(),
  deleteTask: vi.fn(),
  getResourceWaitStats: vi.fn(),
  getTaskDetail: vi.fn(),
  getTaskList: vi.fn(),
  retryTask: vi.fn(),
}))

vi.mock('@/api/system', () => ({
  getSystemStats: vi.fn(),
}))

vi.mock('@/api/tools', () => ({
  getToolList: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'scroll', 'loading', 'pagination', 'rowKey'],
  template: '<div class="stub-table" />',
}

const AMenu = {
  name: 'AMenu',
  emits: ['click'],
  template: '<div class="stub-menu"><slot /></div>',
}

const slotStub = { template: '<div><slot /><slot name="actions" /><slot name="overlay" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppFilterBar: slotStub,
  AppEmptyState: slotStub,
  AppInlineError: slotStub,
  SkeletonList: { template: '<div />' },
  SkeletonCard: { template: '<div />' },
  AppRawJson: { template: '<div />' },
  ATable,
  AForm: slotStub,
  AFormItem: slotStub,
  AInput: { template: '<input />' },
  ASelect: slotStub,
  ASelectOption: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  ACard: slotStub,
  ATag: slotStub,
  AProgress: { template: '<div />' },
  ATooltip: slotStub,
  ADrawer: slotStub,
  ADescriptions: slotStub,
  ADescriptionsItem: slotStub,
  ADivider: slotStub,
  AAlert: slotStub,
  ADropdown: slotStub,
  AMenu,
  AMenuItem: slotStub,
  DownOutlined: { template: '<i />' },
  DeleteOutlined: { template: '<i />' },
  EyeOutlined: { template: '<i />' },
  RedoOutlined: { template: '<i />' },
  ReloadOutlined: { template: '<i />' },
  SearchOutlined: { template: '<i />' },
  StopOutlined: { template: '<i />' },
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-0001-abcdef',
    tool_id: 'tool-1',
    tool_name: 'Pocket Prediction',
    user_id: 'user-1',
    user_name: 'Alice',
    status: 'running',
    progress: 40,
    inputs: { params: {}, file_ids: [] },
    created_at: '2026-08-20T00:00:00Z',
    ...overrides,
  }
}

async function mountTasks() {
  const wrapper = mount(Tasks, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台任务页（U34）', () => {
  beforeEach(() => {
    vi.mocked(getSystemStats).mockReset()
    vi.mocked(getResourceWaitStats).mockReset()
    vi.mocked(getTaskList).mockReset()
    vi.mocked(getToolList).mockReset()
    vi.mocked(getTaskDetail).mockReset()
    vi.mocked(cancelTask).mockReset()
    vi.mocked(retryTask).mockReset()
    vi.mocked(deleteTask).mockReset()

    vi.mocked(getSystemStats).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        total_users: 1,
        total_tools: 1,
        total_tasks: 12,
        total_files: 0,
        pending_tasks: 4,
        running_tasks: 3,
        completed_tasks: 3,
        failed_tasks: 2,
        sse_subscriptions: 0,
      },
    } as never)
    vi.mocked(getResourceWaitStats).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        total: 5,
        by_category: { quota: 2, worker_capacity: 1, gpu: 1, external_capacity: 1 },
        by_reason: {},
      },
    } as never)
    vi.mocked(getTaskList).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [makeTask()], total: 3 },
    } as never)
    vi.mocked(getToolList).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [], total: 0 },
    } as never)
  })

  it('状态统计压成单行并展示各状态计数', async () => {
    const wrapper = await mountTasks()

    expect(wrapper.find('[data-testid="task-status-strip"]').exists()).toBe(true)
    const chips = wrapper.findAll('.task-status-chip')
    expect(chips).toHaveLength(5)
    expect(wrapper.find('[data-status="all"]').text()).toContain('12')
    expect(wrapper.find('[data-status="running"]').text()).toContain('3')
    expect(wrapper.find('[data-status="pending"]').text()).toContain('4')
    expect(wrapper.find('[data-status="failure"]').text()).toContain('2')
    expect(wrapper.find('[data-testid="task-resource-wait-chip"]').text()).toContain('5')
  })

  it('点击数字卡片直接按对应状态筛选，计数与列表口径一致', async () => {
    const wrapper = await mountTasks()
    vi.mocked(getTaskList).mockClear()
    vi.mocked(getTaskList).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [makeTask({ status: 'running' })], total: 3 },
    } as never)

    await wrapper.find('[data-status="running"]').trigger('click')
    await flushPromises()

    expect(getTaskList).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'running', page: 1 })
    )
    expect(wrapper.find('[data-status="running"]').classes()).toContain('is-active')
    expect(wrapper.find('[data-status="running"]').text()).toContain('3')
    const table = wrapper.findComponent(ATable)
    expect(table.props('dataSource')).toHaveLength(1)
  })

  it('资源等待分类通过下拉菜单联动筛选', async () => {
    const wrapper = await mountTasks()
    vi.mocked(getTaskList).mockClear()

    const menu = wrapper.findComponent(AMenu)
    menu.vm.$emit('click', { key: 'gpu' })
    await flushPromises()

    expect(getTaskList).toHaveBeenLastCalledWith(
      expect.objectContaining({ resource_wait_category: 'gpu', page: 1 })
    )
    expect(wrapper.find('[data-testid="task-resource-wait-chip"]').classes()).toContain('is-active')
  })

  it('任务宽表内部滚动并固定右侧操作列', async () => {
    const wrapper = await mountTasks()
    const table = wrapper.findComponent(ATable)
    expect(table.props('scroll')).toEqual({ x: 1180 })
    const columns = table.props('columns') as Array<{ key: string; fixed?: string }>
    expect(columns.find(column => column.key === 'actions')?.fixed).toBe('right')
  })
})
