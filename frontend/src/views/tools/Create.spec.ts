import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Create from './Create.vue'
import i18n from '@/locales'

const routerPush = vi.fn()
const routerBack = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'AdminToolEdit', params: { id: 'tool-1' } }),
  useRouter: () => ({ push: routerPush, back: routerBack }),
}))

vi.mock('ant-design-vue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ant-design-vue')>()
  return {
    ...actual,
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  }
})

vi.mock('@/api/tools', () => ({
  getToolDetail: vi.fn(),
  updateTool: vi.fn(),
  createToolVersion: vi.fn(),
}))

vi.mock('@/stores', () => ({
  useToolsStore: () => ({
    categories: [],
    tags: [],
    fetchCategories: vi.fn().mockResolvedValue(undefined),
    fetchTags: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/composables/useToolCreateEditorState', () => ({
  useToolCreateEditorState: () => ({ snapshot: () => ({}) }),
}))

import { getToolDetail } from '@/api/tools'

const slotStub = {
  template: '<div><slot /><slot name="extra" /><slot name="action" /></div>',
}

const stubs = {
  SkeletonDetail: { template: '<div />' },
  ToolParameterSchemaEditor: { template: '<div />' },
  AForm: { template: '<form><slot /></form>' },
  AFormItem: slotStub,
  ARow: slotStub,
  ACol: slotStub,
  AInput: { template: '<input />' },
  AInputNumber: { template: '<input />' },
  ATextarea: { template: '<textarea />' },
  ASelect: slotStub,
  ASelectOption: slotStub,
  ASwitch: { template: '<span />' },
  ATag: slotStub,
  AAlert: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  ArrowLeftOutlined: { template: '<i />' },
  ArrowRightOutlined: { template: '<i />' },
  CheckOutlined: { template: '<i />' },
  InfoCircleOutlined: { template: '<i />' },
  ReadOutlined: { template: '<i />' },
  SaveOutlined: { template: '<i />' },
}

describe('模型编辑页状态区（U25）', () => {
  beforeEach(() => {
    vi.mocked(getToolDetail).mockReset()
    vi.mocked(getToolDetail).mockRejectedValue(new Error('not found'))
    routerPush.mockReset()
    routerBack.mockReset()
  })

  it('状态信息合入顶部标题区，不再保留独立的第三栏摘要', async () => {
    const wrapper = mount(Create, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    expect(wrapper.find('.model-editor__summary').exists()).toBe(false)
    const status = wrapper.find('.model-editor__topbar [data-testid="editor-status"]')
    expect(status.exists()).toBe(true)
    expect(status.text()).toContain('基本信息待完善')
    expect(status.text()).toContain('模型标识')
    expect(status.text()).toContain('契约')
    expect(status.text()).toContain('镜像')
  })

  it('五个步骤入口完整渲染，窄屏下可横向切换', async () => {
    const wrapper = mount(Create, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    expect(wrapper.findAll('.model-step')).toHaveLength(5)
    expect(wrapper.find('.model-editor__layout').exists()).toBe(true)
  })
})
