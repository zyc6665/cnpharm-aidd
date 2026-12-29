import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import i18n from '@/locales'
import { resetActiveProjectState } from '@/composables/useActiveProject'
import Overview from './Overview.vue'
import { getProjectOverview } from '@/api/projects'
import { getProjectArtifacts } from '@/api/artifacts'

vi.mock('@/api/projects', () => ({
  getProjectOverview: vi.fn(),
  unarchiveProject: vi.fn()
}))
vi.mock('@/api/artifacts', () => ({
  buildArtifactVersionDownloadUrl: (artifactId: string, versionId: string) =>
    `/api/v1/artifacts/${artifactId}/versions/${versionId}/download`,
  getProjectArtifacts: vi.fn()
}))

const EmptyView = { template: '<div />' }

function createOverviewRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/projects/:projectId', name: 'ProjectOverview', component: Overview },
      { path: '/workspace', name: 'Workspace', component: EmptyView },
      { path: '/projects/:projectId/targets', name: 'ProjectTargets', component: EmptyView },
      { path: '/projects/:projectId/settings', name: 'ProjectSettings', component: EmptyView },
      { path: '/projects/:projectId/lineage', name: 'ProjectArtifactLineage', component: EmptyView },
      { path: '/projects/:projectId/tasks', name: 'ProjectTasks', component: EmptyView },
      { path: '/projects/:projectId/assets', name: 'ProjectAssets', component: EmptyView },
      { path: '/projects/:projectId/workflow', name: 'ProjectWorkflow', component: EmptyView },
      { path: '/projects/:projectId/tasks/:id', name: 'ProjectTaskDetail', component: EmptyView },
      { path: '/design', name: 'DesignPipeline', component: EmptyView },
      { path: '/design/:slug', name: 'DesignSubPage', component: EmptyView },
      { path: '/tools/:id', name: 'ToolDetail', component: EmptyView },
      { path: '/screen', name: 'ScreenConfig', component: EmptyView },
      { path: '/predict', name: 'PropertyPredict', component: EmptyView },
      { path: '/md', name: 'MdSubmit', component: EmptyView }
    ]
  })
}

const stubs = {
  ProjectWorkspaceNav: true,
  Achievements: true,
  AAlert: { props: ['message'], template: '<div role="alert">{{ message }}<slot /></div>' },
  ASkeleton: { template: '<div />' },
  AButton: {
    inheritAttrs: false,
    props: ['disabled'],
    emits: ['click'],
    template:
      '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  AEmpty: { props: ['description'], template: '<div>{{ description }}<slot /></div>' }
}

function artifact(id: string, name: string, standardType = 'protein_structure') {
  return {
    id,
    project_id: 'p1',
    artifact_type: standardType,
    semantic_type: standardType,
    standard_type: standardType,
    standard_version: 1,
    name,
    latest_version: {
      id: `${id}-v1`,
      version: 1,
      filename: `${id}.pdb`,
      content_type: 'chemical/x-pdb',
      size_bytes: 2048,
      sha256: 'a'.repeat(64),
      status: 'available',
      created_at: '2026-07-31T08:20:00Z'
    },
    created_at: '2026-07-31T08:20:00Z',
    updated_at: '2026-07-31T08:20:00Z'
  }
}

const recentArtifacts = [
  artifact('artifact-1', 'EGFR pocket'),
  artifact('artifact-2', 'EGFR structure B')
]
const proteinArtifact = artifact('artifact-protein', 'Protein only result')

const overviewData = {
  project: {
    id: 'p1',
    organization_id: 'organization-1',
    created_by: 'user-1',
    name: 'EGFR 口袋研究',
    goal: '寻找可成药结合口袋',
    status: 'active',
    model_policy: {},
    data_policy: {},
    role: 'owner',
    membership: { id: 'membership-1', role: 'owner' },
    created_at: '2026-07-30T00:00:00Z',
    updated_at: '2026-07-31T08:30:00Z'
  },
  counts: {
    artifacts: 2,
    tasks: 1,
    workflows: 0,
    targets: 1,
    structures: 0,
    pockets: 0,
    candidates: 0,
    candidate_sets: 0
  },
  artifacts: recentArtifacts,
  tasks: [
    {
      id: 'task-1',
      name: '项目口袋识别',
      status: 'running',
      progress: 35,
      tool_id: 'tool-1',
      tool_name: 'LVpocket',
      tool_slug: 'lvpocket',
      created_at: '2026-07-31T08:00:00Z',
      updated_at: '2026-07-31T08:10:00Z'
    }
  ],
  workflows: []
}

const originalScrollIntoView = Element.prototype.scrollIntoView
let scrolledIds: string[] = []
const mountedWrappers: Array<ReturnType<typeof mount>> = []

function renderOverview(router: Router) {
  const wrapper = mount(Overview, {
    attachTo: document.body,
    global: { plugins: [router, i18n], stubs }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

async function settle() {
  await flushPromises()
  await flushPromises()
}

function activePresetText(wrapper: ReturnType<typeof renderOverview>): string {
  return wrapper.find('[data-testid="artifact-filter-preset"].is-active').text()
}

describe('ProjectOverview 真实路由点击与筛选同步', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetActiveProjectState()
    localStorage.clear()
    scrolledIds = []
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolledIds.push(this.id)
    } as unknown as typeof Element.prototype.scrollIntoView
    vi.mocked(getProjectOverview).mockResolvedValue({ data: overviewData } as never)
    vi.mocked(getProjectArtifacts).mockImplementation(((_projectId: string, params: Record<string, unknown> = {}) => {
      if (params.metadata_model_name === 'MolP-PC') return Promise.resolve({ data: { items: [] } })
      if (params.standard_type === 'protein_structure') {
        return Promise.resolve({ data: { items: [proteinArtifact] } })
      }
      return Promise.resolve({ data: { items: recentArtifacts } })
    }) as never)
  })

  afterEach(() => {
    mountedWrappers.splice(0).forEach(wrapper => wrapper.unmount())
    document.body.innerHTML = ''
    Element.prototype.scrollIntoView = originalScrollIntoView
  })

  it('先选空筛选再点历史入口：实际切回最近、展示两条产物并滚动可见，URL 与界面一致；重复点击仍可定位', async () => {
    const router = createOverviewRouter()
    await router.push('/projects/p1?artifact_filter=molp_pc')
    await router.isReady()
    const w = renderOverview(router)
    await settle()

    expect(activePresetText(w)).toBe('MolP-PC')
    expect(w.text()).toContain('没有匹配的产出物')
    expect(w.text()).not.toContain('EGFR pocket')

    const entry = w.find('[data-testid="project-artifacts-entry"]')
    expect(entry.exists()).toBe(true)
    await entry.trigger('click')
    await settle()

    expect(router.currentRoute.value.fullPath).toBe(
      '/projects/p1?artifact_filter=recent#project-artifacts'
    )
    expect(getProjectArtifacts).toHaveBeenLastCalledWith('p1', {
      page: 1,
      page_size: 20,
      include_versions: true
    })
    expect(activePresetText(w)).toBe('最近')
    expect(w.text()).toContain('EGFR pocket')
    expect(w.text()).toContain('EGFR structure B')
    expect(w.text()).not.toContain('没有匹配的产出物')
    expect(scrolledIds).toContain('project-artifacts')

    // 同址重复点击不会触发路由变化，仍应重新定位到产出物清单。
    const scrollCount = scrolledIds.length
    await entry.trigger('click')
    await settle()
    expect(scrolledIds.length).toBeGreaterThan(scrollCount)
    expect(router.currentRoute.value.fullPath).toBe(
      '/projects/p1?artifact_filter=recent#project-artifacts'
    )
    expect(w.text()).toContain('EGFR pocket')
  })

  it('刷新直链 ?artifact_filter=recent#project-artifacts 按最近筛选加载并滚动到清单', async () => {
    const router = createOverviewRouter()
    await router.push('/projects/p1?artifact_filter=recent#project-artifacts')
    await router.isReady()
    const w = renderOverview(router)
    await settle()

    expect(activePresetText(w)).toBe('最近')
    expect(w.text()).toContain('EGFR pocket')
    expect(w.text()).toContain('EGFR structure B')
    expect(scrolledIds).toContain('project-artifacts')
    expect(getProjectArtifacts).toHaveBeenCalledWith('p1', {
      page: 1,
      page_size: 20,
      include_versions: true
    })
  })

  it('从历史入口进入后再后退/前进，界面实际筛选与网址保持一致', async () => {
    const router = createOverviewRouter()
    await router.push('/projects/p1?artifact_filter=molp_pc')
    await router.isReady()
    const w = renderOverview(router)
    await settle()
    expect(activePresetText(w)).toBe('MolP-PC')

    await w.find('[data-testid="project-artifacts-entry"]').trigger('click')
    await settle()
    expect(router.currentRoute.value.query.artifact_filter).toBe('recent')
    expect(w.text()).toContain('EGFR pocket')

    router.back()
    await new Promise(resolve => setTimeout(resolve, 0))
    await settle()
    expect(router.currentRoute.value.fullPath).toBe('/projects/p1?artifact_filter=molp_pc')
    expect(activePresetText(w)).toBe('MolP-PC')
    expect(w.text()).toContain('没有匹配的产出物')
    expect(w.text()).not.toContain('EGFR pocket')

    router.forward()
    await new Promise(resolve => setTimeout(resolve, 0))
    await settle()
    expect(router.currentRoute.value.query.artifact_filter).toBe('recent')
    expect(activePresetText(w)).toBe('最近')
    expect(w.text()).toContain('EGFR pocket')
  })

  it('切换筛选后，迟到的旧筛选响应不能覆盖当前筛选结果', async () => {
    let resolveRecent!: (value: unknown) => void
    vi.mocked(getProjectArtifacts).mockImplementation(((_projectId: string, params: Record<string, unknown> = {}) => {
      if (params.metadata_model_name === 'MolP-PC') return Promise.resolve({ data: { items: [] } })
      if (params.standard_type === 'protein_structure') {
        return Promise.resolve({ data: { items: [proteinArtifact] } })
      }
      return new Promise(resolve => {
        resolveRecent = resolve
      })
    }) as never)

    const router = createOverviewRouter()
    await router.push('/projects/p1?artifact_filter=molp_pc')
    await router.isReady()
    const w = renderOverview(router)
    await settle()

    // 点历史入口触发 recent 请求（延迟中）。
    await w.find('[data-testid="project-artifacts-entry"]').trigger('click')
    await settle()
    expect(router.currentRoute.value.query.artifact_filter).toBe('recent')

    // 立即切到「蛋白结构」并先返回结果。
    const proteinButton = w
      .findAll('[data-testid="artifact-filter-preset"]')
      .find(button => button.text() === '蛋白结构')!
    await proteinButton.trigger('click')
    await settle()
    expect(router.currentRoute.value.query.artifact_filter).toBe('protein_structure')
    expect(activePresetText(w)).toBe('蛋白结构')
    expect(w.text()).toContain('Protein only result')

    // recent 旧响应迟到：不能覆盖当前「蛋白结构」筛选的列表。
    resolveRecent({ data: { items: recentArtifacts } })
    await settle()
    expect(activePresetText(w)).toBe('蛋白结构')
    expect(w.text()).toContain('Protein only result')
    expect(w.text()).not.toContain('EGFR pocket')
    expect(router.currentRoute.value.query.artifact_filter).toBe('protein_structure')
  })
})
