import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, reactive, ref } from 'vue'
import Detail from './Detail.vue'
import { getResult } from '@/api/results'
import { triggerProtectedFileDownload } from '@/utils/protected-file-access'

const mocks = vi.hoisted(() => {
  const state: { task: Record<string, unknown> | null } = { task: null }
  return {
    state,
    tasksStore: {
      get currentTask() {
        return state.task
      },
      detailLoading: false,
      fetchTaskDetail: vi.fn().mockResolvedValue(undefined),
      updateTaskProgress: vi.fn(),
      clearCurrentTask: vi.fn(),
      cancelTask: vi.fn(),
      retryTask: vi.fn(),
      deleteTask: vi.fn()
    },
    userStore: { isAdmin: false },
    router: { push: vi.fn(), replace: vi.fn() }
  }
})

vi.mock('@/stores', () => ({
  useTasksStore: () => mocks.tasksStore,
  useUserStore: () => mocks.userStore
}))

vi.mock('@/composables/useTaskDetailLiveUpdates', () => ({
  useTaskDetailLiveUpdates: () => ({
    logs: ref([]),
    logsTotal: ref(0),
    logsLoading: ref(false),
    fetchLogs: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn()
  })
}))

vi.mock('@/api/results', () => ({ getResult: vi.fn() }))

vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: vi.fn().mockResolvedValue(undefined)
}))

const route = reactive({
  params: { id: 'task-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => mocks.router
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string | number>) =>
      values ? `${key}:${Object.values(values).join('|')}` : key
  })
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  Modal: { confirm: vi.fn() },
  theme: { useToken: () => ({ token: ref({ colorPrimary: '#1677ff', colorSuccess: '#52c41a' }) }) }
}))

const PassthroughStub = defineComponent({
  template: '<div><slot /><slot name="action" /><slot name="extra" /><slot name="icon" /></div>'
})

const CollapseStub = defineComponent({
  template: '<div class="collapse-stub"><slot /></div>'
})

const CollapsePanelStub = defineComponent({
  props: ['header'],
  template:
    '<div class="collapse-panel-stub"><span class="collapse-header">{{ header }}</span><slot /></div>'
})

const RouterLinkStub = defineComponent({
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
})

function mountDetail() {
  return mount(Detail, {
    global: {
      stubs: {
        'router-link': RouterLinkStub,
        'a-breadcrumb': PassthroughStub,
        'a-breadcrumb-item': PassthroughStub,
        'a-button': PassthroughStub,
        'a-space': PassthroughStub,
        'a-tag': PassthroughStub,
        'a-progress': PassthroughStub,
        'a-row': PassthroughStub,
        'a-col': PassthroughStub,
        'a-timeline': PassthroughStub,
        'a-timeline-item': PassthroughStub,
        'a-alert': PassthroughStub,
        'a-collapse': CollapseStub,
        'a-collapse-panel': CollapsePanelStub,
        'a-typography-text': PassthroughStub,
        'a-result': PassthroughStub,
        AppPageHeader: { template: '<div><slot name="actions" /></div>' },
        AppEmptyState: true,
        ProjectWorkspaceNav: true,
        SkeletonDetail: true,
        ResultVisualizationPanel: true,
        TaskLogPreview: true,
        TaskOutputSummary: true,
        TaskParameterTable: true
      }
    }
  })
}

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    name: 'Molecule task',
    status: 'queued',
    created_at: '2026-01-01T08:00:00Z',
    progress: 0,
    progress_message: '',
    tool_slug: 'pocket2mol-pocket-ligand-generation',
    tool: {
      id: 'tool-1',
      name: 'Pocket2Mol',
      slug: 'pocket2mol-pocket-ligand-generation',
      version: '1.0.0',
      description: 'desc',
      run_count: 2
    },
    queue: 'gpu_queue',
    queue_position: 3,
    estimated_wait_seconds: 120,
    ...overrides
  }
}

async function mountWithTask(task: Record<string, unknown>) {
  mocks.state.task = task
  const wrapper = mountDetail()
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.mocked(getResult).mockReset()
  vi.mocked(getResult).mockResolvedValue({ data: { outputs: [] } } as never)
  vi.mocked(triggerProtectedFileDownload).mockClear()
  route.params.id = 'task-1'
  route.query = {}
})

describe('TaskDetail dispatch status card', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.state.task = null
  })

  it('renders one status card without duplicating queue position when wait, queue and reservation coexist', async () => {
    const wrapper = await mountWithTask(
      makeTask({
        resource_wait: {
          category: 'quota',
          scope: 'user',
          dimension: 'gpu',
          retry_count: 2,
          next_attempt_at: '2026-01-01T09:00:00Z',
          reason: 'gpu_unavailable'
        },
        dispatch: {
          queue: 'gpu_queue',
          resource_reservation: {
            status: 'reserved',
            worker_id: 'worker-7',
            release_reason: 'preempted'
          }
        }
      })
    )

    expect(wrapper.findAll('[data-testid="task-dispatch-status-card"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="task-pending-queue"]')).toHaveLength(1)

    const text = wrapper.text()
    expect(text.split('tasks.queue.position').length - 1).toBe(1)
    expect(text.split('tasks.queue.estimatedWait').length - 1).toBe(1)

    expect(wrapper.get('[data-testid="task-dispatch-state"]').text()).toContain(
      'tasks.resourceWait.quotaExceeded'
    )
    expect(wrapper.get('[data-testid="task-dispatch-next-step"]').text()).toBe(
      'tasks.dispatchCard.nextStepWaitResource'
    )

    const techDetails = wrapper.get('[data-testid="task-dispatch-tech-details"]')
    expect(techDetails.text()).toContain('tasks.dispatchCard.techDetails')
    expect(techDetails.text()).toContain('worker-7')
    expect(techDetails.text()).toContain('preempted')
    expect(techDetails.text()).toContain('tasks.queue.queue:gpu_queue')
    expect(techDetails.text()).toContain('tasks.resourceWait.retryCount:2')

    wrapper.unmount()
  })

  it.each([
    {
      name: 'resource wait',
      task: makeTask({
        status: 'queued',
        resource_wait: { category: 'scheduler', retry_count: 1 }
      }),
      expected: 'tasks.dispatchCard.nextStepWaitResource'
    },
    {
      name: 'queued without resource wait',
      task: makeTask({ status: 'queued' }),
      expected: 'tasks.dispatchCard.nextStepQueued'
    },
    {
      name: 'reserved',
      task: makeTask({
        status: 'running',
        dispatch: { queue: 'gpu_queue', resource_reservation: { status: 'reserved', worker_id: 'worker-7' } }
      }),
      expected: 'tasks.dispatchCard.nextStepReserved'
    },
    {
      name: 'active',
      task: makeTask({
        status: 'running',
        dispatch: { queue: 'gpu_queue', resource_reservation: { status: 'claimed', worker_id: 'worker-7' } }
      }),
      expected: 'tasks.dispatchCard.nextStepActive'
    },
    {
      name: 'release error',
      task: makeTask({
        status: 'running',
        dispatch: {
          queue: 'gpu_queue',
          resource_reservation: { status: 'release_failed', worker_id: 'worker-7', release_error: 'boom' }
        }
      }),
      expected: 'tasks.dispatchCard.nextStepReleaseError'
    }
  ])('adapts next-step advice for $name', async ({ task, expected }) => {
    const wrapper = await mountWithTask(task)

    expect(wrapper.get('[data-testid="task-dispatch-next-step"]').text()).toBe(expected)

    wrapper.unmount()
  })
})

describe('TaskDetail 执行状态与产物状态分列 (U22)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.state.task = null
  })

  it('成功但无产物：分列展示产物缺失，并提供日志、输入参数与重新运行入口', async () => {
    const wrapper = await mountWithTask(
      makeTask({
        status: 'success',
        tool_id: 'tool-1',
        project_id: 'project-9',
        output_data: null,
        output_files: [],
      })
    )

    expect(wrapper.get('[data-testid="task-artifact-status"]').text()).toContain(
      'tasks.artifactStatus.missing'
    )
    expect(wrapper.get('[data-testid="task-artifact-status"]').text()).toContain(
      'tasks.artifactStatus.missingHint'
    )
    expect(wrapper.find('[data-testid="task-no-artifact"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="task-no-artifact-view-logs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="task-no-artifact-view-inputs"]').exists()).toBe(true)

    await wrapper.get('[data-testid="task-no-artifact-run-again"]').trigger('click')
    expect(mocks.router.push).toHaveBeenCalledWith({
      path: '/tools/tool-1',
      query: { project_id: 'project-9' },
    })
    wrapper.unmount()
  })

  it('成功且有产物时不显示无产物恢复卡片', async () => {
    const wrapper = await mountWithTask(
      makeTask({
        status: 'success',
        output_files: [{ id: 'file-1', original_name: 'result.csv', size: 10 }],
      })
    )

    expect(wrapper.get('[data-testid="task-artifact-status"]').text()).toContain(
      'tasks.artifactStatus.available'
    )
    expect(wrapper.find('[data-testid="task-no-artifact"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('运行中的任务产物状态为待确认，不显示缺失恢复卡片', async () => {
    const wrapper = await mountWithTask(makeTask({ status: 'running' }))

    expect(wrapper.get('[data-testid="task-artifact-status"]').text()).toContain(
      'tasks.artifactStatus.pending'
    )
    expect(wrapper.find('[data-testid="task-no-artifact"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('刷新后按任务数据恢复所属项目归属并改写网址', async () => {
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )

    expect(mocks.router.replace).toHaveBeenCalledWith('/projects/project-9/tasks/task-1')
    wrapper.unmount()
  })
})

describe('TaskDetail 版本级产物摘要与返回筛选 (U21)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.state.task = null
  })

  const multiOutputs = [
    {
      id: 'artifact-1',
      artifact_type: 'molecule_table',
      semantic_type: 'molecule_table',
      standard_type: 'molecule_table',
      standard_version: '1',
      name: '对接结果',
      version_id: 'version-1',
      version: 2,
      filename: 'docking.csv',
      size_bytes: 2048,
      sha256: 'abc'
    },
    {
      id: 'artifact-2',
      artifact_type: 'binding_pocket',
      semantic_type: 'binding_pocket',
      standard_type: 'binding_pocket',
      standard_version: '1',
      name: 'pocket.pdb',
      version_id: 'version-9',
      version: 1,
      filename: 'pocket.pdb',
      size_bytes: 1024,
      sha256: 'def'
    }
  ]

  it('复用 GET /results/{task_id} outputs[]：多输出逐项提供下载、谱系追溯与结果详情链接', async () => {
    vi.mocked(getResult).mockResolvedValue({ data: { outputs: multiOutputs } } as never)
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )
    await flushPromises()

    expect(getResult).toHaveBeenCalledWith('task-1')
    expect(wrapper.get('[data-testid="task-artifact-outputs-count"]').text()).toContain('2')

    const items = wrapper.findAll('[data-testid="task-artifact-output-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.attributes('data-artifact-id')).toBe('artifact-1')
    expect(items[0]?.attributes('data-version-id')).toBe('version-1')
    expect(items[1]?.attributes('data-version-id')).toBe('version-9')

    expect(items[0]?.get('[data-testid="task-output-download"]').attributes('href')).toBe(
      '/api/v1/artifacts/artifact-1/versions/version-1/download'
    )
    expect(items[0]?.get('[data-testid="task-output-lineage-link"]').attributes('href')).toBe(
      '/projects/project-9/lineage?taskId=task-1&artifactId=artifact-1&versionId=version-1'
    )
    expect(items[1]?.get('[data-testid="task-output-lineage-link"]').attributes('href')).toBe(
      '/projects/project-9/lineage?taskId=task-1&artifactId=artifact-2&versionId=version-9'
    )
    expect(items[0]?.get('[data-testid="task-output-result-link"]').attributes('href')).toBe(
      '/projects/project-9/results/task-1?project_id=project-9&artifactId=artifact-1&versionId=version-1'
    )
    // 有版本级产物时不再显示无产物恢复卡
    expect(wrapper.find('[data-testid="task-no-artifact"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('点击下载该版本调用受保护下载，版本切换可定位不同输出', async () => {
    vi.mocked(getResult).mockResolvedValue({ data: { outputs: multiOutputs } } as never)
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )
    await flushPromises()

    const items = wrapper.findAll('[data-testid="task-artifact-output-item"]')
    await items[1]!.get('[data-testid="task-output-download"]').trigger('click')
    await flushPromises()

    expect(triggerProtectedFileDownload).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/artifact-2/versions/version-9/download',
      filename: 'pocket.pdb'
    })
    wrapper.unmount()
  })

  it('返回任务列表保留 route.query 上的筛选条件', async () => {
    route.query = { view: 'history', type: 'design', q: 'abc' }
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )

    await wrapper.get('[data-testid="task-detail-back"]').trigger('click')

    expect(mocks.router.push).toHaveBeenCalledWith(
      '/projects/project-9/tasks?view=history&type=design&q=abc'
    )
    wrapper.unmount()
  })

  it('返回任务列表优先使用 from 传入的原始筛选路径', async () => {
    route.query = { from: '/projects/project-9/tasks?view=running&q=keep' }
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )

    await wrapper.get('[data-testid="task-detail-back"]').trigger('click')

    expect(mocks.router.push).toHaveBeenCalledWith('/projects/project-9/tasks?view=running&q=keep')
    wrapper.unmount()
  })

  it('从全局任务中心进入有项目归属任务时，URL 补全项目归属并保留 from 与筛选条件', async () => {
    route.query = { from: '/tasks?view=running&q=vina' }
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )

    expect(mocks.router.replace).toHaveBeenCalledWith({
      path: '/projects/project-9/tasks/task-1',
      query: { from: '/tasks?view=running&q=vina' }
    })
    expect(wrapper.get('[data-testid="task-detail-breadcrumb-list"]').attributes('href')).toBe(
      '/tasks?view=running&q=vina'
    )
    expect(wrapper.get('[data-testid="task-detail-breadcrumb-list"]').text()).toBe(
      'tasks.taskWorkspace.allTasks'
    )
    await wrapper.get('[data-testid="task-detail-back"]').trigger('click')
    expect(mocks.router.push).toHaveBeenCalledWith('/tasks?view=running&q=vina')
    wrapper.unmount()
  })

  it('查看结果时把当前筛选条件一并带过去', async () => {
    route.query = { view: 'history', type: 'design' }
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', project_id: 'project-9' })
    )

    await wrapper.get('[data-testid="task-detail-view-result"]').trigger('click')

    expect(mocks.router.push).toHaveBeenCalledWith({
      path: '/projects/project-9/tasks/task-1/result',
      query: {
        view: 'history',
        type: 'design',
        from: '/projects/project-9/tasks?view=history&type=design'
      }
    })
    wrapper.unmount()
  })

  it('结果接口无 outputs 且任务无其他产物时保留 U22 无产物恢复卡', async () => {
    const wrapper = await mountWithTask(
      makeTask({ status: 'success', tool_id: 'tool-1', project_id: 'project-9' })
    )
    await flushPromises()

    expect(wrapper.get('[data-testid="task-artifact-status"]').text()).toContain(
      'tasks.artifactStatus.missing'
    )
    expect(wrapper.find('[data-testid="task-no-artifact"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="task-artifact-outputs"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
