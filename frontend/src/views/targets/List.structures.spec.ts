import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import List from './List.vue'

enableAutoUnmount(afterEach)

const replaceMock = vi.fn()
const pushMock = vi.fn()
const routeState = reactive({
  path: '/projects/project-1/targets',
  params: { projectId: 'project-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: replaceMock, push: pushMock })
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
  getStructure: vi.fn(),
  importStructure: vi.fn()
}))
vi.mock('@/api/targets', () => api)

const RouterLinkStub = {
  props: ['to'],
  template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
}

const TargetCreateModalStub = {
  name: 'TargetCreateModal',
  props: ['open', 'projectId', 'prefillProtein'],
  template: `<div data-testid="target-create-stub" :data-open="String(Boolean(open))" :data-prefill="String(Boolean(prefillProtein))" />`
}

const StructurePrepareDialogStub = {
  name: 'StructurePrepareDialog',
  props: ['open', 'projectId'],
  emits: ['update:open', 'create-target'],
  template: `<div data-testid="prepare-dialog-stub" :data-open="String(Boolean(open))" :data-project="projectId" />`
}

const StructureImportModalStub = {
  name: 'StructureImportModal',
  props: ['open', 'proteinId', 'projectId'],
  emits: ['update:open', 'imported', 'completed'],
  template: `<div data-testid="import-modal-stub" :data-open="String(Boolean(open))" :data-protein="proteinId" :data-project="projectId" />`
}

const stubs = {
  RouterLink: RouterLinkStub,
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  AppErrorState: true,
  AppEmptyState: { template: '<div data-testid="empty"><slot /></div>' },
  SkeletonList: true,
  TargetCreateModal: TargetCreateModalStub,
  StructurePrepareDialog: StructurePrepareDialogStub,
  StructureImportModal: StructureImportModalStub,
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  APopconfirm: {
    emits: ['confirm'],
    template: '<span class="popconfirm-stub" @click="$emit(\'confirm\')"><slot /></span>'
  },
  ADropdown: { template: '<div class="dropdown-stub"><slot /><slot name="overlay" /></div>' },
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

function structure(id: string, overrides: Record<string, unknown> = {}) {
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
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides
  }
}

function renderList() {
  return mount(List, { global: { stubs } })
}

function taskRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    status: 'running',
    progress: 30,
    created_at: '2026-01-01T09:00:00Z',
    domain: { kind: 'structure_preparation', structure_id: 's-1' },
    ...overrides
  }
}

describe('靶点列表展开与结构操作 (U15/U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.path = '/projects/project-1/targets'
    routeState.params = { projectId: 'project-1' }
    routeState.query = {}
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          {
            id: 't-1',
            project_id: 'project-1',
            name: 'EGFR',
            target_type: 'PROTEIN',
            created_at: '2026-01-01T00:00:00Z'
          }
        ],
        total: 1
      }
    })
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 300, current_version: 1 }]
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [structure('s-1')] } })
    api.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
    api.getStructure.mockImplementation(async (structureId: string) => ({ data: structure(structureId) }))
    api.prepareStructure.mockResolvedValue({
      data: { task_id: 'task-prep-1', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    api.deleteTarget.mockResolvedValue({ data: { id: 't-1' } })
  })

  it('展开靶点即可查看结构并直接准备，进行中不可重复提交', async () => {
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const wrapper = renderList()
    await flushPromises()
    expect(wrapper.find('[data-testid="expanded-row"]').exists()).toBe(false)

    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()

    expect(api.getTarget).toHaveBeenCalledWith('t-1')
    expect(api.listStructures).toHaveBeenCalledWith('pr-1')
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledWith('project-1', 's-1')
    expect(wrapper.find('[data-testid="expanded-row"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="tree-structure-row"]').text()).toContain('s-1')
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'idle'
    )

    const prepareButton = wrapper.get('[data-testid="tree-prepare-button"]')
    void prepareButton.trigger('click')
    void prepareButton.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(api.prepareStructure).toHaveBeenCalledWith('s-1', {})

    resolvePrepare({
      data: { task_id: 'task-prep-1', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-prep-1'
    )
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(messageMock.success).toHaveBeenCalledWith('targets.prepare.submitted')
  })

  it('状态未知时提示核实并提供查询，重新核实为失败后可重试', async () => {
    api.lookupStructurePreparationTasks
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce({
        tasks: [
          {
            id: 'task-fail',
            status: 'failure',
            error_message: '准备进程退出',
            created_at: '2026-01-01T09:00:00Z',
            domain: { kind: 'structure_preparation', structure_id: 's-1' }
          }
        ],
        truncated: false
      })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(wrapper.get('[data-testid="structure-preparation-hint"]').text()).toContain(
      'targets.prepare.reason.lookup_failed'
    )
    expect(
      wrapper.get('[data-testid="structure-preparation-task-center-link"]').attributes('data-to')
    ).toBe('/tasks?project_id=project-1')
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)

    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain(
      '准备进程退出'
    )
    const retryButton = wrapper.get('[data-testid="tree-prepare-button"]')
    expect(retryButton.text()).toBe('targets.prepare.retrySubmit')
    await retryButton.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledWith('s-1', {})
  })

  it('重新展开时按后端任务记录刷新准备状态，不沿用旧内存状态', async () => {
    api.lookupStructurePreparationTasks
      .mockResolvedValueOnce({
        tasks: [
          {
            id: 'task-run',
            status: 'running',
            progress: 10,
            created_at: '2026-01-01T09:00:00Z',
            domain: { kind: 'structure_preparation', structure_id: 's-1' }
          }
        ],
        truncated: false
      })
      .mockResolvedValueOnce({
        tasks: [
          {
            id: 'task-fail',
            status: 'failure',
            error_message: '刷新后的失败原因',
            created_at: '2026-01-01T09:05:00Z',
            domain: { kind: 'structure_preparation', structure_id: 's-1' }
          }
        ],
        truncated: false
      })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )

    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="expanded-row"]').exists()).toBe(false)
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()

    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain(
      '刷新后的失败原因'
    )
  })

  it('列表顶部刷新会重读展开项的靶点结构与任务记录', async () => {
    api.lookupStructurePreparationTasks
      .mockResolvedValueOnce({
        tasks: [taskRecord({ id: 'task-run', status: 'running' })],
        truncated: false
      })
      .mockResolvedValue({
        tasks: [taskRecord({ id: 'task-fail', status: 'failure', error_message: '刷新后的失败' })],
        truncated: false
      })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )

    await wrapper.get('[data-testid="targets-refresh-button"]').trigger('click')
    await flushPromises()

    expect(api.listTargets).toHaveBeenCalledTimes(2)
    expect(api.getTarget.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain('刷新后的失败')
  })

  it('重新核实重读最新结构字段，任务终态不变也能从未知恢复就绪', async () => {
    api.lookupStructurePreparationTasks.mockResolvedValue({
      tasks: [taskRecord({ id: 'task-success', status: 'success' })],
      truncated: false
    })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )

    api.getStructure.mockResolvedValueOnce({
      data: structure('s-1', { prepared_urn: 'file:prep', prepared_file_id: 'prep' })
    })
    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()

    expect(api.getStructure).toHaveBeenCalledWith('s-1')
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'ready'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-success'
    )
  })

  it('从展开行导入结构并完成后刷新靶点与结构树', async () => {
    api.listStructures.mockResolvedValue({ data: { items: [] } })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="tree-protein-no-structures"]').exists()).toBe(true)

    await wrapper.get('[data-testid="tree-import-structure-button"]').trigger('click')
    const importStub = wrapper.findComponent(StructureImportModalStub)
    expect(importStub.props('open')).toBe(true)
    expect(importStub.props('proteinId')).toBe('pr-1')
    expect(importStub.props('projectId')).toBe('project-1')

    importStub.vm.$emit('completed', 's-new')
    await flushPromises()
    expect(api.listTargets).toHaveBeenCalledTimes(2)
    // treeRefreshToken 变化后展开面板重新加载结构树
    expect(api.getTarget.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('删除收进更多菜单并保持二次确认', async () => {
    const wrapper = renderList()
    await flushPromises()

    expect(wrapper.find('[data-testid="target-name-link"]').attributes('data-to')).toBe(
      '/targets/t-1?project_id=project-1'
    )
    expect(wrapper.find('[data-testid="target-more-button"]').exists()).toBe(true)
    await wrapper.get('[data-testid="target-delete-button"]').trigger('click')
    await flushPromises()
    expect(api.deleteTarget).toHaveBeenCalledTimes(1)
    expect(api.deleteTarget).toHaveBeenCalledWith('t-1')
  })

  it('项目工具区提供结构准备入口，新建靶点回调带预填首条蛋白', async () => {
    const wrapper = renderList()
    await flushPromises()

    const dialogStub = wrapper.findComponent(StructurePrepareDialogStub)
    expect(dialogStub.props('open')).toBe(false)
    await wrapper.get('[data-testid="open-structure-prepare-button"]').trigger('click')
    expect(dialogStub.props('open')).toBe(true)

    dialogStub.vm.$emit('create-target')
    await flushPromises()
    const createStub = wrapper.findComponent(TargetCreateModalStub)
    expect(createStub.props('open')).toBe(true)
    expect(createStub.props('prefillProtein')).toBe(true)
  })

  it('无蛋白时引导到靶点详情的录入蛋白入口', async () => {
    api.getTarget.mockResolvedValue({
      data: { id: 't-1', project_id: 'project-1', name: 'EGFR', proteins: [] }
    })
    const wrapper = renderList()
    await flushPromises()
    await wrapper.get('[data-testid="target-expand-button"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="tree-add-protein-button"]').trigger('click')
    expect(pushMock).toHaveBeenCalledWith(
      '/targets/t-1?addProtein=1&project_id=project-1'
    )
  })
})
