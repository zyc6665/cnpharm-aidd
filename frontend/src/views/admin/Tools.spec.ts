import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Tools from './Tools.vue'
import { adminGetToolCategories, getToolList } from '@/api/tools'
import i18n from '@/locales'
import type { Tool } from '@/types/models'

const routerPush = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
}))

vi.mock('@/api/tools', () => ({
  adminGetToolCategories: vi.fn(),
  deleteTool: vi.fn(),
  getToolList: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'scroll', 'loading', 'pagination', 'rowKey', 'rowClassName'],
  template: '<div class="stub-table" />',
}

const slotStub = { template: '<div><slot /><slot name="actions" /><slot name="overlay" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppFilterBar: slotStub,
  AppEmptyState: slotStub,
  AppInlineError: slotStub,
  SkeletonList: { template: '<div />' },
  ToolExampleManager: { template: '<div />' },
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
  ADropdown: slotStub,
  AMenu: slotStub,
  AMenuItem: slotStub,
  AMenuDivider: { template: '<div />' },
  AModal: slotStub,
  BookOutlined: { template: '<i />' },
  PlusOutlined: { template: '<i />' },
  SearchOutlined: { template: '<i />' },
  ReloadOutlined: { template: '<i />' },
  EditOutlined: { template: '<i />' },
  DownOutlined: { template: '<i />' },
  HistoryOutlined: { template: '<i />' },
  AppstoreOutlined: { template: '<i />' },
  DeleteOutlined: { template: '<i />' },
}

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    id: 'tool-1',
    slug: 'pocket-prediction',
    name: 'Pocket Prediction',
    description: 'predict pockets',
    tags: [],
    status: 'published',
    is_public: true,
    gpu_required: true,
    created_at: '2026-08-20T00:00:00Z',
    ...overrides,
  }
}

describe('管理后台工具表格宽度（U25）', () => {
  beforeEach(() => {
    vi.mocked(adminGetToolCategories).mockReset()
    vi.mocked(getToolList).mockReset()
    routerPush.mockReset()
  })

  it('宽表使用内部横向滚动并固定右侧操作列', async () => {
    vi.mocked(adminGetToolCategories).mockResolvedValue({ code: 200, message: 'ok', data: [] } as never)
    vi.mocked(getToolList).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [makeTool()], total: 1 },
    } as never)

    const wrapper = mount(Tools, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    const table = wrapper.findComponent(ATable)
    expect(table.exists()).toBe(true)
    expect(table.props('scroll')).toEqual({ x: 1080 })

    const columns = table.props('columns') as Array<{ key: string; fixed?: string }>
    expect(columns.find(column => column.key === 'actions')?.fixed).toBe('right')
  })
})
