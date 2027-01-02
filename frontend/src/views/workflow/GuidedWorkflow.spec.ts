import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import i18n from '@/locales'

enableAutoUnmount(afterEach)

const route = reactive({
  path: '/design',
  query: { project_id: 'p1' } as Record<string, unknown>
})
const routerPush = vi.fn()
const routerReplace = vi.fn(async (target: { query?: Record<string, unknown> }) => {
  if (target?.query) {
    route.query = Object.fromEntries(
      Object.entries(target.query).filter(([, value]) => value !== undefined)
    )
  }
})

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: routerPush, replace: routerReplace })
}))

vi.mock('@/api/targets', () => ({
  listTargets: vi.fn(),
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  listPockets: vi.fn()
}))
vi.mock('@/api/compounds', () => ({ listCandidates: vi.fn() }))
vi.mock('@/api/projects', () => ({
  listProjects: vi.fn()
}))
vi.mock('@/api/results', () => ({ listProjectResults: vi.fn() }))

import { getTarget, listPockets, listStructures, listTargets } from '@/api/targets'
import { listCandidates } from '@/api/compounds'
import { listProjects } from '@/api/projects'
import { listProjectResults } from '@/api/results'
import GuidedWorkflow from './GuidedWorkflow.vue'

const stubs = {
  AButton: {
    inheritAttrs: false,
    props: ['disabled'],
    emits: ['click'],
    template: '<button type="button" v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  MoleculeGeneration: { template: '<div data-testid="stub-molecule-gen" />' },
  PeptideDesign: { template: '<div data-testid="stub-peptide-design" />' },
  PropertyPredictSubmit: { template: '<div data-testid="stub-predict-submit" />' },
  ScreenConfig: { template: '<div data-testid="stub-screen-config" />' },
  MdSubmit: { template: '<div data-testid="stub-md-submit" />' },
  PocketPredictPanel: {
    props: ['structureId', 'projectId'],
    emits: ['selected', 'predicted'],
    template:
      '<button type="button" data-testid="stub-select-pocket" @click="$emit(\'selected\', { id: \'pk1\', structure_id: structureId, selected: true, center: { x: 1.5, y: -2.25, z: 3.0 } })">select pocket</button>'
  }
}

describe('GuidedWorkflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    route.query = { project_id: 'p1', focus: 'structure' }
    vi.mocked(listTargets).mockResolvedValue({ data: { items: [{ id: 't1', name: 'EGFR' }] } } as never)
    vi.mocked(getTarget).mockResolvedValue({ data: { proteins: [{ id: 'pr1', name: 'EGFR-WT' }] } } as never)
    vi.mocked(listStructures).mockResolvedValue({ data: { items: [{ id: 's1' }] } } as never)
    vi.mocked(listPockets).mockResolvedValue({ data: { items: [] } } as never)
    vi.mocked(listCandidates).mockResolvedValue({ data: { total: 0 } } as never)
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project 1', role: 'owner', status: 'active' }] }
    } as never)
    vi.mocked(listProjectResults).mockResolvedValue({ data: { total: 0 } } as never)
  })

  it('embeds the structure predict form instead of a link-out button', async () => {
    const w = mount(GuidedWorkflow, { props: { projectId: 'p1' }, global: { plugins: [i18n], stubs } })
    await flushPromises()
    expect(w.find('[data-testid="structure-predict-form"]').exists()).toBe(true)
    expect(w.text()).not.toContain('去结构预测')
  })

  it('#719 选定口袋后把 target/protein/structure/pocket 与坐标同步到路由 query 并进入分子生成', async () => {
    const w = mount(GuidedWorkflow, {
      props: { projectId: 'p1', initialStep: 1 },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    await w.get('[data-testid="stub-select-pocket"]').trigger('click')
    await flushPromises()

    expect(route.query).toMatchObject({
      project_id: 'p1',
      target_id: 't1',
      protein_id: 'pr1',
      structure_id: 's1',
      pocket_id: 'pk1',
      center_x: '1.5',
      center_y: '-2.25',
      center_z: '3'
    })
    expect(w.find('[data-testid="stub-molecule-gen"]').exists()).toBe(true)
  })

  it('#719 缺少蛋白记录时点击「在性质预测页打开」依然可跳转亲和力预测页', async () => {
    vi.mocked(listTargets).mockResolvedValue({ data: { items: [] } } as never)

    const w = mount(GuidedWorkflow, {
      props: { projectId: 'p1', initialStep: 4 },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    await w.get('[data-testid="guided-open-affinity"]').trigger('click')

    expect(routerPush).toHaveBeenCalledWith({
      path: '/predict',
      query: { type: 'affinity', project_id: 'p1' }
    })
  })

  it('#719 提供第 8 步分子动力学并内嵌 MdSubmit', async () => {
    const w = mount(GuidedWorkflow, {
      props: { projectId: 'p1', initialStep: 7 },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()

    expect(w.find('[data-testid="guided-stage-md"]').exists()).toBe(true)
    expect(w.find('[data-testid="stub-md-submit"]').exists()).toBe(true)
    expect(w.text()).toContain('分子动力学')
  })
})
