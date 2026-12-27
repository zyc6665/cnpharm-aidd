import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import i18n from '@/locales'
import { resetActiveProjectState, rememberActiveProject } from '@/composables/useActiveProject'

const routerMock = vi.hoisted(() => ({
  route: null as null | {
    name: string
    path: string
    params: Record<string, unknown>
    query: Record<string, unknown>
  },
  pushed: [] as unknown[],
  cancelNext: false,
  push: async (_target: unknown): Promise<unknown> => undefined
}))

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const route = reactive({
    name: 'ProjectTargets',
    path: '/projects/p1/targets',
    params: { projectId: 'p1' } as Record<string, unknown>,
    query: {} as Record<string, unknown>
  })
  routerMock.route = route
  routerMock.push = async (target: any): Promise<unknown> => {
    if (routerMock.cancelNext) {
      routerMock.cancelNext = false
      return { type: 4 }
    }
    routerMock.pushed.push(target)
    if (target && typeof target === 'object') {
      if (target.path) route.path = target.path
      if (target.name) route.name = target.name
      if (target.params) route.params = { ...target.params }
      if (target.query) route.query = { ...target.query }
    }
    return undefined
  }
  return {
    useRoute: () => route,
    useRouter: () => ({ push: routerMock.push })
  }
})

vi.mock('@/api/projects', () => ({ listProjects: vi.fn() }))
vi.mock('@/stores/user', () => ({
  useUserStore: () => ({ isLoggedIn: true })
}))

import { listProjects } from '@/api/projects'
import SidebarProjectContext from './SidebarProjectContext.vue'
import type { ResearchProject } from '@/types/projects'

const baseProject: ResearchProject = {
  id: 'p1',
  organization_id: 'o1',
  created_by: 'u1',
  name: '甲项目',
  goal: '',
  status: 'active',
  model_policy: {},
  data_policy: {},
  role: 'owner',
  membership: { id: 'm1', role: 'owner' },
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z'
}

const stubs = {
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  ASelect: {
    props: ['value', 'options', 'loading', 'placeholder'],
    emits: ['change'],
    template:
      '<select :data-value="value" @change="$emit(\'change\', $event.target.value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>'
  },
  AButton: { template: '<button><slot /></button>' },
  ArrowRightOutlined: true,
  FolderOpenOutlined: true
}

function renderSidebar() {
  return mount(SidebarProjectContext, { global: { plugins: [i18n], stubs } })
}

function optionTexts(wrapper: ReturnType<typeof renderSidebar>): string[] {
  return wrapper.findAll('option').map(option => option.text())
}

describe('SidebarProjectContext', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetActiveProjectState()
    routerMock.pushed = []
    routerMock.cancelNext = false
    routerMock.route!.name = 'ProjectTargets'
    routerMock.route!.path = '/projects/p1/targets'
    routerMock.route!.params = { projectId: 'p1' }
    routerMock.route!.query = {}
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [baseProject, { ...baseProject, id: 'p2', name: '乙项目' }] }
    } as never)
  })

  it('U41 侧栏切换项目留在同一页面并更新网址，选择值跟随路由', async () => {
    const w = renderSidebar()
    await flushPromises()
    expect(optionTexts(w)).toEqual(['甲项目', '乙项目'])
    expect(w.find('select').attributes('data-value')).toBe('p1')

    await w.find('select').setValue('p2')
    await flushPromises()
    expect(routerMock.pushed[routerMock.pushed.length - 1]).toMatchObject({
      name: 'ProjectTargets',
      params: { projectId: 'p2' }
    })
    expect(routerMock.route!.params.projectId).toBe('p2')
    expect(w.find('select').attributes('data-value')).toBe('p2')

    // 浏览器后退改回甲项目：选择值跟随网址，而不是停留在乙。
    routerMock.route!.params = { projectId: 'p1' }
    await flushPromises()
    expect(w.find('select').attributes('data-value')).toBe('p1')
  })

  it('U41 单步工具页切换项目时写回 project_id 查询参数并清理旧项目资源参数', async () => {
    routerMock.route!.name = 'DesignPipeline'
    routerMock.route!.path = '/design'
    routerMock.route!.params = {}
    routerMock.route!.query = {
      project_id: 'p1',
      view: 'running',
      file_id: 'file-old',
      structure_id: 'structure-old',
      from: 'result'
    }
    const w = renderSidebar()
    await flushPromises()

    await w.find('select').setValue('p2')
    await flushPromises()
    expect(routerMock.pushed[routerMock.pushed.length - 1]).toEqual({
      path: '/design',
      query: { view: 'running', project_id: 'p2' }
    })
    expect(routerMock.route!.query).toEqual({ view: 'running', project_id: 'p2' })
  })

  it('U41 侧栏导航被取消时不提前停在乙，保持原项目与网址一致', async () => {
    const w = renderSidebar()
    await flushPromises()
    routerMock.cancelNext = true

    await w.find('select').setValue('p2')
    await flushPromises()

    expect(routerMock.pushed).toEqual([])
    expect(routerMock.route!.params.projectId).toBe('p1')
    expect(w.find('select').attributes('data-value')).toBe('p1')
  })

  it('standards#6 项目列表加载失败时显示后端业务原因，不透出网络库技术文案', async () => {
    vi.mocked(listProjects).mockRejectedValueOnce({
      message: 'Request failed with status code 503',
      response: { data: { message: '项目服务暂时不可用，请稍后重试' } }
    })
    const w = renderSidebar()
    await flushPromises()

    expect(w.text()).toContain('项目服务暂时不可用，请稍后重试')
    expect(w.text()).not.toContain('Request failed with status code')
  })

  it('U09 新建项目写回共享列表后，侧栏立刻显示项目名而不是项目编号', async () => {
    const created = { ...baseProject, id: 'project-new', name: '新建抗肿瘤项目' }
    rememberActiveProject(created)
    routerMock.route!.params = { projectId: 'project-new' }
    routerMock.route!.path = '/projects/project-new'
    vi.mocked(listProjects).mockResolvedValue({ data: { items: [baseProject] } } as never)

    const w = renderSidebar()
    await flushPromises()

    expect(optionTexts(w)).toContain('新建抗肿瘤项目')
    expect(w.find('select').attributes('data-value')).toBe('project-new')
    // 在途列表响应不能把刚创建的项目冲掉。
    expect(optionTexts(w)).toEqual(['新建抗肿瘤项目', '甲项目'])
  })
})
