import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const route = reactive({
  params: { candidateId: 'c2' } as Record<string, string>,
  query: {
    project_id: 'p1',
    set_id: 'set-1',
    set_name: '活性候选集'
  } as Record<string, string>
})

const getCandidateMock = vi.fn()
const listCandidateResultsMock = vi.fn()
const getCandidateSetMock = vi.fn()
const listCandidateSetItemsMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => route
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))

vi.mock('@/api/compounds', () => ({
  getCandidate: (...args: unknown[]) => getCandidateMock(...args),
  getCandidateSet: (...args: unknown[]) => getCandidateSetMock(...args),
  listCandidateSetItems: (...args: unknown[]) => listCandidateSetItemsMock(...args)
}))

vi.mock('@/api/results', () => ({
  listCandidateResults: (...args: unknown[]) => listCandidateResultsMock(...args)
}))

import CandidateDetail from './CandidateDetail.vue'

const PassThrough = { template: '<div><slot /></div>' }

const stubs = {
  AppPageHeader: { template: '<header><slot /><slot name="actions" /></header>' },
  SkeletonDetail: true,
  Smiles2DCell: true,
  AppDescriptionList: true,
  ResultDisclaimer: true,
  RouterLink: { props: ['to'], template: '<a class="router-link" :href="String(to)"><slot /></a>' },
  ASpace: { template: '<div><slot /></div>' },
  AButton: {
    inheritAttrs: false,
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  AAlert: PassThrough,
  ADescriptions: PassThrough,
  ADescriptionsItem: PassThrough,
  ATable: PassThrough,
  ATag: { template: '<span><slot /></span>' }
}

function candidate(id: string, name: string) {
  return {
    id,
    project_id: 'p1',
    candidate_type: 'PEPTIDE',
    compound_id: null,
    peptide_sequence: 'ACDEFGHIK',
    name,
    code: null,
    source: 'DESIGN',
    design_score: null,
    task_id: null,
    attrs: {},
    created_at: '2026-10-01T00:00:00',
    updated_at: '2026-10-01T00:00:00',
    compound: null
  }
}

function setItem(id: string) {
  return {
    id: `item-${id}`,
    set_id: 'set-1',
    candidate_id: id,
    ordinal: 1,
    snapshot_score: null,
    candidate: candidate(id, id),
    location: 'peptide'
  }
}

describe('CandidateDetail provenance and siblings', () => {
  beforeEach(() => {
    route.params = { candidateId: 'c2' }
    route.query = { project_id: 'p1', set_id: 'set-1', set_name: '活性候选集' }
    getCandidateMock.mockReset()
    listCandidateResultsMock.mockReset()
    getCandidateSetMock.mockReset()
    listCandidateSetItemsMock.mockReset()
    getCandidateMock.mockResolvedValue({ data: candidate('c2', '候选 B') })
    listCandidateResultsMock.mockResolvedValue({ data: { items: [] } })
    getCandidateSetMock.mockResolvedValue({ data: { id: 'set-1', name: '活性候选集' } })
    listCandidateSetItemsMock.mockResolvedValue({
      data: { items: [setItem('c1'), setItem('c2'), setItem('c3')], total: 3 }
    })
  })

  it('U31 展示来源候选集、项目归属、返回入口与同组上下条切换', async () => {
    const wrapper = mount(CandidateDetail, { global: { stubs } })
    await flushPromises()

    expect(wrapper.get('[data-testid="candidate-source-set"]').text()).toContain('活性候选集')
    const hrefs = wrapper.findAll('.router-link').map(link => link.attributes('href') ?? '')
    expect(hrefs).toContain('/projects/p1')
    expect(hrefs).toContain('/candidate-sets/set-1')
    expect(wrapper.get('[data-testid="candidate-sibling-position"]').text()).toBe('2 / 3')

    const prevHref = hrefs.find(href => href.includes('/candidates/c1'))
    const nextHref = hrefs.find(href => href.includes('/candidates/c3'))
    expect(prevHref).toContain('set_id=set-1')
    expect(prevHref).toContain('project_id=p1')
    expect(nextHref).toContain('set_id=set-1')
    expect(nextHref).toContain('set_name=')
  })

  it('U31 首条候选物禁用上一条，保留下一条入口', async () => {
    route.params = { candidateId: 'c1' }
    getCandidateMock.mockResolvedValue({ data: candidate('c1', '候选 A') })
    const wrapper = mount(CandidateDetail, { global: { stubs } })
    await flushPromises()

    expect(wrapper.get('[data-testid="candidate-sibling-prev"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="candidate-sibling-position"]').text()).toBe('1 / 3')
  })

  it('缺省名称回退为 attrs.mol_index（分子 #N），返回候选物列表且关联任务保留项目上下文', async () => {
    route.params = { candidateId: 'c9' }
    route.query = { project_id: 'p1' }
    const generatedCandidate = {
      ...candidate('c9', ''),
      name: null,
      code: null,
      candidate_type: 'SMALL_MOLECULE',
      peptide_sequence: null,
      task_id: '1d9cc137-f54f-4aa8-8eaa-89fb58c99e50',
      attrs: { mol_index: 9 },
    }
    getCandidateMock.mockResolvedValue({ data: generatedCandidate })
    listCandidateResultsMock.mockResolvedValue({
      data: {
        items: [
          {
            task_id: '1d9cc137-f54f-4aa8-8eaa-89fb58c99e50',
            name: '分子生成 · LDDM',
            tool_name: 'LDDM 口袋条件分子生成',
            status: 'completed',
            finished_at: '2026-11-26T10:27:00Z',
          },
        ],
      },
    })

    const wrapper = mount(CandidateDetail, { global: { stubs } })
    await flushPromises()

    expect(wrapper.get('[data-testid="candidate-facts"]').text()).toContain('分子 #9')
    const hrefs = wrapper.findAll('.router-link').map(link => link.attributes('href') ?? '')
    expect(hrefs).toContain('/projects/p1/candidates')

    const taskLink = wrapper.get('[data-testid="candidate-related-task-link"]')
    expect(taskLink.text()).toBe('分子生成 · LDDM')
    expect(taskLink.attributes('href')).toBe(
      '/projects/p1/tasks/1d9cc137-f54f-4aa8-8eaa-89fb58c99e50'
    )
    const resultLink = wrapper.get('[data-testid="candidate-related-result-link"]')
    expect(resultLink.attributes('href')).toBe(
      '/projects/p1/results/1d9cc137-f54f-4aa8-8eaa-89fb58c99e50'
    )
  })
})
