import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import i18n from '@/locales'
import { resetActiveProjectState } from '@/composables/useActiveProject'

const routerMock = vi.hoisted(() => ({
  route: null as null | {
    name: string
    path: string
    params: Record<string, unknown>
    query: Record<string, unknown>
  },
  pushed: [] as unknown[],
  replaced: [] as unknown[],
  push: async (_target: unknown) => {},
  replace: async (_target: unknown) => {}
}))

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const clean = (query: Record<string, unknown> | undefined) =>
    Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
  const applyTarget = (target: any) => {
    if (typeof target === 'string') return target
    const query = clean(target.query)
    if (target.path) {
      routerMock.route!.path = target.path
      routerMock.route!.query = query
    } else if (target.query) {
      routerMock.route!.query = query
    }
    return target
  }
  const route = reactive({
    name: 'DesignPipeline',
    path: '/design',
    params: {},
    query: {} as Record<string, unknown>
  })
  routerMock.route = route
  routerMock.push = async (target: unknown) => {
    routerMock.pushed.push(target)
    applyTarget(target)
  }
  routerMock.replace = async (target: unknown) => {
    routerMock.replaced.push(target)
    applyTarget(target)
  }
  return {
    useRoute: () => route,
    useRouter: () => ({ push: routerMock.push, replace: routerMock.replace })
  }
})

vi.mock('@/api/projects', () => ({ listProjects: vi.fn() }))
vi.mock('@/api/decisions', () => ({ getProjectStage: vi.fn() }))

const guidedState = vi.hoisted(() => ({ mounts: 0 }))

vi.mock('@/views/workflow/GuidedWorkflow.vue', () => ({
  default: {
    name: 'GuidedWorkflow',
    props: ['projectId', 'initialStep'],
    setup() {
      guidedState.mounts += 1
      return { instance: guidedState.mounts }
    },
    template:
      '<div data-testid="guided-stub" :data-instance="instance" :data-project-id="projectId" :data-initial-step="String(initialStep)" />'
  }
}))

import { listProjects } from '@/api/projects'
import { getProjectStage } from '@/api/decisions'
import Pipeline from './Pipeline.vue'

const stubs = {
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  ASelect: {
    props: ['value', 'options', 'loading', 'placeholder'],
    emits: ['change'],
    template:
      '<select @change="$emit(\'change\', $event.target.value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>'
  },
  AButton: {
    inheritAttrs: false,
    props: ['disabled'],
    emits: ['click'],
    template:
      '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  ASpace: { template: '<div><slot /></div>' },
  ASpin: { template: '<div><slot /></div>' },
  AEmpty: { props: ['description'], template: '<div>{{ description }}<slot /></div>' },
  AAlert: { props: ['message'], template: '<div role="alert">{{ message }}<slot /></div>' }
}

const projects = [
  { id: 'p1', name: '甲项目' },
  { id: 'p2', name: '乙项目' }
]

function stagePayload(structureCount: number) {
  return {
    data: {
      currentStage: 'S1',
      stageName: '靶点确立',
      reachedStages: ['S0', 'S1'],
      nextStage: 'S2',
      counters: {
        targets: 1,
        structures: structureCount,
        selected_pockets: 0,
        candidates: 0,
        submitted_tasks: 0,
        finished_tasks: 0,
        decisions: 0
      },
      gaps: [
        { code: 'NO_STRUCTURE', message: 'x', action: '预测结构', link: '/projects/p1/targets' }
      ]
    }
  }
}

function mockStage(structureCount = 0) {
  vi.mocked(listProjects).mockResolvedValue({ data: { items: projects } } as never)
  vi.mocked(getProjectStage).mockResolvedValue(stagePayload(structureCount) as never)
}

const mountedWrappers: Array<ReturnType<typeof mount>> = []

function renderPipeline() {
  const wrapper = mount(Pipeline, { global: { plugins: [i18n], stubs } })
  mountedWrappers.push(wrapper)
  return wrapper
}

function setRouteQuery(query: Record<string, unknown>) {
  routerMock.route!.query = query
}

function shortcutHrefs(wrapper: ReturnType<typeof renderPipeline>): string[] {
  return wrapper
    .findAll('[data-testid^="design-shortcut-"]')
    .map(link => link.attributes('href') ?? '')
}

function stageUseButton(wrapper: ReturnType<typeof renderPipeline>, key: string) {
  const button = wrapper
    .findAll('button')
    .find(item => item.attributes('data-testid') === `design-stage-use-${key}`)
  return button!
}

describe('Pipeline', () => {
  afterEach(() => {
    mountedWrappers.splice(0).forEach(wrapper => wrapper.unmount())
  })

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    resetActiveProjectState()
    guidedState.mounts = 0
    routerMock.pushed = []
    routerMock.replaced = []
    routerMock.route!.path = '/design'
    routerMock.route!.query = { project_id: 'p1' }
    mockStage()
  })

  it('renders five stage cards', async () => {
    const w = renderPipeline()
    await flushPromises()
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)
  })

  it('renders the project switcher and continue button in the header actions slot', async () => {
    const w = renderPipeline()
    await flushPromises()
    expect(w.find('[data-testid="design-pipeline-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-continue"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-advanced"]').exists()).toBe(true)
  })

  it('auto-opens the guided flow at step 1 when focus=pocket is present', async () => {
    setRouteQuery({ project_id: 'p1', focus: 'pocket' })
    const w = renderPipeline()
    await flushPromises()
    const guided = w.find('[data-testid="design-pipeline-guided"]')
    expect(guided.exists()).toBe(true)
    expect(w.find('[data-testid="guided-stub"]').attributes('data-initial-step')).toBe('1')
  })

  it('guides the user when there are no projects', async () => {
    setRouteQuery({})
    vi.mocked(listProjects).mockResolvedValue({ data: { items: [] } } as never)
    const w = renderPipeline()
    await flushPromises()
    expect(w.text()).toContain('返回工作台')
  })

  it('U40 非引导模式不提示补齐前序步骤，七个入口都带当前项目编号', async () => {
    const w = renderPipeline()
    await flushPromises()

    expect(w.find('[data-testid="design-pipeline-next"]').exists()).toBe(false)
    expect(w.find('[data-testid="design-guide-badge"]').exists()).toBe(false)
    expect(w.find('.stage-badge').exists()).toBe(false)
    expect(stageUseButton(w, 'structure').text()).toBe('使用此工具')
    expect(w.find('[data-testid="design-pipeline-direct-hint"]').text()).toContain('无需按顺序')

    const hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) {
      expect(href).toContain('project_id=p1')
    }
    expect(w.find('[data-testid="design-pipeline-structure-prepare"]').attributes('href')).toBe(
      '/projects/p1/targets?prepare=1'
    )
    // 工作流画布入口（高级）始终可打开。
    const advanced = w.find('[data-testid="design-pipeline-advanced"]')
    await advanced.trigger('click')
    expect(routerMock.pushed).toContain('/projects/p1/workflow')
  })

  it('U27 阶段卡标出可继续步骤与已有记录，且不要求按顺序进入', async () => {
    mockStage(2)
    const w = renderPipeline()
    await flushPromises()

    expect(w.find('[data-testid="design-stage-records-structure"]').text()).toContain('已有记录')
    expect(w.find('[data-testid="design-stage-records-structure"]').text()).toContain('2')
    expect(w.find('[data-testid="design-stage-records-pocket"]').text()).toContain('暂无记录')
    expect(w.find('[data-testid="design-stage-missing-count"]').exists()).toBe(false)
    expect(w.find('[data-testid="design-stage-scope-evaluation"]').text()).toContain('虚拟筛选')
    expect(w.find('[data-testid="design-stage-scope-validation"]').text()).toContain('分子动力学')
    expect(w.find('[data-testid="design-stage-records-evaluation"]').text()).toContain('已提交任务')
    expect(w.find('[data-testid="design-stage-records-validation"]').text()).toContain('已完成任务')
    expect(w.find('[data-testid="design-stage-continue-pocket"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-continue-hint"]').text()).toContain('口袋预测')
    for (const key of ['structure', 'pocket', 'molecule', 'evaluation', 'validation']) {
      expect(stageUseButton(w, key).attributes('disabled')).toBeUndefined()
      expect(w.find(`[data-testid="design-stage-records-${key}"]`).exists()).toBe(true)
    }
    expect(w.find('[data-testid="design-pipeline-direct-hint"]').text()).toContain('无需按顺序')
  })

  it('U40 引导可从中间步骤开始并退出，引导模式才展示下一步提示', async () => {
    const w = renderPipeline()
    await flushPromises()

    await w.find('[data-testid="design-stage-guide-molecule"]').trigger('click')
    await flushPromises()

    expect(w.find('[data-testid="design-pipeline-guided"]').exists()).toBe(true)
    expect(w.find('[data-testid="guided-stub"]').attributes('data-initial-step')).toBe('2')
    expect(routerMock.replaced[routerMock.replaced.length - 1]).toMatchObject({
      path: '/design',
      query: expect.objectContaining({ project_id: 'p1', focus: 'molecule' })
    })
    expect(w.find('[data-testid="design-pipeline-next"]').exists()).toBe(true)

    await w.find('[data-testid="design-pipeline-exit-guided"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="design-pipeline-guided"]').exists()).toBe(false)
    expect(routerMock.route!.query.project_id).toBe('p1')
    expect(routerMock.route!.query.focus).toBeUndefined()

    // #719 STEP 05「计算验证」→「从这一步引导」直接落到第 8 步分子动力学（step 7），而非虚拟筛选（step 6）。
    await w.find('[data-testid="design-stage-guide-validation"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="guided-stub"]').attributes('data-initial-step')).toBe('7')
  })

  it('U41 页内选择器切换项目后同步网址、快捷入口和侧栏共享项目，刷新仍为乙', async () => {
    const w = renderPipeline()
    await flushPromises()

    await w.find('[data-testid="design-pipeline-project"]').setValue('p2')
    await flushPromises()

    expect(routerMock.route!.query.project_id).toBe('p2')
    expect(routerMock.route!.query.focus).toBeUndefined()
    expect(getProjectStage).toHaveBeenLastCalledWith('p2')
    const hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) {
      expect(href).toContain('project_id=p2')
      expect(href).not.toContain('project_id=p1')
    }

    // 刷新：重新挂载时按网址里的 project_id=p2 恢复选择与数据加载。
    vi.mocked(getProjectStage).mockClear()
    const refreshed = renderPipeline()
    await flushPromises()
    expect(getProjectStage).toHaveBeenCalledWith('p2')
    for (const href of shortcutHrefs(refreshed)) {
      expect(href).toContain('project_id=p2')
    }
  })

  it('U41 浏览器后退改网址时页内选择与快捷链接跟随，并丢弃迟到的旧响应', async () => {
    let resolveP1!: (value: unknown) => void
    let resolveP2!: (value: unknown) => void
    vi.mocked(getProjectStage).mockImplementation((id: string) => {
      if (id === 'p1') {
        return new Promise(resolve => {
          resolveP1 = resolve
        }) as never
      }
      return new Promise(resolve => {
        resolveP2 = resolve
      }) as never
    })

    const w = renderPipeline()
    await flushPromises()
    // 甲项目请求尚未返回时切到乙项目。
    await w.find('[data-testid="design-pipeline-project"]').setValue('p2')
    await flushPromises()
    resolveP2(stagePayload(9))
    await flushPromises()
    expect(w.find('[data-testid="design-stage-records-structure"]').text()).toContain('已有记录 9 项')

    // 甲项目的迟到响应不能覆盖乙项目。
    resolveP1(stagePayload(0))
    await flushPromises()
    expect(w.find('[data-testid="design-stage-records-structure"]').text()).toContain('已有记录 9 项')

    // 模拟浏览器后退回到甲项目：网址与页内选择、快捷链接同步回甲。
    setRouteQuery({ project_id: 'p1' })
    await flushPromises()
    expect(getProjectStage).toHaveBeenLastCalledWith('p1')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p1')
    }
    expect(routerMock.route!.query.project_id).toBe('p1')
  })

  it('U41 切换项目时重挂流程引导，旧项目的输入状态不会带入新项目', async () => {
    const w = renderPipeline()
    await flushPromises()
    await w.find('[data-testid="design-pipeline-continue"]').trigger('click')
    await flushPromises()
    const before = w.find('[data-testid="guided-stub"]')
    expect(before.attributes('data-project-id')).toBe('p1')
    const beforeInstance = before.attributes('data-instance')

    await w.find('[data-testid="design-pipeline-project"]').setValue('p2')
    await flushPromises()
    const after = w.find('[data-testid="guided-stub"]')
    expect(after.attributes('data-project-id')).toBe('p2')
    expect(after.attributes('data-instance')).not.toBe(beforeInstance)
  })

  it('U41 不带 project_id 进入 /design 时把默认项目写回网址', async () => {
    setRouteQuery({})
    const w = renderPipeline()
    await flushPromises()
    const target = routerMock.replaced[routerMock.replaced.length - 1] as { path: string; query: Record<string, unknown> }
    expect(target.path).toBe('/design')
    expect(target.query.project_id).toBe('p1')
    expect(getProjectStage).toHaveBeenCalledWith('p1')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p1')
    }
  })

  it('U42 阶段接口 503 时错误只影响摘要区，七个入口仍可见，重试保留当前项目', async () => {
    const w = renderPipeline()
    await flushPromises()
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)

    vi.mocked(getProjectStage).mockRejectedValueOnce({ response: { status: 503 } })
    await w.find('[data-testid="design-pipeline-project"]').setValue('p2')
    await flushPromises()

    const error = w.find('[data-testid="design-stage-summary"] [data-testid="design-pipeline-error"]')
    expect(error.exists()).toBe(true)
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(0)
    const hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) {
      expect(href).toContain('project_id=p2')
    }
    expect(routerMock.route!.query.project_id).toBe('p2')

    // 重试保留当前项目：仍请求乙项目，而不是跳回甲项目。
    vi.mocked(getProjectStage).mockClear()
    vi.mocked(getProjectStage).mockResolvedValue(stagePayload(3) as never)
    await w.find('[data-testid="design-pipeline-retry"]').trigger('click')
    await flushPromises()
    expect(getProjectStage).toHaveBeenCalledWith('p2')
    expect(routerMock.route!.query.project_id).toBe('p2')
    expect(w.find('[data-testid="design-pipeline-error"]').exists()).toBe(false)
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)
  })
})
