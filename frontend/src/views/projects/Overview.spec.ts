import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'
import ProjectOverview from './Overview.vue'
import { getProjectOverview } from '@/api/projects'
import { getProjectArtifacts } from '@/api/artifacts'
import { loadCompatibleToolRecommendations } from '@/domain/results'
import { resetActiveProjectState } from '@/composables/useActiveProject'

const routerPush = vi.fn()
const routerReplace = vi.fn()
let routeQuery: Record<string, string | undefined> = {}

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => ({ params: { projectId: 'project-1' }, query: routeQuery }),
    useRouter: () => ({ push: routerPush, replace: routerReplace })
  }
})

vi.mock('@/domain/results', async importOriginal => {
  const actual = await importOriginal<typeof import('@/domain/results')>()
  return {
    ...actual,
    loadCompatibleToolRecommendations: vi.fn()
  }
})

vi.mock('@/api/projects', () => ({
  getProjectOverview: vi.fn()
}))

vi.mock('@/api/artifacts', () => ({
  buildArtifactVersionDownloadUrl: (artifactId: string, versionId: string) =>
    `/api/v1/artifacts/${artifactId}/versions/${versionId}/download`,
  getProjectArtifacts: vi.fn()
}))

const overview = {
  project: {
    id: 'project-1',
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
  counts: { artifacts: 1, tasks: 1, workflows: 1 },
  artifacts: [
    {
      id: 'artifact-1',
      project_id: 'project-1',
      artifact_type: 'binding_pocket',
      semantic_type: 'binding_pocket',
      standard_type: 'binding_pocket',
      standard_version: 1,
      name: 'EGFR pocket',
      latest_version: {
        id: 'artifact-version-1',
        version: 1,
        filename: 'egfr-pocket.pdb',
        content_type: 'chemical/x-pdb',
        size_bytes: 2048,
        sha256: 'a'.repeat(64),
        status: 'available',
        created_at: '2026-07-31T08:20:00Z'
      },
      created_at: '2026-07-31T08:20:00Z',
      updated_at: '2026-07-31T08:20:00Z'
    }
  ],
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
  workflows: [
    {
      id: 'workflow-1',
      project_id: 'project-1',
      name: '口袋到分子生成',
      status: 'draft',
      created_at: '2026-07-31T08:00:00Z',
      updated_at: '2026-07-31T08:00:00Z'
    }
  ],
}

function renderOverview() {
  return mount(ProjectOverview, {
    global: {
      plugins: [i18n],
      stubs: {
        ProjectWorkspaceNav: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        AButton: { template: '<button><slot /></button>' },
        AAlert: { template: '<div role="alert">{{ $attrs.message }}<slot /></div>' },
        ASkeleton: true,
        ADrawer: {
          props: ['open', 'title'],
          template: '<div v-if="open" data-testid="compatible-tools-drawer"><h3>{{ title }}</h3><slot /></div>'
        },
        ASpin: { template: '<div><slot /></div>' },
        ATag: { template: '<span><slot /></span>' },
        ASpace: { template: '<div><slot /></div>' },
        AEmpty: { props: ['description'], template: '<div>{{ description }}</div>' }
      }
    }
  })
}

describe('ProjectOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetActiveProjectState()
    routeQuery = {}
    vi.mocked(getProjectOverview).mockResolvedValue({ data: overview } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: {
        items: overview.artifacts,
        total: overview.artifacts.length,
        page: 1,
        page_size: 20,
        total_pages: 1,
        nextCursor: null,
        hasMore: false,
        totalKnown: true
      }
    } as never)
  })

  it('展示项目总览、最近资源和进入研究会话入口', async () => {
    const wrapper = renderOverview()
    await flushPromises()

    expect(getProjectOverview).toHaveBeenCalledWith('project-1')
    expect(wrapper.text()).toContain('EGFR 口袋研究')
    expect(wrapper.text()).toContain('寻找可成药结合口袋')
    expect(wrapper.text()).toContain('Artifact')
    expect(wrapper.text()).toContain('任务')
    expect(wrapper.text()).toContain('工作流')
    expect(wrapper.text()).toContain('EGFR pocket')
    expect(wrapper.text()).toContain('项目口袋识别')
    expect(wrapper.text()).toContain('口袋到分子生成')
    expect(wrapper.text()).not.toContain('科研白板')
    const workflowEntry = wrapper
      .findAll('a')
      .find(link => link.text().includes('打开工作流'))
    const taskListEntry = wrapper
      .findAll('a')
      .find(link => link.text().includes('全部任务'))
    expect(taskListEntry?.attributes('href')).toBe('/projects/project-1/tasks')
    expect(workflowEntry?.attributes('href')).toBe('/projects/project-1/workflow')
    expect(wrapper.find('[data-testid="open-targets"]').attributes('href')).toBe(
      '/projects/project-1/targets'
    )
    // 步骤 3 已删除 /projects/:projectId/research 路由，总览页不能再指向它（会 404）。
    expect(wrapper.find('[data-testid="open-research"]').exists()).toBe(false)
  })

  it('Artifact 常用筛选调用项目 Artifact 检索接口', async () => {
    const wrapper = renderOverview()
    await flushPromises()

    vi.mocked(getProjectArtifacts).mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'artifact-molp-pc',
            project_id: 'project-1',
            artifact_type: 'molecule_table',
            semantic_type: 'molecule_table@1',
            standard_type: 'molecule_table',
            standard_version: 1,
            name: 'MolP-PC ADMET table',
            latest_version: {
              id: 'artifact-version-molp-pc',
              version: 1,
              filename: 'molp-pc.csv',
              content_type: 'text/csv',
              size_bytes: 4096,
              sha256: 'b'.repeat(64),
              status: 'available',
              created_at: '2026-09-09T00:00:00Z'
            },
            created_at: '2026-09-09T00:00:00Z',
            updated_at: '2026-09-09T00:00:00Z'
          }
        ],
        total: 1,
        page: 1,
        page_size: 20,
        total_pages: 1,
        nextCursor: null,
        hasMore: false,
        totalKnown: true
      }
    } as never)

    const molpPcFilter = wrapper.findAll('[data-testid="artifact-filter-preset"]')
      .find(button => button.text() === 'MolP-PC')
    expect(molpPcFilter).toBeDefined()

    await molpPcFilter!.trigger('click')
    await flushPromises()

    expect(getProjectArtifacts).toHaveBeenCalledWith('project-1', {
      metadata_model_name: 'MolP-PC',
      page: 1,
      page_size: 20,
      include_versions: true
    })
    expect(wrapper.text()).toContain('MolP-PC ADMET table')
    expect(wrapper.text()).not.toContain('EGFR pocket')
  })

  it('Artifact 筛选视图写入 URL 并可从 URL 恢复', async () => {
    vi.mocked(getProjectArtifacts).mockResolvedValue({ data: { items: [] } } as never)
    const wrapper = renderOverview()
    await flushPromises()

    await wrapper.findAll('[data-testid="artifact-filter-preset"]')
      .find(button => button.text() === 'MolP-PC')!
      .trigger('click')
    await flushPromises()

    expect(routerReplace).toHaveBeenCalledWith({ query: { artifact_filter: 'molp_pc' } })

    vi.clearAllMocks()
    routeQuery = { artifact_filter: 'molecule_table' }
    vi.mocked(getProjectOverview).mockResolvedValue({ data: overview } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({ data: { items: [] } } as never)
    renderOverview()
    await flushPromises()

    expect(getProjectArtifacts).toHaveBeenCalledWith('project-1', {
      standard_type: 'molecule_table',
      page: 1,
      page_size: 20,
      include_versions: true
    })
  })

  it('U09/U40 已有项目优先展示继续入口，七个工具入口均带项目编号', async () => {
    const wrapper = renderOverview()
    await flushPromises()

    const continueEntry = wrapper.find('[data-testid="project-continue-entry"]')
    expect(continueEntry.exists()).toBe(true)
    expect(continueEntry.text()).toContain('继续最近任务：项目口袋识别')
    expect(continueEntry.attributes('href')).toBe('/projects/project-1/tasks/task-1')

    const shortcuts = wrapper.findAll('[data-testid^="project-tool-"]')
    expect(shortcuts.length).toBe(7)
    for (const shortcut of shortcuts) {
      expect(shortcut.attributes('href')).toContain('project_id=project-1')
    }

    // 结构准备链接交给靶点列表页按 prepare=1 接收。
    expect(wrapper.find('[data-testid="project-structure-prepare"]').attributes('href')).toBe(
      '/projects/project-1/targets?prepare=1'
    )
    // 保留已有的工作流入口，项目设置由顶部 ProjectWorkspaceNav 统一提供（避免页头重复按钮），并提供可选流程引导入口。
    expect(wrapper.find('[data-testid="project-workflow-entry"]').attributes('href')).toBe(
      '/projects/project-1/workflow'
    )
    expect(wrapper.findComponent({ name: 'ProjectWorkspaceNav' }).exists()).toBe(true)
    expect(
      wrapper.findAll('.header-actions a').some(link => link.text().includes('项目设置'))
    ).toBe(false)
    expect(wrapper.find('[data-testid="project-guided-entry"]').attributes('href')).toBe(
      '/design?project_id=project-1&focus=structure'
    )
    // 状态原始值改为中文展示。
    expect(wrapper.text()).not.toContain('running')
    expect(wrapper.text()).toContain('运行中')
    expect(wrapper.text()).not.toContain('draft')
    expect(wrapper.text()).toContain('草稿')
  })

  it('U09 空项目展示直接选工具和可选靶点录入，不摆零值统计卡', async () => {
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: {
          artifacts: 0,
          tasks: 0,
          workflows: 0,
          targets: 0,
          structures: 0,
          pockets: 0,
          candidates: 0,
          candidate_sets: 0
        },
        artifacts: [],
        tasks: [],
        workflows: []
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({ data: { items: [] } } as never)

    const wrapper = renderOverview()
    await flushPromises()

    expect(wrapper.find('[data-testid="project-continue-entry"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="project-reusable-artifacts"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('从哪里开始')
    expect(wrapper.find('[data-testid="project-start-hint"]').text()).toContain('直接选工具')
    expect(wrapper.findAll('[data-testid^="project-tool-"]').length).toBe(7)
    expect(wrapper.find('[data-testid="project-targets-entry"]').attributes('href')).toBe(
      '/projects/project-1/targets'
    )
    expect(wrapper.find('[data-testid="project-overview-stats"]').exists()).toBe(false)
  })

  it('spec#4 仅有产出物时继续入口回到总览实际产出物清单，点击后能看到已有两项产物', async () => {
    const secondArtifact = { ...overview.artifacts[0]!, id: 'artifact-2', name: 'EGFR structure B' }
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: {
          artifacts: 2,
          tasks: 0,
          workflows: 0,
          targets: 0,
          structures: 0,
          pockets: 0,
          candidates: 0,
          candidate_sets: 0
        },
        artifacts: [overview.artifacts[0]!, secondArtifact],
        tasks: [],
        workflows: []
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: [overview.artifacts[0]!, secondArtifact] }
    } as never)
    routeQuery = { artifact_filter: 'recent' }

    const wrapper = renderOverview()
    await flushPromises()

    const entry = wrapper.find('[data-testid="project-continue-entry"]')
    expect(entry.attributes('href')).toBe(
      '/projects/project-1?artifact_filter=recent#project-artifacts'
    )
    expect(entry.attributes('href')).not.toContain('/results')
    expect(wrapper.text()).toContain('EGFR pocket')
    expect(wrapper.text()).toContain('EGFR structure B')
    expect(getProjectArtifacts).toHaveBeenCalledWith('project-1', {
      page: 1,
      page_size: 20,
      include_versions: true
    })
  })

  it('standards#4 最近任务存在时保留独立产出物入口，rejected 任务显示已拒绝而非未知', async () => {
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: { ...overview.counts, targets: 1, structures: 0, pockets: 0, candidates: 0, candidate_sets: 0 },
        tasks: [
          { ...overview.tasks[0]!, id: 'task-rejected', name: '准入被拒任务', status: 'rejected' },
          { ...overview.tasks[0]!, id: 'task-queued', name: '排队任务', status: 'queued', tool_name: 'Boltz2' }
        ]
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: overview.artifacts }
    } as never)

    const wrapper = renderOverview()
    await flushPromises()

    expect(wrapper.text()).toContain('已拒绝')
    expect(wrapper.text()).toContain('排队中')
    expect(wrapper.text()).not.toContain('状态未知')
    const artifactsLink = wrapper.find('[data-testid="project-artifacts-entry"]')
    expect(artifactsLink.exists()).toBe(true)
    expect(artifactsLink.attributes('href')).toBe(
      '/projects/project-1?artifact_filter=recent#project-artifacts'
    )
  })

  it('U44 历史产物区按 latest 指针标记版本，并携带 project_id/artifact_id/version_id 跳转工具', async () => {
    const base = overview.artifacts[0]!
    const v1 = {
      ...base.latest_version,
      id: 'ver-1',
      version: 1,
      filename: 'egfr-pocket.pdb',
      source_task_id: 'task-A',
      files: [
        {
          id: 'file-1',
          role: 'primary',
          file_id: 'file-1',
          is_primary: true,
          sort_order: 0,
          download_url: '/api/v1/artifacts/artifact-1/versions/ver-1/files/primary/download'
        }
      ]
    }
    const v2 = {
      ...base.latest_version,
      id: 'ver-2',
      version: 2,
      filename: 'egfr-pocket-v2.pdb',
      source_task_id: 'task-B',
      files: [
        {
          id: 'file-2',
          role: 'primary',
          file_id: 'file-2',
          is_primary: true,
          sort_order: 0,
          download_url: '/api/v1/artifacts/artifact-1/versions/ver-2/files/primary/download'
        }
      ]
    }
    const multiArtifact = {
      ...base,
      latest_version: v1,
      latest_version_id: 'ver-1',
      versions: [v2, v1]
    }
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: { ...overview.counts, artifacts: 1 },
        artifacts: [multiArtifact],
        tasks: [
          { ...overview.tasks[0]!, id: 'task-A', tool_id: 'tool-1', tool_slug: 'lvpocket' },
          { ...overview.tasks[0]!, id: 'task-B', tool_id: 'tool-2', tool_slug: 'boltz2' }
        ]
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: [multiArtifact] }
    } as never)

    const wrapper = renderOverview()
    await flushPromises()

    expect(wrapper.find('[data-testid="project-reusable-artifacts"]').exists()).toBe(true)
    const v1Link = wrapper.find('[data-testid="project-reuse-version-artifact-1-ver-1"]')
    const v2Link = wrapper.find('[data-testid="project-reuse-version-artifact-1-ver-2"]')
    expect(v1Link.attributes('href')).toBe(
      '/tools/lvpocket?project_id=project-1&artifact_id=artifact-1&version_id=ver-1'
    )
    expect(v2Link.attributes('href')).toBe(
      '/tools/boltz2?project_id=project-1&artifact_id=artifact-1&version_id=ver-2'
    )
    // 最新标记只认 latest 指针（v1），不能按 max(version) 标到 v2。
    expect(v1Link.text()).toContain('最新')
    expect(v2Link.text()).not.toContain('最新')
    // 产物列表下载同样指向 latest 指针版本。
    expect(wrapper.find('a[href="/api/v1/artifacts/artifact-1/versions/ver-1/download"]').exists()).toBe(true)
  })

  it('U44 无来源任务工具线索时回退数据资产链接，不可用版本展示原因且不静默回退', async () => {
    const base = overview.artifacts[0]!
    const v1 = {
      ...base.latest_version,
      id: 'ver-1',
      version: 1,
      source_task_id: 'task-unknown',
      files: [
        {
          id: 'file-1',
          role: 'primary',
          file_id: 'file-1',
          is_primary: true,
          sort_order: 0,
          download_url: '/api/v1/artifacts/artifact-1/versions/ver-1/files/primary/download'
        }
      ]
    }
    const expiredV2 = {
      ...base.latest_version,
      id: 'ver-2',
      version: 2,
      source_task_id: 'task-unknown',
      expires_at: '2020-01-01T00:00:00Z',
      files: []
    }
    const multiArtifact = {
      ...base,
      latest_version: v1,
      latest_version_id: 'ver-1',
      versions: [expiredV2, v1]
    }
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: { ...overview.counts, artifacts: 1 },
        artifacts: [multiArtifact],
        tasks: []
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: [multiArtifact] }
    } as never)

    const wrapper = renderOverview()
    await flushPromises()

    const v1Link = wrapper.find('[data-testid="project-reuse-version-artifact-1-ver-1"]')
    expect(v1Link.attributes('href')).toBe(
      '/projects/project-1/assets?project_id=project-1&artifact_id=artifact-1&version_id=ver-1'
    )
    expect(v1Link.text()).toContain('最新')

    const blocked = wrapper.find('[data-testid="project-reuse-version-artifact-1-ver-2-blocked"]')
    expect(blocked.exists()).toBe(true)
    expect(blocked.text()).toContain('版本已过期')
    expect(wrapper.find('[data-testid="project-reuse-version-artifact-1-ver-2"]').exists()).toBe(false)
    expect(
      wrapper.findAll('a').some(link => (link.attributes('href') ?? '').includes('version_id=ver-2'))
    ).toBe(false)
  })

  it('真实后端 run_report（无 @1 后缀）复用链接跳转到结果详情而非来源工具', async () => {
    const base = overview.artifacts[0]!
    const reportVersion = {
      ...base.latest_version,
      id: 'ver-report',
      version: 1,
      filename: 'report.json',
      source_task_id: 'task-gromacs',
      files: [
        {
          id: 'file-report',
          role: 'primary',
          file_id: 'file-report',
          is_primary: true,
          sort_order: 0,
          download_url: '/api/v1/artifacts/artifact-report/versions/ver-report/files/primary/download'
        }
      ]
    }
    const reportArtifact = {
      ...base,
      id: 'artifact-report',
      artifact_type: 'run_report',
      semantic_type: 'run_report',
      standard_type: 'run_report',
      standard_version: 1,
      name: 'report',
      source_task_id: 'task-gromacs',
      latest_version: reportVersion,
      latest_version_id: 'ver-report',
      versions: [reportVersion]
    }
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: { ...overview.counts, artifacts: 1 },
        artifacts: [reportArtifact],
        tasks: [{ ...overview.tasks[0]!, id: 'task-gromacs', tool_id: 'tool-md', tool_slug: 'gromacs-md' }]
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: [reportArtifact] }
    } as never)

    const wrapper = renderOverview()
    await flushPromises()

    const link = wrapper.find('[data-testid="project-reuse-version-artifact-report-ver-report"]')
    expect(link.attributes('href')).toBe('/projects/project-1/results/task-gromacs')
  })

  it('存在可直接复用的科学产物时，历史产物复用列表过滤掉不可直接复用的 run_report', async () => {
    const base = overview.artifacts[0]!
    const reportVersion = {
      ...base.latest_version,
      id: 'ver-report',
      version: 1,
      filename: 'report.json',
      source_task_id: 'task-gromacs',
      files: []
    }
    const reportArtifact = {
      ...base,
      id: 'artifact-report',
      artifact_type: 'run_report',
      semantic_type: 'run_report@1',
      standard_type: 'run_report',
      standard_version: 1,
      name: 'report',
      latest_version: reportVersion,
      latest_version_id: 'ver-report',
      versions: [reportVersion]
    }
    vi.mocked(getProjectOverview).mockResolvedValue({
      data: {
        ...overview,
        counts: { ...overview.counts, artifacts: 2 },
        artifacts: [reportArtifact, base]
      }
    } as never)
    vi.mocked(getProjectArtifacts).mockResolvedValue({
      data: { items: [reportArtifact, base] }
    } as never)

    const wrapper = renderOverview()
    await flushPromises()

    expect(wrapper.find('[data-testid="project-reuse-version-artifact-1-artifact-version-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="project-reuse-version-artifact-report-ver-report"]').exists()).toBe(false)
  })

  it('#719 历史产物版本支持「下一步工具」抽屉跳转下游兼容工具，而非仅跳回来源工具', async () => {
    vi.mocked(loadCompatibleToolRecommendations).mockResolvedValue({
      source: 'server',
      artifactId: 'artifact-1',
      versionId: 'artifact-version-1',
      version: 1,
      items: [
        {
          tool_id: 'tool-vina',
          tool_slug: 'autodock-vina',
          tool_name: 'AutoDock Vina',
          input_slot: 'binding_pocket',
          status: 'ready',
          reason: null,
          suggested_tool_slug: null,
          selected_role: 'primary',
          artifact_version_id: 'artifact-version-1'
        }
      ]
    })

    const wrapper = renderOverview()
    await flushPromises()

    const nextBtn = wrapper.find('[data-testid="project-reuse-next-artifact-1-artifact-version-1"]')
    expect(nextBtn.exists()).toBe(true)
    await nextBtn.trigger('click')
    await flushPromises()

    expect(loadCompatibleToolRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'artifact-1',
        version_id: 'artifact-version-1',
        standard_type: 'binding_pocket'
      }),
      'artifact-version-1'
    )
    expect(wrapper.find('[data-testid="compatible-tools-drawer"]').exists()).toBe(true)

    await wrapper.get('[data-testid="compatible-tool-open"]').trigger('click')
    await flushPromises()

    expect(routerPush).toHaveBeenCalledWith(
      '/tools/tool-vina?project_id=project-1&artifact_id=artifact-1&version_id=artifact-version-1&input_slot=binding_pocket'
    )
  })
})
