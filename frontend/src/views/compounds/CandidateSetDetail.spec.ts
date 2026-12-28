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
  props: ['columns', 'dataSource', 'rowKey', 'pagination', 'locale'],
  template: `<div class="a-table">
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
  AModal: { template: '<div><slot /></div>' },
  AForm: PassThrough,
  AFormItem: PassThrough,
  AInput: { template: '<input />' },
  ATextarea: { template: '<textarea />' },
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
            ordinal: 1,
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
})
