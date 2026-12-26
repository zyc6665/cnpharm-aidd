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
  deleteTarget: vi.fn()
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

const stubs = {
  RouterLink: { props: ['to'], template: '<a><slot /></a>' },
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  AppErrorState: true,
  AppEmptyState: { template: '<div data-testid="empty"><slot /></div>' },
  SkeletonList: true,
  TargetCreateModal: TargetCreateModalStub,
  AButton: { template: '<button type="button"><slot /></button>' },
  APopconfirm: { template: '<span><slot /></span>' },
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

function stubState(wrapper: ReturnType<typeof renderList>) {
  const el = wrapper.get('[data-testid="target-create-stub"]')
  return {
    open: el.attributes('data-open'),
    prefill: el.attributes('data-prefill'),
    projectId: el.attributes('data-project')
  }
}

describe('靶点列表的快捷录入入口 (U12)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.path = '/projects/project-1/targets'
    routeState.params = { projectId: 'project-1' }
    routeState.query = { prepare: '1' }
    apiMocks.listTargets.mockResolvedValue({ data: { items: [], total: 0 } })
  })

  it('接收 ?prepare=1：预填首条蛋白并打开表单，同时消费隐藏查询参数', async () => {
    const wrapper = renderList()
    await flushPromises()

    expect(stubState(wrapper)).toEqual({ open: 'true', prefill: 'true', projectId: 'project-1' })
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/projects/project-1/targets',
      query: {}
    })
  })

  it('取消后仍可继续从列表添加，且不会重复消费 prepare', async () => {
    const wrapper = renderList()
    await flushPromises()
    expect(replaceMock).toHaveBeenCalledTimes(1)

    wrapper.findComponent(TargetCreateModalStub).vm.$emit('update:open', false)
    await flushPromises()
    expect(stubState(wrapper).open).toBe('false')

    await wrapper.get('[data-testid="create-target-with-protein-button"]').trigger('click')
    await flushPromises()
    expect(stubState(wrapper)).toEqual({ open: 'true', prefill: 'true', projectId: 'project-1' })

    wrapper.findComponent(TargetCreateModalStub).vm.$emit('update:open', false)
    await flushPromises()
    await wrapper.get('[data-testid="create-target-button"]').trigger('click')
    await flushPromises()
    expect(stubState(wrapper)).toEqual({ open: 'true', prefill: 'false', projectId: 'project-1' })
    expect(replaceMock).toHaveBeenCalledTimes(1)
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

  it('没有 prepare 参数时不自动弹出表单', async () => {
    routeState.query = {}
    const wrapper = renderList()
    await flushPromises()
    expect(stubState(wrapper).open).toBe('false')
    expect(stubState(wrapper).prefill).toBe('false')
    expect(replaceMock).not.toHaveBeenCalled()
  })
})
