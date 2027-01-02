import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const route = reactive({ params: { setId: 'set-1' } as Record<string, string>, query: {} as Record<string, string> })

const getCandidateSetMock = vi.fn()
const listCandidateSetItemsMock = vi.fn()
const removeCandidateSetItemMock = vi.fn()
const listCandidatesMock = vi.fn()
const addCandidateSetItemsMock = vi.fn()
const updateCandidateSetMock = vi.fn()
const exportCandidateSetMock = vi.fn()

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

const createProjectDecisionMock = vi.fn()

vi.mock('@/api/decisions', () => ({
  createProjectDecision: (...args: unknown[]) => createProjectDecisionMock(...args)
}))

vi.mock('@/api/compounds', () => ({
  getCandidateSet: (...args: unknown[]) => getCandidateSetMock(...args),
  listCandidateSetItems: (...args: unknown[]) => listCandidateSetItemsMock(...args),
  removeCandidateSetItem: (...args: unknown[]) => removeCandidateSetItemMock(...args),
  listCandidates: (...args: unknown[]) => listCandidatesMock(...args),
  addCandidateSetItems: (...args: unknown[]) => addCandidateSetItemsMock(...args),
  updateCandidateSet: (...args: unknown[]) => updateCandidateSetMock(...args),
  exportCandidateSet: (...args: unknown[]) => exportCandidateSetMock(...args)
}))

import CandidateSetDetail from './CandidateSetDetail.vue'

const PassThrough = { template: '<div><slot /></div>' }

const ATableStub = {
  props: ['columns', 'dataSource', 'rowSelection', 'rowKey', 'pagination', 'locale'],
  template: `<div class="a-table">
    <button v-if="rowSelection" data-testid="select-first-item" @click="rowSelection.onChange(dataSource.map(r => r.id))">select</button>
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
  AppBackLink: true,
  ProjectWorkspaceNav: true,
  SkeletonDetail: true,
  AAlert: PassThrough,
  ADescriptions: PassThrough,
  ADescriptionsItem: PassThrough,
  ASpace: PassThrough,
  AButton: {
    inheritAttrs: false,
    props: ['disabled', 'loading', 'type', 'size'],
    template: '<button v-bind="$attrs"><slot /></button>'
  },
  APopconfirm: {
    emits: ['confirm', 'cancel'],
    template:
      '<div class="a-popconfirm"><slot /><button data-testid="popconfirm-confirm" @click="$emit(\'confirm\')">ok</button><button data-testid="popconfirm-cancel" @click="$emit(\'cancel\')">cancel</button></div>'
  },
  APagination: true,
  AModal: {
    props: ['open'],
    emits: ['ok'],
    template: '<div v-if="open" v-bind="$attrs"><slot /><button data-testid="modal-ok" @click="$emit(\'ok\')">ok</button></div>'
  },
  AForm: PassThrough,
  AFormItem: PassThrough,
  AInput: { template: '<input />' },
  ATextarea: {
    props: ['value'],
    emits: ['update:value'],
    template: '<textarea :value="value" @input="$emit(\'update:value\', $event.target.value)" />'
  },
  ARadioGroup: PassThrough,
  ARadioButton: PassThrough,
  ASelect: true
}

describe('CandidateSetDetail removal confirmation and provenance', () => {
  beforeEach(() => {
    route.params = { setId: 'set-1' }
    route.query = {}
    getCandidateSetMock.mockReset()
    listCandidateSetItemsMock.mockReset()
    removeCandidateSetItemMock.mockReset()
    getCandidateSetMock.mockResolvedValue({
      data: {
        id: 'set-1',
        project_id: 'p1',
        name: '活性候选集',
        description: null,
        item_count: 1,
        source_task_id: null,
        version: 1,
        is_archived: false,
        created_at: '2026-10-01T00:00:00',
        updated_at: '2026-10-01T00:00:00'
      }
    })
    listCandidateSetItemsMock.mockResolvedValue({
      data: {
        items: [
          {
            id: 'item-1',
            set_id: 'set-1',
            candidate_id: 'c1',
            ordinal: 0,
            snapshot_score: null,
            candidate: { id: 'c1', name: '候选 A', code: null, peptide_sequence: null },
            location: 'compound'
          }
        ],
        total: 1
      }
    })
    removeCandidateSetItemMock.mockResolvedValue({ data: {} })
  })

  it('U31 移除成员需要二次确认，确认前不调用接口，并携带候选集上下文跳转详情', async () => {
    const wrapper = mount(CandidateSetDetail, { global: { stubs } })
    await flushPromises()

    const link = wrapper.get('.router-link[href*="/candidates/c1"]')
    expect(link.attributes('href')).toContain('set_id=set-1')
    expect(link.attributes('href')).toContain('set_name=')

    const removeButton = wrapper.get('[data-testid="set-remove-item"]')
    expect(removeButton.classes()).not.toContain('ant-btn-dangerous')
    await wrapper.get('[data-testid="popconfirm-cancel"]').trigger('click')
    expect(removeCandidateSetItemMock).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="popconfirm-confirm"]').trigger('click')
    await flushPromises()
    expect(removeCandidateSetItemMock).toHaveBeenCalledWith('set-1', 'item-1')
  })

  it('勾选成员后可直接记录推进决策并写入候选集与评分快照', async () => {
    createProjectDecisionMock.mockResolvedValue({ data: { id: 'dec-1' } })
    const wrapper = mount(CandidateSetDetail, { global: { stubs } })
    await flushPromises()

    await wrapper.get('[data-testid="select-first-item"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="set-decision-open"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="set-decision-reason"]').setValue('结合能优且无毒性警报')
    await wrapper.get('[data-testid="set-decision-modal"] [data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(createProjectDecisionMock).toHaveBeenCalledWith('p1', {
      decision_point: 'DP3',
      subject_type: 'CANDIDATE_SET',
      subject_id: 'set-1',
      selected_ids: ['c1'],
      excluded_ids: [],
      basis_task_ids: [],
      basis_metrics: {
        set_version: 1,
        set_name: '活性候选集',
        decision_point_label: 'decisions.points.DP3'
      },
      reason: '结合能优且无毒性警报',
      snapshot: [{ candidate_id: 'c1', score: null, rank: 1 }]
    })
    expect(listCandidateSetItemsMock).toHaveBeenCalledTimes(2)
  })

  it('提供送去虚拟筛选、送去性质预测和选中对比的下游接力入口', async () => {
    listCandidateSetItemsMock.mockResolvedValue({
      data: {
        items: [
          {
            id: 'item-1',
            set_id: 'set-1',
            candidate_id: 'c1',
            ordinal: 0,
            snapshot_score: null,
            candidate: { id: 'c1', name: '候选 A', code: null, peptide_sequence: null },
            location: 'compound'
          },
          {
            id: 'item-2',
            set_id: 'set-1',
            candidate_id: 'c2',
            ordinal: 1,
            snapshot_score: null,
            candidate: { id: 'c2', name: '候选 B', code: null, peptide_sequence: null },
            location: 'compound'
          }
        ],
        total: 2
      }
    })
    getCandidateSetMock.mockResolvedValue({
      data: {
        id: 'set-1',
        project_id: 'p1',
        name: '活性候选集',
        description: null,
        item_count: 2,
        source_task_id: null,
        version: 1,
        is_archived: false,
        created_at: '2026-10-01T00:00:00',
        updated_at: '2026-10-01T00:00:00'
      }
    })

    const wrapper = mount(CandidateSetDetail, { global: { stubs } })
    await flushPromises()

    expect(wrapper.get('[data-testid="set-send-screening"]').attributes('href')).toBe(
      '/screen?project_id=p1&candidate_set_id=set-1'
    )
    expect(wrapper.get('[data-testid="set-send-predict"]').attributes('href')).toBe(
      '/predict?project_id=p1&candidate_set_id=set-1'
    )

    expect(wrapper.find('[data-testid="set-compare-selected"]').exists()).toBe(false)
    await wrapper.get('[data-testid="select-first-item"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="set-compare-selected"]').attributes('href')).toBe(
      '/projects/p1/candidates/compare?ids=c1%2Cc2'
    )
  })
})
