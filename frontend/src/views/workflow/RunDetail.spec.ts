import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import RunDetail from './RunDetail.vue'

const routerPush = vi.fn()
const copyMock = vi.fn()
const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))
const state = vi.hoisted(() => ({
  run: null as Record<string, unknown> | null,
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { runId: 'run-1234567890-long-id' } }),
  useRouter: () => ({ push: routerPush }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('ant-design-vue', () => ({
  message: messageMock,
}))

vi.mock('@/stores', () => ({
  useWorkflowStore: () => ({
    get activeWorkflowRun() {
      return state.run
    },
    isLoadingWorkflowRun: false,
    isSyncingWorkflowRun: false,
    isCancelingWorkflowRun: false,
    retryingWorkflowRunNodeId: '',
    loadWorkflowRun: vi.fn().mockResolvedValue(undefined),
    syncActiveWorkflowRun: vi.fn().mockResolvedValue(undefined),
    cancelActiveWorkflowRun: vi.fn().mockResolvedValue(undefined),
    retryWorkflowRunNode: vi.fn().mockResolvedValue(undefined),
    clearActiveWorkflowRun: vi.fn(),
  }),
}))

vi.mock('@/workflow/workflow-runs', () => ({
  isWorkflowRunTerminal: () => true,
}))

const AppPageHeaderStub = defineComponent({
  props: ['title', 'subtitle'],
  template: `
    <header>
      <h1>{{ title }}</h1>
      <p class="subtitle">{{ subtitle }}</p>
      <slot name="actions" />
    </header>
  `,
})

const ProjectNavStub = defineComponent({
  props: ['projectId'],
  template: '<div class="project-nav" :data-project-id="projectId" />',
})

const stubs = {
  AppPageHeader: AppPageHeaderStub,
  AppEmptyState: { template: '<div />' },
  ProjectWorkspaceNav: ProjectNavStub,
  WorkflowRunStatusPanel: { template: '<div class="run-panel" />' },
  ResultDisclaimer: true,
  'a-space': { template: '<div><slot /></div>' },
  'a-button': { template: '<button type="button"><slot /></button>' },
  'a-skeleton': true,
}

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: 'run-1234567890-long-id',
    name: '筛选流程',
    status: 'success',
    project_id: 'project-1',
    ...overrides,
  }
}

function mountPage() {
  return mount(RunDetail, { global: { stubs } })
}

describe('Workflow RunDetail (U22)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.run = makeRun()
    copyMock.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copyMock },
      configurable: true,
    })
  })

  it('长 Run ID 降级为次要可复制信息，不再占据主副标题', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('.subtitle').text()).not.toContain('Run ID')
    expect(wrapper.get('[data-testid="run-id-row"]').text()).toContain('run-1234567890-long-id')

    await wrapper.get('[data-testid="run-id-copy"]').trigger('click')
    await flushPromises()
    expect(copyMock).toHaveBeenCalledWith('run-1234567890-long-id')
    expect(messageMock.success).toHaveBeenCalledWith('workflow.runDetail.runIdCopied')
  })

  it('提供明确的返回所属项目工作流入口并展示项目导航', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('.project-nav').attributes('data-project-id')).toBe('project-1')
    const backButton = wrapper.findAll('button').find(button => button.text() === 'workflow.runDetail.backToProject')
    expect(backButton).toBeTruthy()
    await backButton!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      name: 'ProjectWorkflow',
      params: { projectId: 'project-1' },
    })
  })

  it('任务不属于项目时返回工作流列表', async () => {
    state.run = makeRun({ project_id: null })
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('.project-nav').exists()).toBe(false)
    const backButton = wrapper.findAll('button').find(button => button.text() === 'workflow.runDetail.backToList')
    expect(backButton).toBeTruthy()
    await backButton!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith({ name: 'Workflow' })
  })

  it('复制失败时给出明确错误提示', async () => {
    copyMock.mockRejectedValueOnce(new Error('denied'))
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.get('[data-testid="run-id-copy"]').trigger('click')
    await flushPromises()
    expect(messageMock.error).toHaveBeenCalledWith('workflow.runDetail.runIdCopyFailed')
  })
})
