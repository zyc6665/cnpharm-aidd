import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const route = reactive({
  params: { projectId: 'p1' } as Record<string, string>,
  query: {} as Record<string, string>
})

const listCandidatesMock = vi.fn()
const compareCandidatesMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => route
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))

vi.mock('ant-design-vue', () => ({
  message: { warning: vi.fn(), error: vi.fn(), success: vi.fn() }
}))

vi.mock('@/api/compounds', () => ({
  listCandidates: (...args: unknown[]) => listCandidatesMock(...args),
  compareCandidates: (...args: unknown[]) => compareCandidatesMock(...args)
}))

import Compare from './Compare.vue'

const ATableStub = {
  props: ['columns', 'dataSource', 'rowKey', 'pagination', 'size'],
  template: `<div class="a-table" data-testid="compare-table-stub">
    <div v-for="record in dataSource" :key="record.key" class="matrix-row" :data-row-key="record.key">
      <span v-for="column in columns" :key="column.key" class="matrix-col">
        <slot name="bodyCell" :column="column" :record="record" />
      </span>
    </div>
  </div>`
}

const stubs = {
  ATable: ATableStub,
  RouterLink: { props: ['to'], template: '<a class="router-link" :href="String(to)"><slot /></a>' },
  AppPageHeader: { template: '<header><slot /><slot name="actions" /></header>' },
  ProjectWorkspaceNav: true,
  SkeletonList: true,
  ResultDisclaimer: true,
  ASpace: { template: '<div><slot /></div>' },
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  AAlert: { props: ['message'], template: '<div>{{ message }}</div>' },
  ATag: { template: '<span><slot /></span>' },
  Smiles2DCell: { props: ['smiles'], template: '<span class="smiles-2d-stub" :data-smiles="smiles" />' },
  ASwitch: {
    props: ['checked', 'size'],
    emits: ['update:checked'],
    template:
      '<input type="checkbox" :checked="checked" @change="$emit(\'update:checked\', $event.target.checked)" />'
  }
}

function candidate(id: string, name: string, molWeight: number, logP: number, qed: number) {
  return {
    id,
    project_id: 'p1',
    candidate_type: 'SMALL_MOLECULE',
    compound_id: null,
    peptide_sequence: null,
    name,
    code: null,
    source: 'IMPORT',
    design_score: null,
    task_id: null,
    attrs: {},
    created_at: '2026-10-01T00:00:00',
    updated_at: '2026-10-01T00:00:00',
    compound: {
      id: `compound-${id}`,
      name,
      inchikey: null,
      canonical_smiles: 'CCO',
      mol_formula: 'C2H6O',
      mol_weight: molWeight,
      props: { logP, TPSA: 20.23, HBD: 1, HBA: 1, RotB: 0, QED: qed },
      structure_urn: null,
      created_at: '2026-10-01T00:00:00'
    }
  }
}

async function mountPage() {
  const wrapper = mount(Compare, { global: { stubs } })
  await flushPromises()
  return wrapper
}

describe('Compare diff-only and selection persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    route.params = { projectId: 'p1' }
    route.query = { ids: 'c1,c2' }
    listCandidatesMock.mockReset()
    compareCandidatesMock.mockReset()
    listCandidatesMock.mockResolvedValue({
      data: {
        items: [
          candidate('c1', 'Candidate A', 100, 1.5, 0.5),
          candidate('c2', 'Candidate B', 200, 1.5, 0.8)
        ]
      }
    })
    compareCandidatesMock.mockResolvedValue({ data: { items: [] } })
  })

  it('U31 从查询参数恢复选择并支持仅看差异项', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="compare-selected-counter"]').text()).toContain('"count":2')
    expect(wrapper.find('[data-testid="compare-cell-mol_weight-0"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="compare-cell-logP-0"]').exists()).toBe(true)
    expect(JSON.parse(localStorage.getItem('compounds:compare-selection:p1') ?? '[]')).toEqual([
      'c1',
      'c2'
    ])

    await wrapper.get('[data-testid="compare-diff-only"]').setValue(true)
    await flushPromises()

    expect(wrapper.find('[data-testid="compare-cell-mol_weight-0"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="compare-cell-logP-0"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="compare-no-diff"]').exists()).toBe(false)
  })

  it('U31 初始 ids 超过上限时截断到 MAX_COMPARE_CANDIDATES', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']
    route.query = { ids: ids.join(',') }
    listCandidatesMock.mockResolvedValue({
      data: {
        items: ids.map((id, index) => candidate(id, `Candidate ${index}`, 100 + index, 1.5, 0.5))
      }
    })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="compare-selected-counter"]').text()).toContain('"count":6')
    const stored = JSON.parse(localStorage.getItem('compounds:compare-selection:p1') ?? '[]')
    expect(stored).toEqual(ids.slice(0, 6))
  })

  it('U31 切换项目时清空旧选择并读取新项目自己的状态', async () => {
    localStorage.setItem('compounds:compare-selection:p2', JSON.stringify(['c9']))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="compare-selected-counter"]').text()).toContain('"count":2')

    route.params = { projectId: 'p2' }
    route.query = {}
    await flushPromises()

    expect(localStorage.getItem('compounds:compare-selection:p1')).toBeNull()
    expect(wrapper.get('[data-testid="compare-selected-counter"]').text()).toContain('"count":0')
    expect(listCandidatesMock).toHaveBeenLastCalledWith('p2', { page: 1, page_size: 200 })
  })

  it('无 name/code 候选物展示可读分子序号而非 36 位裸 UUID，且已选项支持点击移除', async () => {
    const unnamedA = {
      ...candidate('5eb425d8-998e-4a77-94eb-a6065155b4fe', '', 360.369, 1.04, 0.69),
      name: null,
      attrs: { molecule_index: 9 }
    }
    const unnamedB = {
      ...candidate('286425ba-7714-4a2f-b606-2ea0f8d33070', '', 327.315, 2.7, 0.685),
      name: null,
      attrs: { molecule_index: 73 }
    }
    route.query = { ids: `${unnamedA.id},${unnamedB.id}` }
    listCandidatesMock.mockResolvedValue({ data: { items: [unnamedA, unnamedB] } })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('分子 #9')
    expect(wrapper.text()).toContain('分子 #73')
    expect(wrapper.text()).not.toContain('5eb425d8-998e-4a77-94eb-a6065155b4fe')

    const removeButtons = wrapper.findAll('[data-testid="compare-add"]')
    expect(removeButtons[0]?.attributes('disabled')).toBeUndefined()
    await removeButtons[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="compare-selected-counter"]').text()).toContain('"count":1')
  })
})
