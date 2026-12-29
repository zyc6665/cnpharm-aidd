import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import i18n from '@/locales'

enableAutoUnmount(afterEach)

const push = vi.fn()
const route = reactive({ params: { id: 't1' } as Record<string, string>, query: {} as Record<string, unknown> })
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push }),
}))
vi.mock('@/api/tasks', () => ({ getTaskDetail: vi.fn() }))
vi.mock('@/api/results', () => ({ getResult: vi.fn() }))
vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: vi.fn().mockResolvedValue(undefined)
}))

import { getTaskDetail } from '@/api/tasks'
import { getResult } from '@/api/results'
import { triggerProtectedFileDownload } from '@/utils/protected-file-access'
import Result from './Result.vue'

const stubs = {
  SkeletonList: { template: '<div data-testid="stub-skeleton" />' },
  AppInlineError: { template: '<div data-testid="stub-error" />' },
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  TaskContextBar: { template: '<div data-testid="stub-context" />' },
  StructureTaskResult: { template: '<div data-testid="stub-structure" />' },
  PocketTaskResult: { template: '<div data-testid="stub-pocket" />' },
  GenericTaskResult: { template: '<div data-testid="stub-generic" />' },
  GenerationResults: { template: '<div data-testid="stub-generation" />' },
  PropertyPredictResult: { template: '<div data-testid="stub-predict" />' },
  ScreenResult: { template: '<div data-testid="stub-screening" />' },
  MdResult: { template: '<div data-testid="stub-md" />' },
  FreeEnergyResult: { template: '<div data-testid="stub-free-energy" />' },
  'a-card': { template: '<div><slot /></div>' },
  'a-result': {
    props: ['title', 'subTitle'],
    template: '<div class="a-result-stub"><span>{{ title }}</span><slot /><slot name="extra" /></div>',
  },
  'a-progress': { template: '<div data-testid="stub-progress" />' },
  RouterLink: {
    props: ['to'],
    template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
  }
}

function mockTask(overrides: Record<string, unknown>) {
  vi.mocked(getTaskDetail).mockResolvedValue({
    data: {
      id: 't1',
      status: 'success',
      progress: 100,
      tool_slug: 'boltz2-structure-prediction',
      outputs: null,
      ...overrides,
    },
  } as never)
}

async function mountResult() {
  const wrapper = mount(Result, { global: { plugins: [i18n], stubs } })
  await new Promise(r => setTimeout(r))
  await flushPromises()
  return wrapper
}

describe('task result dispatcher', () => {
  beforeEach(() => {
    push.mockReset()
    route.params.id = 't1'
    route.params.projectId = ''
    route.query = {}
    vi.mocked(getTaskDetail).mockReset()
    vi.mocked(getResult).mockReset()
    vi.mocked(getResult).mockResolvedValue({ data: { outputs: [] } } as never)
    vi.mocked(triggerProtectedFileDownload).mockClear()
  })

  it('renders the structure result view for a structure task', async () => {
    mockTask({})
    const wrapper = await mountResult()
    expect(wrapper.find('[data-testid="stub-structure"]').exists()).toBe(true)
  })

  it('renders the pocket result view for a pocket task', async () => {
    mockTask({ tool_slug: 'lvpocket-pocket-prediction' })
    const wrapper = await mountResult()
    expect(wrapper.find('[data-testid="stub-pocket"]').exists()).toBe(true)
  })

  it('falls back to the generic result view for unknown tools', async () => {
    mockTask({ tool_slug: 'some-unknown-tool' })
    const wrapper = await mountResult()
    expect(wrapper.find('[data-testid="stub-generic"]').exists()).toBe(true)
  })

  it('shows running progress instead of a result view while the task is active', async () => {
    mockTask({ status: 'running', progress: 42, tool_slug: 'boltz2-structure-prediction' })
    const wrapper = await mountResult()
    expect(wrapper.text()).toContain('任务正在运行')
    expect(wrapper.find('[data-testid="stub-structure"]').exists()).toBe(false)
  })

  it('reloads task data when route task id changes while the view instance is reused', async () => {
    vi.mocked(getTaskDetail).mockImplementation(async (id: string) => ({
      data: {
        id,
        status: 'success',
        progress: 100,
        tool_slug: id === 't2' ? 'lvpocket-pocket-prediction' : 'boltz2-structure-prediction',
        outputs: null,
      },
    }) as never)

    const wrapper = await mountResult()
    expect(getTaskDetail).toHaveBeenCalledWith('t1', { silent: true })
    expect(wrapper.find('[data-testid="stub-structure"]').exists()).toBe(true)

    route.params.id = 't2'
    await flushPromises()

    expect(getTaskDetail).toHaveBeenCalledWith('t2', { silent: true })
    expect(wrapper.find('[data-testid="stub-structure"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-pocket"]').exists()).toBe(true)
  })
})

describe('task result 版本级产物摘要与返回筛选 (U21)', () => {
  const outputs = [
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

  beforeEach(() => {
    push.mockReset()
    route.params.id = 't1'
    route.params.projectId = ''
    route.query = {}
    vi.mocked(getTaskDetail).mockReset()
    vi.mocked(getResult).mockReset()
    vi.mocked(getResult).mockResolvedValue({ data: { outputs: [] } } as never)
    vi.mocked(triggerProtectedFileDownload).mockClear()
  })

  it('展示 outputs[] 版本级产物摘要并给出下载、谱系追溯与结果详情链接', async () => {
    vi.mocked(getResult).mockResolvedValue({ data: { outputs } } as never)
    mockTask({ project_id: 'project-1' })
    const wrapper = await mountResult()

    expect(getResult).toHaveBeenCalledWith('t1')
    expect(wrapper.get('[data-testid="task-artifact-outputs-count"]').text()).toContain('2')
    const items = wrapper.findAll('[data-testid="task-artifact-output-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.get('[data-testid="task-output-download"]').attributes('href')).toBe(
      '/api/v1/artifacts/artifact-1/versions/version-1/download'
    )
    expect(items[0]?.get('[data-testid="task-output-lineage-link"]').attributes('href')).toBe(
      '/projects/project-1/lineage?taskId=t1&artifactId=artifact-1&versionId=version-1'
    )
    expect(items[1]?.get('[data-testid="task-output-result-link"]').attributes('href')).toBe(
      '/projects/project-1/results/t1?project_id=project-1&artifactId=artifact-2&versionId=version-9'
    )
    wrapper.unmount()
  })

  it('下载指定版本调用受保护下载', async () => {
    vi.mocked(getResult).mockResolvedValue({ data: { outputs } } as never)
    mockTask({ project_id: 'project-1' })
    const wrapper = await mountResult()

    await wrapper.findAll('[data-testid="task-artifact-output-item"]')[1]!
      .get('[data-testid="task-output-download"]')
      .trigger('click')
    await flushPromises()

    expect(triggerProtectedFileDownload).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/artifact-2/versions/version-9/download',
      filename: 'pocket.pdb'
    })
    wrapper.unmount()
  })

  it('缺输出时明确提示并保留回任务详情入口', async () => {
    mockTask({ project_id: 'project-1' })
    const wrapper = await mountResult()

    expect(wrapper.get('[data-testid="task-artifact-outputs-empty"]').text()).toContain(
      '该任务没有可定位的产物版本'
    )
    expect(wrapper.get('[data-testid="task-output-empty-detail-link"]').attributes('href')).toBe(
      '/projects/project-1/tasks/t1'
    )
    wrapper.unmount()
  })

  it('返回任务列表保留 route.query 筛选条件与 from', async () => {
    route.query = { view: 'history', type: 'design' }
    mockTask({ project_id: 'project-1' })
    const wrapper = await mountResult()

    await wrapper.get('[data-testid="task-result-back-list"]').trigger('click')
    expect(push).toHaveBeenLastCalledWith('/projects/project-1/tasks?view=history&type=design')

    route.query = { from: '/projects/project-1/tasks?view=running&q=keep' }
    const wrapper2 = await mountResult()
    await wrapper2.get('[data-testid="task-result-back-list"]').trigger('click')
    expect(push).toHaveBeenLastCalledWith('/projects/project-1/tasks?view=running&q=keep')
    wrapper.unmount()
    wrapper2.unmount()
  })

  it('运行中的任务不请求产物摘要也不展示产物区块', async () => {
    mockTask({ status: 'running', progress: 42, project_id: 'project-1' })
    const wrapper = await mountResult()

    expect(getResult).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="task-result-outputs-section"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
