import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { message } from 'ant-design-vue'
import ResultDetail from './ResultDetail.vue'
import { getResult, getTraceability } from '@/api/results'
import { listProjects } from '@/api/projects'
import { resetActiveProjectState } from '@/composables/useActiveProject'
import { triggerProtectedFileDownload } from '@/utils/protected-file-access'
import { get } from '@/api/request'
import { getToolList } from '@/api/tools'

vi.mock('@/api/results', () => ({
  getResult: vi.fn(),
  getTraceability: vi.fn(),
  exportTraceability: vi.fn()
}))

vi.mock('@/api/projects', () => ({
  listProjects: vi.fn()
}))

vi.mock('@/api/artifacts', () => ({
  buildArtifactVersionDownloadUrl: (artifactId: string, versionId: string) =>
    `/api/v1/artifacts/${artifactId}/versions/${versionId}/download`
}))

vi.mock('@/api/request', () => ({
  get: vi.fn()
}))

vi.mock('@/api/tools', () => ({
  getToolList: vi.fn()
}))

vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('ant-design-vue', () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  }
}))

const routerPush = vi.fn()
const routerReplace = vi.fn()
const routerBack = vi.fn()
const routeState = vi.hoisted(() => ({
  params: { projectId: 'project-1', taskId: 'task-1' } as Record<string, unknown>,
  query: {} as Record<string, unknown>
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: routerPush, replace: routerReplace, back: routerBack })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key
  })
}))

const stubs = {
  ProjectWorkspaceNav: true,
  ResultDisclaimer: true,
  SkeletonDetail: true,
  AppRawJson: true,
  AppPageHeader: { template: '<header><slot name="actions" /><slot /></header>' },
  AppBackLink: {
    props: ['fallback', 'parentLabel'],
    template: '<div class="fake-back"><a class="back-fallback" :href="fallback">{{ parentLabel }}</a></div>'
  },
  AppEmptyState: {
    props: ['title', 'description'],
    template:
      '<div class="fake-empty"><span class="fake-empty-title">{{ title }}</span><span class="fake-empty-desc">{{ description }}</span><slot /></div>'
  },
  RouterLink: { props: ['to'], template: '<a class="fake-link" :href="to"><slot /></a>' },
  AAlert: {
    props: ['message', 'description'],
    template: '<div class="fake-alert"><span class="fake-alert-message">{{ message }}</span><slot name="action" /></div>'
  },
  ADescriptions: { template: '<div><slot /></div>' },
  'ADescriptionsItem': { template: '<div><slot /></div>' },
  'a-descriptions-item': { template: '<div><slot /></div>' },
  ATag: {
    props: ['color'],
    template: '<span class="fake-tag" :data-color="color"><slot /></span>'
  },
  ASpace: { template: '<div class="fake-space"><slot /></div>' },
  AButton: {
    props: ['disabled', 'loading', 'type'],
    emits: ['click'],
    template:
      '<button :disabled="disabled || loading" :data-type="type" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  ASpin: { props: ['spinning'], template: '<div><slot /></div>' },
  ACollapse: { template: '<div><slot /></div>' },
  'ACollapsePanel': { template: '<div><slot /></div>' },
  'a-collapse-panel': { template: '<div><slot /></div>' },
  ADrawer: {
    props: ['open', 'title'],
    emits: ['update:open'],
    template: '<div v-if="open" class="fake-drawer"><span class="fake-drawer-title">{{ title }}</span><slot /></div>'
  },
  ATable: {
    props: ['dataSource', 'rowKey', 'customRow'],
    setup(props: {
      rowKey?: string | ((row: unknown) => string)
      customRow?: (row: unknown) => Record<string, unknown>
    }) {
      const keyOf = (row: unknown): string => {
        if (typeof props.rowKey === 'function') return props.rowKey(row)
        if (typeof props.rowKey === 'string') return String((row as Record<string, unknown>)[props.rowKey])
        return ''
      }
      return {
        keyOf,
        rowProps: (row: unknown) => (props.customRow ? props.customRow(row) : {})
      }
    },
    template: `
      <div class="fake-table">
        <div
          v-for="row in dataSource"
          :key="keyOf(row)"
          class="fake-row"
          :data-row-key="keyOf(row)"
          v-bind="rowProps(row)"
        >
          <span class="fake-cell-name"><slot name="bodyCell" :column="{ key: 'name' }" :record="row" /></span>
          <span class="fake-cell-version"><slot name="bodyCell" :column="{ key: 'version' }" :record="row" /></span>
          <span class="fake-cell-actions"><slot name="bodyCell" :column="{ key: 'actions' }" :record="row" /></span>
        </div>
      </div>`
  }
}

function resultPayload(overrides: Record<string, unknown> = {}) {
  return {
    task_id: 'task-1',
    name: 'Docking run',
    status: 'success',
    priority: 'normal',
    project_id: 'project-1',
    tool_id: 'tool-1',
    tool_name: 'Docking',
    tool_slug: 'docking',
    submitted_by: 'alice',
    created_at: '2026-01-01T00:00:00Z',
    started_at: '2026-01-01T00:00:01Z',
    finished_at: '2026-01-01T00:10:00Z',
    execution_time_sec: 599,
    error_message: null,
    domain: null,
    mock: false,
    inputs: [],
    outputs: [],
    output_data: null,
    ...overrides
  }
}

function mountDetail() {
  return mount(ResultDetail, { global: { stubs } })
}

async function mountLoaded(overrides: Record<string, unknown> = {}) {
  vi.mocked(getResult).mockResolvedValue({ data: resultPayload(overrides) } as never)
  const wrapper = mountDetail()
  await flushPromises()
  return wrapper
}

describe('ResultDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetActiveProjectState()
    routeState.query = {}
    routeState.params = { projectId: 'project-1', taskId: 'task-1' }
    vi.mocked(listProjects).mockResolvedValue({ data: { items: [] } } as never)
    vi.mocked(getTraceability).mockResolvedValue({ data: null } as never)
    vi.mocked(get).mockReset()
    vi.mocked(getToolList).mockResolvedValue({ data: { items: [], total_pages: 1 } } as never)
  })

  it('输出表按 version_id 作为 row-key，同产物多版本独立渲染', async () => {
    const wrapper = await mountLoaded({
      outputs: [
        { id: 'a1', version_id: 'v1', version: 1, artifact_type: 'molecule_table', name: 'table-v1' },
        { id: 'a1', version_id: 'v2', version: 2, artifact_type: 'molecule_table', name: 'table-v2' },
        // 没有 version_id 的历史产物：用 `${id}:${version}` 兜底，仍不与前两行冲突。
        { id: 'a2', version_id: null, version: 2, artifact_type: 'run_report', name: 'report' }
      ]
    })

    const keys = wrapper.findAll('.fake-row').map(row => row.attributes('data-row-key'))
    expect(keys).toEqual(['v1', 'v2', 'a2:2'])
    expect(new Set(keys).size).toBe(keys.length)
    expect(wrapper.findAll('[data-testid="result-output-download"]')).toHaveLength(3)
  })

  it('读取 ?artifactId=&versionId= 高亮并定位对应输出行', async () => {
    routeState.query = { artifactId: 'a1', versionId: 'v2' }
    const wrapper = await mountLoaded({
      outputs: [
        { id: 'a1', version_id: 'v1', version: 1, artifact_type: 'molecule_table' },
        { id: 'a1', version_id: 'v2', version: 2, artifact_type: 'molecule_table' }
      ]
    })

    const highlighted = wrapper.findAll('.result-output-row--highlighted')
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0]?.attributes('data-row-key')).toBe('v2')
    expect(wrapper.find('[data-testid="result-output-highlighted-notice"]').text()).toContain(
      'results.detail.highlighted'
    )
  })

  it('输出行提供直接下载与谱系深链接', async () => {
    const wrapper = await mountLoaded({
      outputs: [
        {
          id: 'a1',
          version_id: 'v1',
          version: 1,
          artifact_type: 'molecule_table',
          filename: 'molecules.csv'
        }
      ]
    })

    await wrapper.find('[data-testid="result-output-download"]').trigger('click')
    await flushPromises()

    expect(triggerProtectedFileDownload).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/a1/versions/v1/download',
      filename: 'molecules.csv'
    })

    expect(wrapper.find('[data-testid="result-output-lineage"]').attributes('href')).toBe(
      '/projects/project-1/lineage?taskId=task-1&artifactId=a1&versionId=v1'
    )

    expect(wrapper.find('.back-fallback').attributes('href')).toBe('/projects/project-1/results')
  })

  it('无输出时说明仅保留记录，并提供任务详情 / 日志 / 列表入口', async () => {
    const wrapper = await mountLoaded({ outputs: [], output_data: null })

    expect(wrapper.find('[data-testid="result-output-empty"]').text()).toContain(
      'results.detail.noOutputsHint'
    )

    await wrapper.find('[data-testid="result-empty-task"]').trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/projects/project-1/tasks/task-1')

    await wrapper.find('[data-testid="result-empty-logs"]').trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/projects/project-1/tasks/task-1?tab=logs')

    await wrapper.find('[data-testid="result-empty-back"]').trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/projects/project-1/results')
  })

  it('兼容工具接口正常返回时展示服务端决策，并携带上下文跳转但不自动提交', async () => {
    vi.mocked(get).mockResolvedValue({
      data: {
        artifact_id: 'a1',
        version_id: 'v1',
        version: 1,
        items: [
          {
            tool_id: 'tool-2',
            tool_slug: 'vina-dock',
            tool_name: 'Vina Docking',
            input_slot: 'protein_pdb',
            status: 'ready',
            reason: null,
            suggested_tool_slug: null,
            selected_role: 'receptor',
            artifact_version_id: 'v1'
          }
        ]
      }
    } as never)

    const wrapper = await mountLoaded({
      outputs: [
        { id: 'a1', version_id: 'v1', version: 1, artifact_type: 'protein_structure', standard_type: 'protein_pdb' }
      ]
    })

    await wrapper.find('[data-testid="result-output-compatible"]').trigger('click')
    await flushPromises()

    expect(get).toHaveBeenCalledWith(
      '/artifacts/a1/compatible-tools',
      { version_id: 'v1' },
      { silent: true }
    )
    expect(wrapper.find('[data-testid="compatible-tools-drawer"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="compatible-tool-status"]').text()).toContain(
      'results.compatibleTools.status.ready'
    )
    expect(wrapper.find('[data-testid="compatible-tools-type-only-hint"]').exists()).toBe(false)

    await wrapper.find('[data-testid="compatible-tool-open"]').trigger('click')
    expect(routerPush).toHaveBeenCalledWith(
      '/tools/tool-2?project_id=project-1&artifact_id=a1&version_id=v1&input_slot=protein_pdb'
    )
    // 只跳转，不发任何提交请求。
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('兼容工具接口 404 时降级为类型初筛并显式提示未校验', async () => {
    vi.mocked(get).mockRejectedValue({ response: { status: 404 } })
    vi.mocked(getToolList).mockResolvedValue({
      data: {
        items: [
          {
            id: 'tool-3',
            slug: 'fpocket',
            name: 'fpocket',
            status: 'published',
            contract: {
              artifacts: {
                inputs: [{ name: 'protein_pdb', type: 'protein_pdb', required: true }]
              }
            }
          }
        ],
        total_pages: 1
      }
    } as never)

    const wrapper = await mountLoaded({
      outputs: [
        { id: 'a1', version_id: 'v1', version: 1, artifact_type: 'protein_structure', standard_type: 'protein_pdb' }
      ]
    })

    await wrapper.find('[data-testid="result-output-compatible"]').trigger('click')
    await flushPromises()

    expect(getToolList).toHaveBeenCalledWith({ view: 'public', page: 1, page_size: 100 })
    expect(wrapper.find('[data-testid="compatible-tools-type-only-hint"]').text()).toContain(
      'results.compatibleTools.typeOnlyTitle'
    )
    expect(wrapper.find('[data-testid="compatible-tool-status"]').text()).toContain(
      'results.compatibleTools.status.unverified'
    )
  })

  it('无兼容工具时给出友好提示，并允许单步结束', async () => {
    vi.mocked(get).mockResolvedValue({
      data: { artifact_id: 'a1', version_id: 'v1', version: 1, items: [] }
    } as never)

    const wrapper = await mountLoaded({
      outputs: [{ id: 'a1', version_id: 'v1', version: 1, artifact_type: 'molecule_table' }]
    })

    await wrapper.find('[data-testid="result-output-compatible"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="compatible-tools-empty"]').text()).toContain(
      'results.compatibleTools.empty'
    )

    await wrapper.find('[data-testid="compatible-tools-finish"]').trigger('click')
    expect(message.success).toHaveBeenCalledWith('results.finish.acknowledged')

    // 页面底部也提供「完成并留在结果页」，不要求先创建工作流。
    expect(wrapper.find('[data-testid="result-finish"]').exists()).toBe(true)
    await wrapper.find('[data-testid="result-finish-stay"]').trigger('click')
    expect(message.success).toHaveBeenCalledTimes(2)
  })

  it('所属项目展示可读项目名，未加载到项目列表时回退到 project_id', async () => {
    vi.mocked(listProjects).mockResolvedValueOnce({
      data: { items: [{ id: 'project-1', name: 'EGFR 激酶抑制剂', status: 'active' }] }
    } as never)
    const wrapper = await mountLoaded({ project_id: 'project-1' })
    expect(wrapper.get('[data-testid="result-project-link"]').text()).toBe('EGFR 激酶抑制剂')

    resetActiveProjectState()
    vi.mocked(listProjects).mockResolvedValueOnce({ data: { items: [] } } as never)
    const fallbackWrapper = await mountLoaded({ project_id: 'project-unknown' })
    expect(fallbackWrapper.get('[data-testid="result-project-link"]').text()).toBe('project-unknown')
  })

  it('产物表列宽合计不超过 1146px，避免 1440px 视口下操作列被横向裁切', async () => {
    const wrapper = await mountLoaded({
      outputs: [{ id: 'a1', version_id: 'v1', version: 1, artifact_type: 'molecule_table', name: 'mols.csv' }]
    })
    const vm = wrapper.vm as unknown as { outputColumns: Array<{ width?: number }> }
    const totalWidth = vm.outputColumns.reduce((sum, col) => sum + (col.width ?? 0), 0)
    expect(totalWidth).toBeLessThanOrEqual(1146)
  })
})
