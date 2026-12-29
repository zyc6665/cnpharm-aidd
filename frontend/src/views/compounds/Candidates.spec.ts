import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const route = reactive({
  params: { projectId: 'p1' } as Record<string, string>,
  query: {} as Record<string, string>
})
const push = vi.fn()

const listCandidatesMock = vi.fn()
const listCandidateSetsMock = vi.fn()
const createCandidateSetMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push })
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
  listCandidateSets: (...args: unknown[]) => listCandidateSetsMock(...args),
  createCandidateSet: (...args: unknown[]) => createCandidateSetMock(...args)
}))

import { message } from 'ant-design-vue'
import Candidates from './Candidates.vue'

const ATableStub = {
  props: ['columns', 'dataSource', 'rowSelection', 'rowKey', 'pagination', 'locale'],
  template: `<div class="a-table">
    <button v-if="rowSelection" data-testid="select-two" @click="rowSelection.onChange(['c1', 'c2'])">select</button>
    <div v-for="(record, index) in dataSource" :key="index" class="a-table-row">
      <span v-for="column in columns" :key="column.key" class="a-table-td">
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
  ProjectViewSwitcher: true,
  SkeletonList: true,
  AppEmptyState: { template: '<div><slot /></div>' },
  AppInlineError: { template: '<div><slot /></div>' },
  ASpace: { template: '<div><slot /></div>' },
  AButton: {
    inheritAttrs: false,
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  ATablePagination: true,
  APagination: true,
  AModal: { template: '<div><slot /></div>' },
  AForm: { template: '<form><slot /></form>' },
  AFormItem: { template: '<div><slot /></div>' },
  AAlert: { props: ['message', 'type'], template: '<div v-bind="$attrs" class="a-alert">{{ message }}<slot /></div>' },
  ATabs: { template: '<div class="a-tabs"><slot /></div>' },
  ATabPane: { props: ['tab'], template: '<div class="a-tab-pane"><slot /></div>' },
  ATag: { template: '<span class="a-tag"><slot /></span>' },
  ASelect: {
    props: ['value', 'options', 'placeholder', 'allowClear'],
    emits: ['update:value', 'change'],
    template: '<select class="a-select" :value="value" @change="$emit(\'update:value\', $event.target.value || undefined); $emit(\'change\', $event.target.value || undefined)"><option value="" /><option v-for="opt in options" :key="opt.value" :value="opt.value">{{ opt.label }}</option></select>'
  },
  AInput: {
    props: ['value', 'placeholder', 'allowClear'],
    emits: ['update:value'],
    template: '<input :value="value" :placeholder="placeholder" @input="$emit(\'update:value\', $event.target.value)" />'
  },
  ATextarea: { template: '<textarea />' }
}

function candidate(id: string, name: string) {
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
    compound: null
  }
}

async function mountPage() {
  const wrapper = mount(Candidates, { global: { stubs } })
  await flushPromises()
  return wrapper
}

describe('Candidates multi-select compare', () => {
  beforeEach(() => {
    localStorage.clear()
    route.params = { projectId: 'p1' }
    route.query = {}
    push.mockReset()
    listCandidatesMock.mockReset()
    listCandidateSetsMock.mockReset()
    listCandidatesMock.mockResolvedValue({
      data: { items: [candidate('c1', 'Candidate A'), candidate('c2', 'Candidate B')], total: 2 }
    })
    listCandidateSetsMock.mockResolvedValue({ data: { items: [], total: 0 } })
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('U31 列表多选后直接跳转对比页，并写入同项目选择状态', async () => {
    const wrapper = await mountPage()
    const compare = wrapper.get('[data-testid="candidates-compare-link"]')
    expect(compare.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="select-two"]').trigger('click')
    expect(wrapper.get('[data-testid="candidates-selected-count"]').text()).toContain('"count":2')
    expect(wrapper.get('[data-testid="candidates-compare-link"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-testid="candidates-compare-link"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      path: '/projects/p1/candidates/compare',
      query: { ids: 'c1,c2' }
    })
    expect(JSON.parse(localStorage.getItem('compounds:compare-selection:p1') ?? '[]')).toEqual([
      'c1',
      'c2'
    ])
  })

  it('U31 勾选超过上限时截断到 MAX_COMPARE_CANDIDATES 并禁用未选行', async () => {
    const wrapper = await mountPage()
    const table = wrapper.findComponent(ATableStub)
    const selection = table.props('rowSelection') as {
      onChange: (keys: string[]) => void
      getCheckboxProps: (record: { id: string }) => { disabled?: boolean }
    }

    selection.onChange(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'])
    await flushPromises()

    expect(wrapper.get('[data-testid="candidates-selected-count"]').text()).toContain('"count":6')
    expect(vi.mocked(message.warning)).toHaveBeenCalledWith('candidates.compare.limitHint')
    expect(JSON.parse(localStorage.getItem('compounds:compare-selection:p1') ?? '[]')).toEqual([
      'c1',
      'c2',
      'c3',
      'c4',
      'c5',
      'c6'
    ])
    const updated = wrapper.findComponent(ATableStub).props('rowSelection') as {
      getCheckboxProps: (record: { id: string }) => { disabled?: boolean }
    }
    expect(updated.getCheckboxProps({ id: 'c7' }).disabled).toBe(true)
    expect(updated.getCheckboxProps({ id: 'c1' }).disabled).toBe(false)
  })

  it('U31 返回列表时恢复同项目下的选中状态', async () => {
    localStorage.setItem('compounds:compare-selection:p1', JSON.stringify(['c1', 'c2']))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="candidates-selected-count"]').text()).toContain('"count":2')
    expect(wrapper.get('[data-testid="candidates-compare-link"]').attributes('disabled')).toBeUndefined()
  })

  it('U31 切换项目时清空旧选择，不跨项目串用', async () => {
    localStorage.setItem('compounds:compare-selection:p1', JSON.stringify(['c1', 'c2']))
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="candidates-selected-count"]').text()).toContain('"count":2')

    route.params = { projectId: 'p2' }
    await flushPromises()

    expect(localStorage.getItem('compounds:compare-selection:p1')).toBeNull()
    expect(wrapper.find('[data-testid="candidates-selected-count"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="candidates-compare-link"]').attributes('disabled')).toBeDefined()
    expect(listCandidatesMock).toHaveBeenLastCalledWith('p2', { page: 1, page_size: 20 })
  })

  it('支持按关键词、来源与得分排序筛选候选分子', async () => {
    listCandidatesMock.mockResolvedValue({
      data: {
        items: [
          { ...candidate('c1', 'Alpha'), source: 'DESIGN', design_score: -6.2 },
          { ...candidate('c2', 'Beta'), source: 'SCREENING', design_score: -9.5 },
          { ...candidate('c3', 'Gamma'), source: 'SCREENING', design_score: -7.1 }
        ],
        total: 3
      }
    })
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="candidates-filter-source"]').setValue('SCREENING')
    await wrapper.get('[data-testid="candidates-filter-sort"]').setValue('score_asc')
    await flushPromises()

    const rows = wrapper.findAll('[data-testid="candidates-table"] .a-table-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('Beta')
    expect(rows[1]!.text()).toContain('Gamma')
    expect(wrapper.get('[data-testid="candidates-filter-summary"]').text()).toContain('"shown":2')

    await wrapper.get('[data-testid="candidates-filter-keyword"]').setValue('beta')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="candidates-table"] .a-table-row')).toHaveLength(1)

    await wrapper.get('[data-testid="candidates-filter-reset"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="candidates-table"] .a-table-row')).toHaveLength(3)
  })

  it('得分排序在 design_score 为空时兜底读取 attrs 中的对接/生成分值', async () => {
    listCandidatesMock.mockResolvedValue({
      data: {
        items: [
          { ...candidate('c1', 'NoScore'), attrs: {} },
          { ...candidate('c2', 'VinaBest'), attrs: { vina_score: '-9.2' } },
          { ...candidate('c3', 'DesignMid'), design_score: -6.5, attrs: {} }
        ],
        total: 3
      }
    })
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="candidates-filter-sort"]').setValue('score_asc')
    await flushPromises()

    const rows = wrapper.findAll('[data-testid="candidates-table"] .a-table-row')
    expect(rows[0]!.text()).toContain('VinaBest')
    expect(rows[1]!.text()).toContain('DesignMid')
    expect(rows[2]!.text()).toContain('NoScore')
  })
})
