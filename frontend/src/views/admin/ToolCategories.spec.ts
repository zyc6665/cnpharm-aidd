import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ToolCategories from './ToolCategories.vue'
import { adminGetToolCategories } from '@/api/tools'
import i18n from '@/locales'
import type { Category } from '@/types/models'

vi.mock('@/api/tools', () => ({
  adminGetToolCategories: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'loading', 'pagination', 'rowKey', 'scroll'],
  template: `<div class="stub-table">
    <div v-for="row in dataSource" :key="row.id" class="stub-row">
      <div v-for="col in columns" :key="col.key" class="stub-cell">
        <slot name="bodyCell" :column="col" :record="row" />
      </div>
    </div>
  </div>`,
}

const slotStub = { template: '<div><slot /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppEmptyState: slotStub,
  AppInlineError: slotStub,
  SkeletonList: { template: '<div />' },
  ATable,
  AAlert: slotStub,
  ACard: slotStub,
  AButton: { template: '<button><slot /></button>' },
}

const categories: Category[] = [
  {
    id: 'cat-1',
    name: 'structure_prediction',
    slug: 'structure_prediction',
    description: '结构预测能力',
    sort_order: 1,
    is_enabled: true,
    tool_count: 3,
  },
  {
    id: 'cat-2',
    name: 'docking',
    slug: 'docking',
    description: '分子对接能力',
    sort_order: 2,
    is_enabled: true,
    count: 2,
  },
]

describe('管理后台模型能力族页（U35）', () => {
  beforeEach(() => {
    vi.mocked(adminGetToolCategories).mockReset()
    vi.mocked(adminGetToolCategories).mockResolvedValue({
      code: 200,
      message: 'ok',
      data: categories,
    } as never)
  })

  it('默认展示中文能力名称与模型数量，不暴露技术标识', async () => {
    const wrapper = mount(ToolCategories, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    const rows = wrapper.findAll('.stub-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('结构预测')
    expect(rows[0]!.text()).toContain('3 个模型')
    expect(rows[1]!.text()).toContain('分子对接')
    expect(rows[1]!.text()).toContain('2 个模型')

    const tableText = wrapper.find('.stub-table').text()
    expect(tableText).not.toContain('structure_prediction')
    expect(tableText).not.toContain('docking')
    expect(wrapper.find('[data-testid="family-tech-list"]').exists()).toBe(false)
  })

  it('技术标识折叠到次要区域，可按需展开查看', async () => {
    const wrapper = mount(ToolCategories, { global: { plugins: [i18n], stubs } })
    await flushPromises()

    await wrapper.find('[data-testid="toggle-tech-identifiers"]').trigger('click')

    const list = wrapper.find('[data-testid="family-tech-list"]')
    expect(list.exists()).toBe(true)
    expect(list.text()).toContain('structure_prediction')
    expect(list.text()).toContain('docking')
    expect(list.text()).toContain('结构预测')
  })
})
