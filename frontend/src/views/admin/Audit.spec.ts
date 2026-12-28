import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Audit from './Audit.vue'
import { getAuditFacets, listAuditLogs } from '@/api/admin-audit'
import i18n from '@/locales'

vi.mock('@/api/admin-audit', () => ({
  getAuditFacets: vi.fn(),
  listAuditLogs: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'scroll', 'loading', 'pagination', 'rowKey'],
  template: '<div class="stub-table" />',
}

const slotStub = { template: '<div><slot /><slot name="actions" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppFilterBar: slotStub,
  AppEmptyState: slotStub,
  AppInlineError: slotStub,
  SkeletonList: { template: '<div />' },
  ATable,
  AForm: slotStub,
  AFormItem: {
    props: ['label'],
    template: '<div class="form-item"><span class="form-label">{{ label }}</span><slot /></div>',
  },
  ASelect: slotStub,
  ARangePicker: { template: '<div class="range-picker" />' },
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  AAlert: { props: ['message', 'description'], template: '<div class="stub-alert">{{ message }} {{ description }}</div>' },
  ATag: slotStub,
  ClearOutlined: { template: '<i />' },
  FilterOutlined: { template: '<i />' },
  InfoCircleOutlined: { template: '<i />' },
  ReloadOutlined: { template: '<i />' },
  SearchOutlined: { template: '<i />' },
}

async function mountAudit() {
  const wrapper = mount(Audit, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台审计页筛选整理（U34）', () => {
  beforeEach(() => {
    vi.mocked(getAuditFacets).mockReset()
    vi.mocked(listAuditLogs).mockReset()
    vi.mocked(getAuditFacets).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: { actors: ['alice'], actions: ['login'], resultValues: ['SUCCESS'], resourceTypes: ['user'] },
    } as never)
    vi.mocked(listAuditLogs).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: {
        items: [
          {
            id: 'audit-1',
            actor: 'alice',
            action: 'login',
            result: 'SUCCESS',
            resource_type: 'user',
            resource_id: 'user-1',
            resource_name: null,
            detail: null,
            ip: '127.0.0.1',
            request_id: 'req-1',
            created_at: '2026-08-20T00:00:00Z',
          },
        ],
        total: 1,
        total_pages: 1,
      },
    } as never)
  })

  it('首屏只展示时间范围、操作者与事件类型，说明默认收起', async () => {
    const wrapper = await mountAudit()

    const labels = wrapper.findAll('.form-label').map(node => node.text())
    expect(labels).toContain('时间范围')
    expect(labels).toContain('操作者')
    expect(labels).toContain('动作')
    expect(labels).not.toContain('结果')
    expect(labels).not.toContain('资源类型')

    expect(wrapper.find('[data-testid="audit-advanced"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="audit-notice"]').exists()).toBe(false)
  })

  it('高级筛选与审计说明按需展开', async () => {
    const wrapper = await mountAudit()

    await wrapper.find('[data-testid="audit-advanced-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="audit-advanced"]').exists()).toBe(true)
    const labels = wrapper.findAll('.form-label').map(node => node.text())
    expect(labels).toContain('结果')
    expect(labels).toContain('资源类型')

    await wrapper.find('[data-testid="audit-notice-toggle"]').trigger('click')
    const notice = wrapper.find('[data-testid="audit-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('审计记录仅支持新增')
  })

  it('审计宽表使用内部横向滚动', async () => {
    const wrapper = await mountAudit()
    expect(wrapper.findComponent(ATable).props('scroll')).toEqual({ x: 1410 })
  })
})
