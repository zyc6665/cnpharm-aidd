import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import List from './List.vue'

enableAutoUnmount(afterEach)

const routeState = reactive({
  path: '/projects/project-1/targets',
  params: { projectId: 'project-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn()
}))
vi.mock('ant-design-vue', () => ({ message: messageMock }))

const api = vi.hoisted(() => ({
  createTarget: vi.fn(),
  deleteTarget: vi.fn(),
  listTargets: vi.fn(),
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  lookupStructurePreparationTasks: vi.fn(),
  prepareStructure: vi.fn(),
  importStructure: vi.fn()
}))
vi.mock('@/api/targets', () => api)

const stubs = {
  RouterLink: {
    props: ['to'],
    template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
  },
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  AppErrorState: true,
  AppEmptyState: { template: '<div><slot /></div>' },
  SkeletonList: true,
  TargetCreateModal: { name: 'TargetCreateModal', template: '<div />' },
  StructureImportModal: { name: 'StructureImportModal', template: '<div />' },
  AModal: {
    props: ['open', 'title', 'confirmLoading', 'okText', 'okButtonProps', 'cancelText'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="prepare-modal" :data-ok-disabled="String(Boolean(okButtonProps && okButtonProps.disabled))">
      <button type="button" data-testid="prepare-modal-ok" @click="$emit('ok')">{{ okText }}</button>
      <button type="button" data-testid="prepare-modal-cancel" @click="$emit('cancel')">{{ cancelText }}</button>
      <slot />
    </div>`
  },
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  APopconfirm: { template: '<span><slot /></span>' },
  ADropdown: { template: '<div><slot /><slot name="overlay" /></div>' },
  AMenu: { template: '<div><slot /></div>' },
  AMenuItem: { template: '<div><slot /></div>' },
  ATag: { template: '<span><slot /></span>' },
  AAlert: { props: ['message'], template: '<div role="alert">{{ message }}</div>' },
  APagination: true,
  ATable: {
    props: ['columns', 'dataSource', 'expandedRowKeys', 'rowKey'],
    template: `<div class="table-stub">
      <div v-for="record in (dataSource || [])" :key="record[rowKey || 'id']" class="row-stub">
        <template v-for="column in (columns || [])" :key="column.key">
          <div :data-col="column.key">
            <slot name="bodyCell" :column="column" :record="record" />
          </div>
        </template>
        <div v-if="(expandedRowKeys || []).includes(record[rowKey || 'id'])" data-testid="expanded-row">
          <slot name="expandedRowRender" :record="record" />
        </div>
      </div>
    </div>`
  }
}

function structure(id: string) {
  return {
    id,
    protein_id: 'pr-1',
    source_type: 'IMPORTED',
    structure_urn: `file:${id}`,
    structure_file_id: id,
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: `${id}sha`,
    plddt_mean: null,
    plddt_urn: null,
    plddt_file_id: null,
    model: { name: 'boltz-2', version: '1.2' },
    tool: { name: 'import', version: '1.0' },
    task_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }
}

describe('同一页列表与结构准备弹窗共享提交状态 (U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.query = {}
    api.listTargets.mockResolvedValue({
      data: {
        items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }],
        total: 1
      }
    })
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [structure('s-1')] } })
    api.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
  })

  it('展开行提交准备后打开弹窗：在途/已提交都不允许再次提交', async () => {
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const wrapper = mount(List, { global: { stubs } })
    await flushPromises()

    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="tree-prepare-button"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="open-structure-prepare-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="prepare-modal"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)

    resolvePrepare({
      data: { task_id: 'task-shared', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="structure-preparation-status"]')[0]?.attributes('data-status')).toBe(
      'preparing'
    )

    await wrapper.get('[data-testid="prepare-modal-cancel"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
  })

  it('弹窗提交准备后列表展开行同步显示准备中，不能再次提交', async () => {
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const wrapper = mount(List, { global: { stubs } })
    await flushPromises()

    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(true)

    await wrapper.get('[data-testid="open-structure-prepare-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('false')
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()

    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)

    resolvePrepare({
      data: { task_id: 'task-from-dialog', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    const statuses = wrapper.findAll('[data-testid="structure-preparation-status"]')
    expect(statuses.every(status => status.attributes('data-status') === 'preparing')).toBe(true)
    const taskLinks = wrapper.findAll('[data-testid="structure-preparation-task-link"]')
    expect(taskLinks.length).toBeGreaterThan(0)
    expect(taskLinks.every(link => link.attributes('data-to') === '/tasks/task-from-dialog')).toBe(true)

    await wrapper.get('[data-testid="prepare-modal-cancel"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
  })
})
