import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import i18n from '@/locales'
import {
  LAST_PROJECT_STORAGE_KEY,
  ensureProjects,
  refresh as refreshActiveProjects,
  resetActiveProjectState
} from '@/composables/useActiveProject'
import { clearAuthStorage } from '@/utils/auth-storage'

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

const EmptyView = { template: '<div />' }

function createTestRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/design', name: 'DesignPipeline', component: EmptyView },
      { path: '/tasks', name: 'Tasks', component: EmptyView },
      { path: '/workspace', name: 'Workspace', component: EmptyView },
      { path: '/projects/:projectId', name: 'ProjectOverview', component: EmptyView },
      { path: '/projects/:projectId/targets', name: 'ProjectTargets', component: EmptyView },
      { path: '/projects/:projectId/workflow', name: 'ProjectWorkflow', component: EmptyView }
    ]
  })
}

const stubs = {
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  ASelect: {
    props: ['value', 'options', 'loading', 'placeholder'],
    emits: ['change'],
    template:
      '<select :data-value="value" @change="$emit(\'change\', $event.target.value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>'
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
  { id: 'p2', name: '乙项目' },
  { id: 'p3', name: '丙项目' }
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

const mountedWrappers: Array<ReturnType<typeof mount>> = []

async function settle() {
  await flushPromises()
  await flushPromises()
}

function mountPipeline(router: Router) {
  const wrapper = mount(Pipeline, {
    global: { plugins: [router, i18n], stubs }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function shortcutHrefs(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper
    .findAll('[data-testid^="design-shortcut-"]')
    .map(link => link.attributes('href') ?? '')
}

describe('Pipeline 真实路由行为', () => {
  afterEach(() => {
    mountedWrappers.splice(0).forEach(wrapper => wrapper.unmount())
  })

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    resetActiveProjectState()
    guidedState.mounts = 0
    vi.mocked(listProjects).mockResolvedValue({ data: { items: projects } } as never)
    vi.mocked(getProjectStage).mockImplementation(
      (id: string) => Promise.resolve(stagePayload(id === 'p2' ? 2 : 1)) as never
    )
  })

  it('U41 真实路由切项目：清理旧项目参数、保留安全筛选并同步页内与快捷链接', async () => {
    const router = createTestRouter()
    await router.push({
      path: '/design',
      query: {
        project_id: 'p1',
        focus: 'pocket',
        tool: 'autov',
        view: 'running',
        file_id: 'file-a',
        candidate_set_id: 'set-a',
        target_id: 't-a',
        protein_id: 'pr-a',
        structure_id: 's-a',
        pocket_id: 'po-a',
        ligand_file_id: 'l-a',
        receptor_file_id: 'r-a',
        center_x: '1.2',
        from: 'home',
        return_to: '/projects/p1'
      }
    })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    expect(getProjectStage).toHaveBeenCalledWith('p1')
    expect(w.find('[data-testid="guided-stub"]').attributes('data-project-id')).toBe('p1')
    const beforeInstance = w.find('[data-testid="guided-stub"]').attributes('data-instance')

    await w.find('select').setValue('p2')
    await settle()

    expect(router.currentRoute.value.path).toBe('/design')
    expect(router.currentRoute.value.query).toEqual({
      project_id: 'p2',
      focus: 'pocket',
      tool: 'autov',
      view: 'running'
    })
    expect(router.currentRoute.value.fullPath).not.toContain('file_id')
    expect(router.currentRoute.value.fullPath).not.toContain('candidate_set_id')
    expect(router.currentRoute.value.fullPath).not.toContain('target_id')
    expect(router.currentRoute.value.fullPath).not.toContain('from=')
    expect(getProjectStage).toHaveBeenLastCalledWith('p2')
    expect(w.find('select').attributes('data-value')).toBe('p2')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p2')
      expect(href).not.toContain('project_id=p1')
    }
    // 引导区随项目重挂，旧项目输入不残留。
    const after = w.find('[data-testid="guided-stub"]')
    expect(after.attributes('data-project-id')).toBe('p2')
    expect(after.attributes('data-instance')).not.toBe(beforeInstance)
  })

  it('U41 导航被守卫取消或抛错时不能提前停在乙而网址仍是甲', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()
    vi.mocked(getProjectStage).mockClear()

    const removeCancelGuard = router.beforeEach(to =>
      to.query.project_id === 'p2' ? false : true
    )
    await w.find('select').setValue('p2')
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(getProjectStage).not.toHaveBeenCalledWith('p2')
    expect(w.find('select').attributes('data-value')).toBe('p1')
    expect(w.find('[data-testid="design-stage-records-structure"]').text()).toContain('已有记录 1 项')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p1')
    }
    removeCancelGuard()

    const removeThrowGuard = router.beforeEach(to => {
      if (to.query.project_id === 'p2') throw new Error('navigation failed')
      return true
    })
    await w.find('select').setValue('p2')
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(getProjectStage).not.toHaveBeenCalledWith('p2')
    expect(w.find('select').attributes('data-value')).toBe('p1')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p1')
    }
    removeThrowGuard()
  })

  it('U41 离开 design 后 watcher 不得把页面带回或改写目标页网址', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    mountPipeline(router)
    await settle()

    await router.push('/tasks')
    await settle()

    expect(router.currentRoute.value.path).toBe('/tasks')
    expect(router.currentRoute.value.query).toEqual({})
    expect(router.currentRoute.value.fullPath).toBe('/tasks')
  })

  it('U41 列表仍在加载时离开 design，迟到列表响应不得把页面拉回 design', async () => {
    let resolveList!: (value: unknown) => void
    vi.mocked(listProjects).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveList = resolve
        }) as never
    )
    const router = createTestRouter()
    await router.push('/design')
    await router.isReady()
    mountPipeline(router)
    await flushPromises()

    await router.push('/tasks')
    await settle()
    resolveList({ data: { items: projects } })
    await settle()

    expect(router.currentRoute.value.path).toBe('/tasks')
    expect(router.currentRoute.value.fullPath).toBe('/tasks')
    expect(getProjectStage).not.toHaveBeenCalled()
  })

  it('U42 无 project_id 首次项目列表失败后重试成功恢复默认选择并写回网址', async () => {
    vi.mocked(listProjects).mockRejectedValueOnce(new Error('network'))
    const router = createTestRouter()
    await router.push('/design')
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    expect(router.currentRoute.value.query.project_id).toBeUndefined()
    const errorBox = w.find('[data-testid="design-pipeline-projects-error"]')
    expect(errorBox.exists()).toBe(true)

    vi.mocked(listProjects).mockResolvedValue({ data: { items: projects } } as never)
    await errorBox.find('button').trigger('click')
    await settle()

    expect(router.currentRoute.value.path).toBe('/design')
    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(getProjectStage).toHaveBeenCalledWith('p1')
    expect(w.find('select').attributes('data-value')).toBe('p1')
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p1')
    }
  })

  it('退出后旧阶段迟到响应被丢弃；换用户后旧链接项目明确提示不可用，不静默改成其他项目', async () => {
    let resolveOldStage!: (value: unknown) => void
    vi.mocked(getProjectStage).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveOldStage = resolve
        }) as never
    )
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()
    expect(getProjectStage).toHaveBeenCalledWith('p1')
    localStorage.setItem(LAST_PROJECT_STORAGE_KEY, 'p1')

    // 退出：清空共享缓存、旧选择与页内项目，旧阶段请求作废。
    clearAuthStorage()
    expect(localStorage.getItem(LAST_PROJECT_STORAGE_KEY)).toBeNull()
    resolveOldStage(stagePayload(1))
    await settle()
    expect(localStorage.getItem(LAST_PROJECT_STORAGE_KEY)).toBeNull()
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(0)

    // 换用户重新登录后列表只有乙项目：保留旧网址并明确提示不可用，不加载甲也不自动改选乙。
    vi.mocked(getProjectStage).mockClear()
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [projects[1]] }
    } as never)
    vi.mocked(getProjectStage).mockResolvedValue(stagePayload(5) as never)
    await ensureProjects()
    await settle()

    expect(router.currentRoute.value.path).toBe('/design')
    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-shortcuts"]').exists()).toBe(false)
    expect(getProjectStage).not.toHaveBeenCalled()

    // 用户显式选择乙后才切换网址、加载阶段并生成乙的入口。
    await w.find('select').setValue('p2')
    await settle()
    expect(router.currentRoute.value.query.project_id).toBe('p2')
    expect(getProjectStage).toHaveBeenCalledWith('p2')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(false)
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p2')
    }
  })

  it('待确认项 直链项目不在当前列表时明确提示，不加载它也不改成另一项目，显式选择才切换', async () => {
    vi.mocked(listProjects).mockResolvedValue({ data: { items: [projects[1]] } } as never)
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(getProjectStage).not.toHaveBeenCalled()
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-shortcuts"]').exists()).toBe(false)
    expect(w.find('select').attributes('data-value')).toBeUndefined()

    await w.find('select').setValue('p2')
    await settle()
    expect(router.currentRoute.value.query.project_id).toBe('p2')
    expect(getProjectStage).toHaveBeenCalledWith('p2')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(false)
    for (const href of shortcutHrefs(w)) {
      expect(href).toContain('project_id=p2')
    }
  })

  it('待确认项 直链项目首次列表失败重试后仍不在列表时提示不可用，不自动切到其他项目', async () => {
    vi.mocked(listProjects).mockRejectedValueOnce(new Error('network'))
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    const unconfirmed = w.find('[data-testid="design-pipeline-projects-unconfirmed"]')
    expect(unconfirmed.exists()).toBe(true)
    expect(getProjectStage).not.toHaveBeenCalled()

    vi.mocked(listProjects).mockResolvedValue({ data: { items: [projects[1]] } } as never)
    await unconfirmed.find('button').trigger('click')
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-shortcuts"]').exists()).toBe(false)
    expect(getProjectStage).not.toHaveBeenCalled()
  })

  it('standards#6 阶段刷新失败显示安全业务提示且不影响七入口', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    vi.mocked(getProjectStage).mockRejectedValueOnce({
      message: 'Request failed with status code 503',
      response: { data: { message: '阶段统计服务暂时不可用，请稍后重试' } }
    })
    await w.find('select').setValue('p2')
    await settle()

    const error = w.find('[data-testid="design-pipeline-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('阶段统计服务暂时不可用，请稍后重试')
    expect(error.text()).not.toContain('Request failed with status code')
    const hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) expect(href).toContain('project_id=p2')
  })

  it('standards#6/#7 项目列表刷新失败显示业务提示但保留缓存项目、阶段与七入口', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)

    vi.mocked(listProjects).mockRejectedValueOnce({
      message: 'Request failed with status code 503',
      response: { data: { message: '项目列表暂时不可用，请稍后重试' } }
    })
    await refreshActiveProjects()
    await settle()

    const warning = w.find('[data-testid="design-pipeline-projects-warning"]')
    expect(warning.exists()).toBe(true)
    expect(warning.text()).toContain('项目列表暂时不可用，请稍后重试')
    expect(warning.text()).not.toContain('Request failed with status code')
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)
    const hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) expect(href).toContain('project_id=p1')
  })

  it('复审 项目列表刷新移除原有效项目后不再当有效，提示不可用并隐藏入口', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()
    expect(shortcutHrefs(w).length).toBe(7)

    vi.mocked(listProjects).mockResolvedValue({ data: { items: [projects[1]] } } as never)
    await refreshActiveProjects()
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-shortcuts"]').exists()).toBe(false)
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(0)
  })

  it('复审 项目列表同长度换项时也会重新校验，不能因提前 return 继续把旧项目当有效', async () => {
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [projects[0], projects[1]] }
    } as never)
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()
    expect(shortcutHrefs(w).length).toBe(7)

    // 同长度（2 项）但 p1 已被替换成 p3。
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [projects[1], projects[2]] }
    } as never)
    await refreshActiveProjects()
    await settle()

    expect(router.currentRoute.value.query.project_id).toBe('p1')
    expect(w.find('[data-testid="design-pipeline-invalid-project"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-shortcuts"]').exists()).toBe(false)
  })

  it('复审 项目列表失败与阶段失败分开：阶段 503 仍保留七入口，重试阶段不影响列表提示', async () => {
    const router = createTestRouter()
    await router.push({ path: '/design', query: { project_id: 'p1' } })
    await router.isReady()
    const w = mountPipeline(router)
    await settle()

    vi.mocked(listProjects).mockRejectedValueOnce({
      response: { data: { message: '项目列表暂时不可用' } }
    })
    await refreshActiveProjects()
    await settle()

    vi.mocked(getProjectStage).mockRejectedValueOnce({
      response: { data: { message: '阶段统计暂时不可用' } }
    })
    await w.find('select').setValue('p2')
    await settle()

    expect(w.find('[data-testid="design-pipeline-projects-warning"]').exists()).toBe(true)
    expect(w.find('[data-testid="design-pipeline-error"]').text()).toContain('阶段统计暂时不可用')
    let hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) expect(href).toContain('project_id=p2')

    vi.mocked(getProjectStage).mockResolvedValue(stagePayload(4) as never)
    await w.find('[data-testid="design-pipeline-retry"]').trigger('click')
    await settle()
    expect(w.findAll('[data-testid="design-stage-card"]').length).toBe(5)
    expect(w.find('[data-testid="design-pipeline-projects-warning"]').exists()).toBe(true)
    hrefs = shortcutHrefs(w)
    expect(hrefs.length).toBe(7)
    for (const href of hrefs) expect(href).toContain('project_id=p2')
  })
})
