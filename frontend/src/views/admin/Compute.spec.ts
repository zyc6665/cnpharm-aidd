import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Compute from './Compute.vue'
import { getGpuSlotOverview, getK8sComputeOverview, listGpuAllocations } from '@/api/gpu'
import i18n from '@/locales'

vi.mock('@/api/gpu', () => ({
  getGpuSlotOverview: vi.fn(),
  getK8sComputeOverview: vi.fn(),
  listGpuAllocations: vi.fn(),
}))

const slotStub = { template: '<div><slot /><slot name="actions" /></div>' }

const ACollapse = {
  name: 'ACollapse',
  template: '<div class="stub-collapse"><slot /></div>',
}

const ACollapsePanel = {
  name: 'ACollapsePanel',
  props: ['header'],
  template: '<section class="stub-collapse-panel"><h4>{{ header }}</h4><slot /></section>',
}

const stubs = {
  AppPageHeader: slotStub,
  SkeletonList: { template: '<div class="stub-skeleton" />' },
  AButton: { template: '<button><slot /></button>' },
  AAlert: {
    props: ['message', 'description', 'type'],
    template: '<div class="stub-alert" :data-type="type">{{ message }} {{ description }}</div>',
  },
  ARow: slotStub,
  ACol: slotStub,
  ACard: {
    props: ['title', 'loading'],
    template: '<section class="stub-card"><h4>{{ title }}</h4><slot /></section>',
  },
  AStatistic: { props: ['title', 'value'], template: '<div>{{ title }} {{ value }}</div>' },
  ATable: { props: ['columns', 'dataSource'], template: '<div />' },
  ATag: slotStub,
  ABadge: { props: ['text'], template: '<span>{{ text }}</span>' },
  ASpin: slotStub,
  ACollapse,
  ACollapsePanel,
  ReloadOutlined: { template: '<i />' },
}

const overviewUnconfigured = {
  data: { schemaVersion: '1', configured: false, nodeCount: 0, slotCount: 0, schedulableSlotCount: 0, nodes: [] },
}

const k8sIdle = {
  configured: true,
  nodeCount: 1,
  gpuCapacity: 8,
  gpuAllocatable: 8,
  gpuAllocated: 0,
  runningPods: 0,
  runningJobs: 0,
  nodes: [],
  pods: [],
}

async function mountCompute() {
  const wrapper = mount(Compute, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台算力页三态与折叠明细（U34）', () => {
  beforeEach(() => {
    vi.mocked(getK8sComputeOverview).mockReset()
    vi.mocked(getGpuSlotOverview).mockReset()
    vi.mocked(listGpuAllocations).mockReset()
    vi.mocked(getGpuSlotOverview).mockResolvedValue(overviewUnconfigured as never)
    vi.mocked(listGpuAllocations).mockResolvedValue({ code: 200, message: 'ok', data: [] } as never)
  })

  it('读取失败时展示错误态与重试入口', async () => {
    vi.mocked(getK8sComputeOverview).mockRejectedValue(new Error('k8s unavailable'))
    const wrapper = await mountCompute()

    const error = wrapper.find('[data-testid="compute-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('K8s 算力信息加载失败')

    await error.find('button').trigger('click')
    await flushPromises()
    expect(getK8sComputeOverview).toHaveBeenCalledTimes(2)
  })

  it('K8s 未接入且卡位接口失败时展示错误态，不误判为未接入集群', async () => {
    vi.mocked(getK8sComputeOverview).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { configured: false },
    } as never)
    vi.mocked(getGpuSlotOverview).mockRejectedValue(new Error('slots api down'))

    const wrapper = await mountCompute()
    const error = wrapper.find('[data-testid="compute-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('slots api down')
    expect(wrapper.find('[data-testid="compute-unconfigured"]').exists()).toBe(false)

    await error.find('button').trigger('click')
    await flushPromises()
    expect(getK8sComputeOverview).toHaveBeenCalledTimes(2)
    expect(getGpuSlotOverview).toHaveBeenCalledTimes(2)
  })

  it('未接入集群时展示未接入状态，而不是空表', async () => {
    vi.mocked(getK8sComputeOverview).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { configured: false },
    } as never)

    const wrapper = await mountCompute()
    const unconfigured = wrapper.find('[data-testid="compute-unconfigured"]')
    expect(unconfigured.exists()).toBe(true)
    expect(unconfigured.text()).toContain('尚未接入 Kubernetes 集群')
    expect(wrapper.find('[data-testid="compute-idle"]').exists()).toBe(false)
  })

  it('已接入但空闲时展示空闲状态，技术明细默认折叠', async () => {
    vi.mocked(getK8sComputeOverview).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: k8sIdle,
    } as never)

    const wrapper = await mountCompute()
    const idle = wrapper.find('[data-testid="compute-idle"]')
    expect(idle.exists()).toBe(true)
    expect(idle.text()).toContain('集群已接入，当前空闲')

    const technical = wrapper.find('.compute-technical')
    expect(technical.exists()).toBe(true)
    expect(technical.text()).toContain('底层技术明细')
  })

  it('有运行任务时不展示空闲提示', async () => {
    vi.mocked(getK8sComputeOverview).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        ...k8sIdle,
        gpuAllocated: 2,
        runningPods: 1,
        pods: [{ name: 'model-job-1', phase: 'Running', gpu: 1 }],
      },
    } as never)

    const wrapper = await mountCompute()
    expect(wrapper.find('[data-testid="compute-idle"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="compute-error"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('GPU 总卡数')
  })
})
