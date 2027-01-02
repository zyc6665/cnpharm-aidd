import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Achievements from './Achievements.vue'

const routerPush = vi.fn()
const routerReplace = vi.fn()
const mockRoute = reactive({ query: {} as Record<string, string> })
const listProjectsMock = vi.hoisted(() => vi.fn())
const api = vi.hoisted(() => ({
  getStructurePdbManifest: vi.fn(),
  getTarget: vi.fn(),
  listPocketResidues: vi.fn(),
  listPockets: vi.fn(),
  listStructures: vi.fn(),
  listTargets: vi.fn(),
  listCandidates: vi.fn(),
  getProjectStage: vi.fn(),
  listProjectDecisions: vi.fn(),
  getWorkflowRuns: vi.fn(),
  listProjectResults: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/api/projects', () => ({
  listProjects: (...args: unknown[]) => listProjectsMock(...args),
}))
vi.mock('@/api/targets', () => api)
vi.mock('@/api/compounds', () => ({ listCandidates: api.listCandidates }))
vi.mock('@/api/decisions', () => ({
  getProjectStage: api.getProjectStage,
  listProjectDecisions: api.listProjectDecisions,
}))
vi.mock('@/api/workflows', () => ({ getWorkflowRuns: api.getWorkflowRuns }))
vi.mock('@/api/results', () => ({ listProjectResults: api.listProjectResults }))

const PassThrough = { template: '<div><slot /><slot name="actions" /><slot name="extra" /></div>' }

const stubs = {
  AppPageHeader: PassThrough,
  PocketViewer: {
    props: ['pdbUrl'],
    template: '<div class="pocket-viewer-stub" :data-pdb-url="pdbUrl" />',
  },
  PocketResiduePanel: true,
  Smiles2DCell: true,
  'a-card': PassThrough,
  'a-spin': PassThrough,
  'a-steps': true,
  'a-select': { props: ['value', 'options'], template: '<select><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>' },
  'a-button': {
    emits: ['click'],
    template: '<button type="button" @click="$emit(\'click\')"><slot /></button>',
  },
  'a-tag': { template: '<span class="tag-stub"><slot /></span>' },
  'a-segmented': true,
  'a-empty': PassThrough,
  'a-table': true,
  'a-descriptions': PassThrough,
  'a-descriptions-item': PassThrough,
  'a-space': PassThrough,
  'a-tooltip': PassThrough,
  ReloadOutlined: true,
}

function makeStructure(overrides: Record<string, unknown> = {}) {
  return {
    id: 's-1',
    protein_id: 'pr-1',
    source_type: 'PREDICTED',
    structure_urn: 'file:protein.pdb',
    structure_file_id: 'file-1',
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: null,
    plddt_mean: 88.1,
    plddt_urn: null,
    plddt_file_id: null,
    model: {},
    tool: {},
    task_id: 'task-9',
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    ...overrides,
  }
}

function setupApi(structure: Record<string, unknown>) {
  api.listTargets.mockResolvedValue({ data: { items: [{ id: 't-1', name: 'EGFR', gene_name: 'EGFR' }] } })
  api.getTarget.mockResolvedValue({ data: { id: 't-1', proteins: [{ id: 'pr-1' }] } })
  api.listStructures.mockResolvedValue({ data: { items: [makeStructure(structure)] } })
  api.listPockets.mockResolvedValue({ data: { items: [] } })
  api.listPocketResidues.mockResolvedValue({ data: { items: [] } })
  api.getStructurePdbManifest.mockResolvedValue({ data: { files: [] } })
  api.listCandidates.mockResolvedValue({ data: { items: [] } })
  api.getProjectStage.mockResolvedValue({
    data: { currentStage: 'S2', nextStage: 'S3', gaps: [], counters: {} },
  })
  api.listProjectDecisions.mockResolvedValue({ data: { items: [] } })
  api.getWorkflowRuns.mockResolvedValue({ data: { items: [] } })
  api.listProjectResults.mockResolvedValue({ data: { items: [] } })
}

function mountPage() {
  return mount(Achievements, {
    props: { embeddedProjectId: 'project-1' },
    global: { stubs },
  })
}

describe('Achievements 三维数据来源与空预览回退 (U32)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerPush.mockReset()
    routerReplace.mockReset()
    mockRoute.query = {}
    listProjectsMock.mockResolvedValue({ data: { items: [] } })
  })

  it('有结构文件时标注三维数据来源为结构文件', async () => {
    setupApi({})
    api.getStructurePdbManifest.mockResolvedValue({
      data: {
        files: [
          {
            role: 'structure',
            file_id: 'file-1',
            urn: 'file:protein.pdb',
            download_url: '/api/v1/files/file-1/download',
          },
        ],
      },
    })
    const wrapper = mountPage()
    await flushPromises()

    const source = wrapper.get('[data-testid="viewer-source"]')
    expect(source.attributes('data-source')).toBe('structure')
    expect(source.text()).toContain('三维数据来源：结构文件')
  })

  it('缺少坐标文件时明确说明无预览，并提供回结构详情与生成任务入口', async () => {
    setupApi({ structure_urn: null, structure_file_id: null, task_id: 'task-9' })
    const wrapper = mountPage()
    await flushPromises()

    const source = wrapper.get('[data-testid="viewer-source"]')
    expect(source.attributes('data-source')).toBe('none')
    expect(source.text()).toContain('暂无可用坐标文件')

    const taskLink = wrapper.get('[data-testid="viewer-empty-task-link"]')
    await taskLink.trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/tasks/task-9')

    const structureButton = wrapper.findAll('button').find(button => button.text() === '去结构详情')
    expect(structureButton).toBeTruthy()
    await structureButton!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith('/structures/s-1')
  })

  it('演示结构回退到本地示例坐标时标明数据来源为示例演示', async () => {
    setupApi({ structure_urn: 'file:demo.pdb' })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, text: async () => 'ATOM      1  CA  ALA A   1' })
    )
    const createObjectURL = vi.fn(() => 'blob:demo-pdb')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
    const wrapper = mountPage()
    await flushPromises()

    const source = wrapper.get('[data-testid="viewer-source"]')
    expect(source.attributes('data-source')).toBe('demo')
    expect(wrapper.find('[data-testid="viewer-source-demo"]').exists()).toBe(true)
    expect(source.text()).toContain('本地示例结构')
    expect(wrapper.find('.pocket-viewer-stub').exists()).toBe(true)
    vi.unstubAllGlobals()
  })

  it('独立页支持 snake_case 的 project_id 与 target_id 查询参数，避免落回默认项目', async () => {
    mockRoute.query = { project_id: 'proj-egfr', target_id: 't-2' }
    listProjectsMock.mockResolvedValue({
      data: {
        items: [
          { id: 'proj-default', name: '默认项目' },
          { id: 'proj-egfr', name: 'EGFR 抑制剂研发项目' },
        ],
      },
    })
    setupApi({})
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-1', name: 'BTK', gene_name: 'BTK' },
          { id: 't-2', name: 'EGFR', gene_name: 'EGFR' },
        ],
      },
    })

    mount(Achievements, { global: { stubs } })
    await flushPromises()

    expect(api.listTargets).toHaveBeenCalledWith('proj-egfr')
    expect(api.getTarget).toHaveBeenCalledWith('t-2')
  })
})
