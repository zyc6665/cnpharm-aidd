import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import System from './System.vue'
import {
  getResourceQuotaStatus,
  getSystemConfig,
  getSystemHealth,
  getSystemInfo,
  getSystemStats,
  getWorkerResourceStatus,
} from '@/api/system'
import i18n from '@/locales'

vi.mock('@/api/system', () => ({
  getResourceQuotaStatus: vi.fn(),
  getSystemConfig: vi.fn(),
  getSystemHealth: vi.fn(),
  getSystemInfo: vi.fn(),
  getSystemStats: vi.fn(),
  getWorkerResourceStatus: vi.fn(),
}))

const ATabs = {
  name: 'ATabs',
  props: ['activeKey'],
  template: '<div class="stub-tabs"><slot /></div>',
}

const ATabPane = {
  name: 'ATabPane',
  props: ['tab', 'key'],
  template: '<section class="stub-tab-pane"><h3 class="stub-tab-title">{{ tab }}</h3><slot /></section>',
}

const slotStub = { template: '<div><slot /><slot name="actions" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppEmptyState: slotStub,
  AppRawJson: { props: ['title', 'value', 'testId'], template: '<div class="raw-json">{{ title }}</div>' },
  ATabs,
  ATabPane,
  ACard: {
    props: ['title', 'loading'],
    template: '<section class="stub-card"><h4>{{ title }}</h4><slot /></section>',
  },
  AAlert: { props: ['message', 'description'], template: '<div class="stub-alert">{{ message }} {{ description }}</div>' },
  ADescriptions: slotStub,
  ADescriptionsItem: slotStub,
  AStatistic: { props: ['title', 'value'], template: '<div>{{ title }} {{ value }}</div>' },
  ARow: slotStub,
  ACol: slotStub,
  ATable: { props: ['columns', 'dataSource'], template: '<div />' },
  ATag: slotStub,
  ASpace: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ATypographyText: slotStub,
  ReloadOutlined: { template: '<i />' },
  DeleteOutlined: { template: '<i />' },
  PlusOutlined: { template: '<i />' },
  ThunderboltOutlined: { template: '<i />' },
}

async function mountSystem() {
  const wrapper = mount(System, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台系统页分组（U34）', () => {
  beforeEach(() => {
    vi.mocked(getSystemInfo).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        app_name: 'AIDD',
        app_version: '1.0.0',
        environment: 'test',
        debug: false,
        python_version: '3.11',
        platform: 'linux',
        hostname: 'host',
        cpu_count: 8,
        database_type: 'postgresql',
        cache_backend: 'redis',
        storage_backend: 'minio',
        task_queue: 'celery',
        memory_total_gb: 16,
        memory_available_gb: 8,
        disk_total_gb: 100,
        disk_free_gb: 50,
      },
    } as never)
    vi.mocked(getSystemStats).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        total_users: 1,
        total_tools: 2,
        total_tasks: 3,
        total_files: 4,
        pending_tasks: 0,
        running_tasks: 0,
        completed_tasks: 3,
        failed_tasks: 0,
        sse_subscriptions: 0,
      },
    } as never)
    vi.mocked(getSystemConfig).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { DEBUG: false },
    } as never)
    vi.mocked(getSystemHealth).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        status: 'healthy',
        environment: 'test',
        version: '1.0.0',
        timestamp: '2026-08-20T00:00:00Z',
        services: [{ name: 'database', status: 'healthy', message: 'ok', latency_ms: 1 }],
      },
    } as never)
    vi.mocked(getWorkerResourceStatus).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { status: 'healthy', total_workers: 0, workers: [] },
    } as never)
    vi.mocked(getResourceQuotaStatus).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { enabled: false, gpu_scope_quota: '', scopes: [] },
    } as never)
  })

  it('只读监控与系统配置分到不同标签页', async () => {
    const wrapper = await mountSystem()

    const tabs = wrapper.findComponent(ATabs)
    expect(tabs.props('activeKey')).toBe('monitoring')
    const titles = wrapper.findAll('.stub-tab-title').map(node => node.text())
    expect(titles).toContain('运行监控')
    expect(titles).toContain('系统配置')

    const monitoring = wrapper.find('[data-testid="system-monitoring"]')
    expect(monitoring.exists()).toBe(true)
    expect(monitoring.text()).toContain('只读监控')
    expect(monitoring.text()).toContain('服务健康')
    expect(monitoring.text()).toContain('运行统计')
    expect(monitoring.find('.raw-json').exists()).toBe(false)

    const config = wrapper.find('[data-testid="system-config"]')
    expect(config.exists()).toBe(true)
    expect(config.find('.raw-json').exists()).toBe(true)
    expect(config.text()).toContain('只读快照')
  })
})
