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
  template: `<div class="stub-table">
    <div v-for="record in dataSource" :key="record.id" class="stub-row">
      <template v-for="column in columns" :key="column.key">
        <slot name="bodyCell" :column="column" :record="record" />
      </template>
    </div>
  </div>`,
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

  it('资源画像对象支持展示 gpu_count、nvidia.com/gpu 与 gpu_memory_gb', async () => {
    vi.mocked(adminGetToolCategories).mockResolvedValue({ code: 200, message: 'ok', data: [] } as never)
    vi.mocked(getToolList).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        items: [
          makeTool({
            id: 'tool-gpu-count',
            slug: 'gnina-custom',
            current_version: {
              id: 'ver-1',
              tool_id: 'tool-gpu-count',
              version: '1.0.0',
              is_active: true,
              deprecated: false,
              config: {
                type: 'k8s_job',
                resource_profile: {
                  tier: 'gpu-large',
                  cpu: 8,
                  memory_gb: 32,
                  gpu_count: 2,
                  gpu_memory_gb: 24,
                },
              },
            } as Tool['current_version'],
          }),
          makeTool({
            id: 'tool-k8s-gpu',
            slug: 'boltz-k8s',
            current_version: {
              id: 'ver-2',
              tool_id: 'tool-k8s-gpu',
              version: '1.0.0',
              is_active: true,
              deprecated: false,
              config: {
                type: 'k8s_job',
                resource_profile: {
                  tier: 'gpu',
                  cpu: 4,
                  memory_gb: 16,
                  'nvidia.com/gpu': 1,
                },
              },
            } as Tool['current_version'],
          }),
        ],
        total: 2,
      },
    } as never)

    const wrapper = mount(Tools, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    expect(wrapper.text()).toContain('gpu-large · 8 vCPU · 32 GB · 2 GPU · 24 GB VRAM')
    expect(wrapper.text()).toContain('gpu · 4 vCPU · 16 GB · 1 GPU')
  })
})
