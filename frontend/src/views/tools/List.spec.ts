import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ToolsList from './List.vue'
import { getCategories, getTags, getToolList } from '@/api/tools'
import { EMPTY_DISPLAY } from '@/domain/common/format'
import i18n from '@/locales'
import type { Tool } from '@/types/models'

const routerPush = vi.fn()
const routerReplace = vi.fn()
const routeState = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
}))

vi.mock('@/api/tools', () => ({
  getToolList: vi.fn(),
  getToolDetail: vi.fn(),
  getCategories: vi.fn(),
  getTags: vi.fn(),
  getWorkbenchGroups: vi.fn(),
  getWorkflowToolOptions: vi.fn(),
  favoriteTool: vi.fn(),
  unfavoriteTool: vi.fn(),
}))

const stubs = {
  AppPageHeader: { template: '<header><slot name="actions" /><slot /></header>' },
  AppFilterBar: { template: '<div><slot /></div>' },
  AppEmptyState: { template: '<div><slot /></div>' },
  SkeletonList: { template: '<div />' },
  LoadingBar: { template: '<div />' },
  ARadioGroup: { template: '<div><slot /></div>' },
  ARadioButton: { template: '<label><slot /></label>' },
  AInputSearch: { template: '<input />' },
  ASelect: { template: '<select><slot /></select>' },
  ASelectOption: { template: '<option><slot /></option>' },
  ADropdown: { template: '<div><slot /><slot name="overlay" /></div>' },
  AButton: { template: '<button><slot /></button>' },
  ACollapse: { template: '<div><slot /></div>' },
  ACollapsePanel: { template: '<div><slot /></div>' },
  AMenu: { template: '<div><slot /></div>' },
  AMenuItem: { template: '<div><slot /></div>' },
  ATag: { template: '<span><slot /></span>' },
  APagination: { template: '<div />' },
  AppstoreOutlined: { template: '<i />' },
  ToolOutlined: { template: '<i />' },
  PlayCircleOutlined: { template: '<i />' },
  HeartOutlined: { template: '<i />' },
  HeartFilled: { template: '<i />' },
  EyeOutlined: { template: '<i />' },
  SortAscendingOutlined: { template: '<i />' },
  DownOutlined: { template: '<i />' },
}

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    id: 'tool-1',
    slug: 'tool-1',
    name: 'Tool One',
    description: 'A tool for testing',
    tags: [],
    status: 'published',
    is_public: true,
    gpu_required: false,
    created_at: '2026-08-20T00:00:00Z',
    ...overrides,
  }
}

function mockToolList(items: Tool[]) {
  vi.mocked(getToolList).mockResolvedValue({
    code: 200,
    message: 'ok',
    data: { items, total: items.length },
  } as never)
}

async function mountList() {
  const wrapper = mount(ToolsList, {
    global: { plugins: [i18n], stubs },
  })
  await flushPromises()
  return wrapper
}

describe('tools List statistics', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    routeState.query = {}
    routerPush.mockReset()
    routerReplace.mockReset()
    vi.mocked(getToolList).mockReset()
    vi.mocked(getCategories).mockResolvedValue({ code: 200, message: 'ok', data: [] } as never)
    vi.mocked(getTags).mockResolvedValue({ code: 200, message: 'ok', data: [] } as never)
  })

  it('renders the real statistics counts returned by the backend', async () => {
    mockToolList([
      makeTool({
        statistics: { usage_count: 1234, view_count: 56, favorite_count: 7 },
      }),
    ])

    const wrapper = await mountList()
    const stats = wrapper.findAll('.tool-stat')

    expect(stats).toHaveLength(3)
    expect(stats[0]!.text()).toContain('1.2k')
    expect(stats[1]!.text()).toContain('56')
    expect(stats[2]!.text()).toContain('7')
  })

  it('renders "-" instead of a fake 0 when the backend omits statistics', async () => {
    mockToolList([makeTool()])

    const wrapper = await mountList()
    const stats = wrapper.findAll('.tool-stat')

    expect(stats).toHaveLength(3)
    stats.forEach((stat) => expect(stat.text()).toContain(EMPTY_DISPLAY))
  })

  it('keeps a real 0 as "0" when statistics exist but the count is zero', async () => {
    mockToolList([
      makeTool({
        statistics: { usage_count: 0, view_count: 0, favorite_count: 0 },
      }),
    ])

    const wrapper = await mountList()
    const stats = wrapper.findAll('.tool-stat')

    expect(stats).toHaveLength(3)
    stats.forEach((stat) => expect(stat.text()).toContain('0'))
    stats.forEach((stat) => expect(stat.text()).not.toContain(EMPTY_DISPLAY))
  })

  it('从路由恢复搜索与分类筛选条件，并保留项目上下文', async () => {
    routeState.query = {
      q: 'dock',
      category: 'molecular-docking',
      sort: 'name',
      project_id: 'project-1',
    }
    mockToolList([makeTool({ id: 'tool-1' })])

    const wrapper = await mountList()
    expect(getToolList).toHaveBeenCalledWith(
      expect.objectContaining({
        view: 'public',
        search: 'dock',
        category: 'molecular-docking',
        sort_by: 'name',
        page: 1,
      })
    )

    await wrapper.find('.tool-card').trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      path: '/tools/tool-1',
      query: { project_id: 'project-1' },
    })
  })

  it('从收藏夹进入时展示返回收藏夹入口，并带回当前筛选条件', async () => {
    routeState.query = { from: 'favorites', q: 'dock', category: 'molecular-docking' }
    mockToolList([makeTool()])

    const wrapper = await mountList()
    const back = wrapper.find('[data-testid="tools-back-to-favorites"]')
    expect(back.exists()).toBe(true)
    await back.trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      path: '/user/favorites',
      query: { q: 'dock', category: 'molecular-docking' },
    })
  })

  it('同步筛选条件到 URL 时保留无关查询参数', async () => {
    routeState.query = { from: 'favorites', ref_tab: 'recent', q: 'dock' }
    mockToolList([makeTool()])

    const wrapper = await mountList()
    const vm = wrapper.vm as unknown as { handleSearch: () => void }
    vm.handleSearch()
    await flushPromises()

    expect(routerReplace).toHaveBeenCalledWith({
      query: expect.objectContaining({
        from: 'favorites',
        ref_tab: 'recent',
        q: 'dock',
      }),
    })
  })
})
