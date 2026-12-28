import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ToolPackages from './ToolPackages.vue'
import { listToolPackages } from '@/api/tool-packages'
import i18n from '@/locales'

const routerPush = vi.fn()
const userState = { isAdmin: true }

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
}))

vi.mock('@/stores', () => ({
  useUserStore: () => userState,
}))

vi.mock('@/api/tool-packages', () => ({
  createToolPackage: vi.fn(),
  getKubernetesRegistrationOptions: vi.fn(),
  getToolPackage: vi.fn(),
  listToolPackages: vi.fn(),
  publishToolPackage: vi.fn(),
  registerKubernetesToolVersion: vi.fn(),
}))

vi.mock('@/api/tools', () => ({
  adminGetToolCategories: vi.fn(),
  promoteToolVersion: vi.fn(),
  smokeToolVersion: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'scroll', 'loading', 'pagination', 'rowKey'],
  template: '<div class="stub-table" />',
}

const slotStub = { template: '<div><slot /><slot name="actions" /><slot name="overlay" /><slot name="footer" /></div>' }

const stubs = {
  AppPageHeader: {
    template: '<header class="stub-page-header"><div class="stub-page-actions"><slot name="actions" /></div><slot /></header>',
  },
  SkeletonList: { template: '<div class="stub-skeleton" />' },
  ToolExampleManager: { template: '<div />' },
  ToolParameterSchemaEditor: { template: '<div />' },
  ATable,
  AAlert: slotStub,
  ACard: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  ATag: slotStub,
  AModal: slotStub,
  AForm: slotStub,
  AFormItem: slotStub,
  ARadioGroup: slotStub,
  ARadioButton: slotStub,
  ASteps: { template: '<div />' },
  AInput: { template: '<input />' },
  ASelect: slotStub,
  ASelectOption: slotStub,
  ATextarea: { template: '<textarea />' },
  ACheckbox: slotStub,
  AInputNumber: { template: '<input />' },
  ACollapse: slotStub,
  ACollapsePanel: slotStub,
  ADrawer: slotStub,
  ASkeleton: { template: '<div />' },
  ADescriptions: slotStub,
  ADescriptionsItem: slotStub,
  APopconfirm: slotStub,
  ATypographyText: slotStub,
  PlusOutlined: { template: '<i />' },
}

async function mountPackages() {
  const wrapper = mount(ToolPackages, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台模型交付包页（U35）', () => {
  beforeEach(() => {
    userState.isAdmin = true
    routerPush.mockReset()
    vi.mocked(listToolPackages).mockReset()
  })

  it('接口失败时展示错误态并可重试，不落成空数据态', async () => {
    vi.mocked(listToolPackages).mockRejectedValueOnce(new Error('network down'))
    const wrapper = await mountPackages()

    const error = wrapper.find('[data-testid="packages-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('交付包列表加载失败')
    expect(error.text()).toContain('network down')
    expect(wrapper.find('[data-testid="packages-empty"]').exists()).toBe(false)

    vi.mocked(listToolPackages).mockResolvedValueOnce({
      code: 200,
      message: 'ok',
      data: { items: [], total: 0 },
    } as never)
    await error.find('button').trigger('click')
    await flushPromises()

    expect(listToolPackages).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="packages-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="packages-empty"]').exists()).toBe(true)
  })

  it('空数据态按权限展示接入指南与导入交付包入口', async () => {
    vi.mocked(listToolPackages).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [], total: 0 },
    } as never)
    const wrapper = await mountPackages()

    const empty = wrapper.find('[data-testid="packages-empty"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('暂无交付包')
    const headerButtons = wrapper.findAll('.stub-page-actions button')
    expect(headerButtons.map(button => button.text())).toEqual(['登记模型交付包'])
    const buttons = empty.findAll('button')
    expect(buttons.map(button => button.text())).toEqual(['前往模型接入指南', '导入交付包'])

    await buttons[0]!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/admin/model-guide')
  })

  it('非管理员在顶部与空态均不渲染登记/导入按钮', async () => {
    userState.isAdmin = false
    vi.mocked(listToolPackages).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [], total: 0 },
    } as never)
    const wrapper = await mountPackages()

    expect(wrapper.findAll('.stub-page-actions button')).toHaveLength(0)
    expect(wrapper.find('.stub-page-actions').text()).not.toContain('登记模型交付包')

    const empty = wrapper.find('[data-testid="packages-empty"]')
    expect(empty.exists()).toBe(true)
    expect(empty.findAll('button')).toHaveLength(0)
    expect(empty.text()).not.toContain('导入交付包')
    expect(empty.text()).not.toContain('前往模型接入指南')
  })

  it('交付包宽表内部滚动并固定右侧操作列', async () => {
    vi.mocked(listToolPackages).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { items: [{ id: 'pkg-1' }], total: 1 },
    } as never)
    const wrapper = await mountPackages()

    const table = wrapper.findComponent(ATable)
    expect(table.props('scroll')).toEqual({ x: 1050 })
    const columns = table.props('columns') as Array<{ key: string; fixed?: string }>
    expect(columns.find(column => column.key === 'actions')?.fixed).toBe('right')
  })
})
