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
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

const apiMocks = vi.hoisted(() => ({
  createTarget: vi.fn(),
  listTargets: vi.fn(),
  deleteTarget: vi.fn(),
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  lookupStructurePreparationTasks: vi.fn(),
  prepareStructure: vi.fn()
}))
vi.mock('@/api/targets', () => apiMocks)

const TargetCreateModalStub = {
  name: 'TargetCreateModal',
  props: ['open', 'projectId', 'prefillProtein'],
  emits: ['update:open', 'target-created', 'created'],
  template: `<div
    data-testid="target-create-stub"
    :data-open="String(Boolean(open))"
    :data-prefill="String(Boolean(prefillProtein))"
    :data-project="projectId"
  />`
}

const StructurePrepareDialogStub = {
  name: 'StructurePrepareDialog',
  props: ['open', 'projectId'],
  emits: ['update:open', 'create-target'],
  template: `<div
    data-testid="prepare-dialog-stub"
    :data-open="String(Boolean(open))"
    :data-project="projectId"
  />`
}

const StructureImportModalStub = {
  name: 'StructureImportModal',
  props: ['open', 'proteinId', 'projectId'],
  emits: ['update:open', 'imported', 'completed'],
  template: `<div data-testid="import-modal-stub" :data-open="String(Boolean(open))" />`
}

const stubs = {
  RouterLink: { props: ['to'], template: '<a><slot /></a>' },
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  AppErrorState: true,
  AppEmptyState: { template: '<div data-testid="empty"><slot /></div>' },
  SkeletonList: true,
  TargetCreateModal: TargetCreateModalStub,
  StructurePrepareDialog: StructurePrepareDialogStub,
  StructureImportModal: StructureImportModalStub,
  AButton: { template: '<button type="button"><slot /></button>' },
  APopconfirm: { template: '<span><slot /></span>' },
  ADropdown: { template: '<div><slot /><slot name="overlay" /></div>' },
  AMenu: { template: '<div><slot /></div>' },
  AMenuItem: { template: '<div><slot /></div>' },
  ATag: { template: '<span><slot /></span>' },
  APagination: true,
  ATable: {
    props: ['dataSource', 'columns'],
    template: '<div class="table-stub"><div v-for="record in (dataSource || [])" :key="record.id">{{ record.name }}</div></div>'
  }
}

function renderList() {
  return mount(List, { global: { stubs } })
}

function createState(wrapper: ReturnType<typeof renderList>) {
  const el = wrapper.get('[data-testid="target-create-stub"]')
  return {
    open: el.attributes('data-open'),
    prefill: el.attributes('data-prefill'),
    projectId: el.attributes('data-project')
  }
}

function prepareState(wrapper: ReturnType<typeof renderList>) {
  const el = wrapper.get('[data-testid="prepare-dialog-stub"]')
  return {
    open: el.attributes('data-open'),
    projectId: el.attributes('data-project')
  }
}

describe('靶点列表快捷参数分工 (U12/U15)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.path = '/projects/project-1/targets'
    routeState.params = { projectId: 'project-1' }
    routeState.query = {}
    apiMocks.listTargets.mockResolvedValue({ data: { items: [], total: 0 } })
  })

  it('?prepare=1 打开结构准备选择对话框，不打开新建靶点弹窗，并消费参数', async () => {
    routeState.query = { prepare: '1', foo: 'bar' }
    const wrapper = renderList()
    await flushPromises()

    expect(prepareState(wrapper)).toEqual({ open: 'true', projectId: 'project-1' })
    expect(createState(wrapper)).toEqual({
      open: 'false',
      prefill: 'false',
      projectId: 'project-1'
    })
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/projects/project-1/targets',
      query: { foo: 'bar' }
    })
  })

  it('?create=with-protein 打开含首条蛋白的新建靶点弹窗，不打开结构准备对话框', async () => {
    routeState.query = { create: 'with-protein', keep: '1' }
    const wrapper = renderList()
    await flushPromises()

    expect(createState(wrapper)).toEqual({
      open: 'true',
      prefill: 'true',
      projectId: 'project-1'
    })
    expect(prepareState(wrapper)).toEqual({ open: 'false', projectId: 'project-1' })
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/projects/project-1/targets',
      query: { keep: '1' }
    })
  })

  it('取消后仍可从页面入口继续，且不会重复消费查询参数', async () => {
    routeState.query = { prepare: '1' }
    const wrapper = renderList()
    await flushPromises()
    expect(replaceMock).toHaveBeenCalledTimes(1)

    wrapper.findComponent(StructurePrepareDialogStub).vm.$emit('update:open', false)
    await flushPromises()
    expect(prepareState(wrapper).open).toBe('false')

    await wrapper.get('[data-testid="open-structure-prepare-button"]').trigger('click')
    expect(prepareState(wrapper).open).toBe('true')

    wrapper.findComponent(StructurePrepareDialogStub).vm.$emit('update:open', false)
    await flushPromises()
    expect(createState(wrapper).open).toBe('false')
    await wrapper.get('[data-testid="create-target-with-protein-button"]').trigger('click')
    expect(createState(wrapper)).toEqual({
      open: 'true',
      prefill: 'true',
      projectId: 'project-1'
    })
    expect(replaceMock).toHaveBeenCalledTimes(1)
  })

  it('没有快捷参数时不自动弹出任何对话框', async () => {
    const wrapper = renderList()
    await flushPromises()
    expect(prepareState(wrapper).open).toBe('false')
    expect(createState(wrapper).open).toBe('false')
    expect(replaceMock).not.toHaveBeenCalled()
  })

  it('靶点已创建时先刷新列表；最终创建完成跳转详情并带项目归属', async () => {
    const wrapper = renderList()
    await flushPromises()
    expect(apiMocks.listTargets).toHaveBeenCalledTimes(1)

    const target = { id: 't-new', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }
    wrapper.findComponent(TargetCreateModalStub).vm.$emit('target-created', target)
    await flushPromises()
    expect(apiMocks.listTargets).toHaveBeenCalledTimes(2)

    wrapper.findComponent(TargetCreateModalStub).vm.$emit('created', target, { id: 'pr-new' })
    await flushPromises()
    expect(pushMock).toHaveBeenCalledWith({
      name: 'TargetDetail',
      params: { targetId: 't-new' },
      query: { project_id: 'project-1' }
    })
  })
})
