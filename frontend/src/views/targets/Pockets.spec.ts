import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Pockets from './Pockets.vue'

const pushMock = vi.fn()
const listPocketsMock = vi.fn()
const selectPocketMock = vi.fn()
const getStructureMock = vi.fn()
const getProteinMock = vi.fn()
const getTargetMock = vi.fn()
const routeState = vi.hoisted(() => ({
  params: { structureId: 's-1' },
  query: {} as Record<string, unknown>,
}))

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const params = reactive({ structureId: routeState.params.structureId })
  const query = reactive({} as Record<string, unknown>)
  routeState.params = params
  routeState.query = query
  return {
    useRoute: () => ({ params, query }),
    useRouter: () => ({ push: pushMock }),
  }
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

vi.mock('@/api/targets', () => ({
  listPockets: (...args: unknown[]) => listPocketsMock(...args),
  selectPocket: (...args: unknown[]) => selectPocketMock(...args),
  getStructure: (...args: unknown[]) => getStructureMock(...args),
  getProtein: (...args: unknown[]) => getProteinMock(...args),
  getTarget: (...args: unknown[]) => getTargetMock(...args),
}))

import { message } from 'ant-design-vue'

const TableStub = {
  props: ['dataSource', 'customRow'],
  template:
    '<div><div v-for="record in dataSource" :key="record.id" class="pocket-row-stub"><button type="button" class="pocket-row-click" @click="customRow && customRow(record).onClick()">row</button><slot name="bodyCell" :column="{ key: \'actions\' }" :record="record" /></div></div>',
}

describe('Pockets.vue handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.params.structureId = 's-1'
    for (const key of Object.keys(routeState.query)) delete routeState.query[key]
    listPocketsMock.mockResolvedValue({
      data: {
        items: [
          {
            id: 'pk-1',
            rank: 1,
            score: 0.92,
            selected: true,
            center: { x: 10.5, y: -2.25, z: 4.75 },
            volume: 420,
          },
        ],
      },
    })
    getStructureMock.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    getProteinMock.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    getTargetMock.mockResolvedValue({ data: { id: 't-1', project_id: 'p-1' } })
  })

  function mountPage() {
    return mount(Pockets, {
      global: {
        stubs: {
          AppBackLink: true,
          AppPageHeader: { template: '<div><slot name="actions" /></div>' },
          AppErrorState: true,
          AppEmptyState: true,
          SkeletonList: true,
          ResultDisclaimer: true,
          'a-alert': {
            props: ['message'],
            template: '<div class="alert-stub">{{ message }}</div>',
          },
          'a-table': TableStub,
          'a-tag': true,
          'a-button': {
            props: ['disabled', 'loading'],
            emits: ['click'],
            template: '<button :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>',
          },
        },
      },
    })
  }

  it('navigates to MoleculeGeneration and ScreenConfig with full target/pocket query context', async () => {
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.get('[data-testid="pockets-handoff-generation"]').trigger('click')
    expect(pushMock).toHaveBeenCalledWith({
      name: 'MoleculeGeneration',
      query: {
        project_id: 'p-1',
        target_id: 't-1',
        protein_id: 'pr-1',
        structure_id: 's-1',
        pocket_id: 'pk-1',
        center_x: '10.5',
        center_y: '-2.25',
        center_z: '4.75',
      },
    })

    await wrapper.get('[data-testid="pockets-handoff-screening"]').trigger('click')
    expect(pushMock).toHaveBeenLastCalledWith({
      name: 'ScreenConfig',
      query: {
        project_id: 'p-1',
        target_id: 't-1',
        protein_id: 'pr-1',
        structure_id: 's-1',
        pocket_id: 'pk-1',
        center_x: '10.5',
        center_y: '-2.25',
        center_z: '4.75',
      },
    })
  })

  it('disables handoff actions until structure/protein/target context finishes resolving', async () => {
    let resolveStructure!: (value: unknown) => void
    getStructureMock.mockReturnValueOnce(new Promise(resolve => { resolveStructure = resolve }))

    const wrapper = mountPage()
    await flushPromises()

    const genBtn = wrapper.get('[data-testid="pockets-handoff-generation"]')
    const screenBtn = wrapper.get('[data-testid="pockets-handoff-screening"]')
    expect(genBtn.attributes('disabled')).toBeDefined()
    expect(screenBtn.attributes('disabled')).toBeDefined()

    resolveStructure({ data: { id: 's-1', protein_id: 'pr-1' } })
    await flushPromises()

    expect(genBtn.attributes('disabled')).toBeUndefined()
    expect(screenBtn.attributes('disabled')).toBeUndefined()
  })

  it('选定忙碌时不提示成功，真实成功后只提示一次', async () => {
    let selectedId = 'pk-1'
    listPocketsMock.mockImplementation(async () => ({
      data: {
        items: [
          { id: 'pk-1', rank: 1, score: 0.92, selected: selectedId === 'pk-1' },
          { id: 'pk-2', rank: 2, score: 0.5, selected: selectedId === 'pk-2' },
        ],
      },
    }))
    let resolveSelect!: (value: unknown) => void
    selectPocketMock.mockReturnValueOnce(new Promise(resolve => { resolveSelect = resolve }))

    const wrapper = mountPage()
    await flushPromises()

    const buttons = wrapper.findAll('[data-testid="pocket-select-button"]')
    expect(buttons).toHaveLength(2)
    await buttons[1]!.trigger('click')
    await flushPromises()
    expect(selectPocketMock).toHaveBeenCalledTimes(1)
    expect(selectPocketMock).toHaveBeenLastCalledWith('pk-2', true)

    // 选定 pk-2 在途时再点 pk-1：select 返回 busy，不得误报成功。
    await buttons[0]!.trigger('click')
    await flushPromises()
    expect(selectPocketMock).toHaveBeenCalledTimes(1)
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()

    selectedId = 'pk-2'
    resolveSelect({ data: { id: 'pk-2', selected: true } })
    await flushPromises()
    expect(message.success).toHaveBeenCalledTimes(1)
    expect(message.success).toHaveBeenCalledWith('targets.pockets.selectSuccess')
    expect(message.error).not.toHaveBeenCalled()
  })

  it('切换结构使在途选定过期时不提示成功', async () => {
    listPocketsMock.mockResolvedValue({
      data: {
        items: [
          { id: 'pk-1', rank: 1, score: 0.92, selected: true },
          { id: 'pk-2', rank: 2, score: 0.5, selected: false },
        ],
      },
    })
    let resolveSelect!: (value: unknown) => void
    selectPocketMock.mockReturnValueOnce(new Promise(resolve => { resolveSelect = resolve }))

    const wrapper = mountPage()
    await flushPromises()
    const buttons = wrapper.findAll('[data-testid="pocket-select-button"]')
    await buttons[1]!.trigger('click')
    await flushPromises()
    expect(selectPocketMock).toHaveBeenCalledTimes(1)

    routeState.params.structureId = 's-2'
    await nextTick()
    await flushPromises()

    resolveSelect({ data: { id: 'pk-2', selected: true } })
    await flushPromises()
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
  })

  it('重拉结果与所选不一致时提示未确认而非成功', async () => {
    listPocketsMock.mockResolvedValue({
      data: {
        items: [
          { id: 'pk-1', rank: 1, score: 0.92, selected: true },
          { id: 'pk-2', rank: 2, score: 0.5, selected: false },
        ],
      },
    })
    selectPocketMock.mockResolvedValue({ data: { id: 'pk-2', selected: true } })

    const wrapper = mountPage()
    await flushPromises()
    await wrapper.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()

    expect(selectPocketMock).toHaveBeenCalledWith('pk-2', true)
    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
    expect(message.warning).toHaveBeenCalledWith('targets.pockets.selectUnconfirmed')
  })

  it('选定后重拉失败时提示未确认而非成功', async () => {
    listPocketsMock
      .mockResolvedValueOnce({
        data: {
          items: [
            { id: 'pk-1', rank: 1, score: 0.92, selected: true },
            { id: 'pk-2', rank: 2, score: 0.5, selected: false },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('refresh failed'))
    selectPocketMock.mockResolvedValue({ data: { id: 'pk-2', selected: true } })

    const wrapper = mountPage()
    await flushPromises()
    await wrapper.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()

    expect(message.success).not.toHaveBeenCalled()
    expect(message.error).not.toHaveBeenCalled()
    expect(message.warning).toHaveBeenCalledWith('targets.pockets.selectUnconfirmed')
  })

  it('把选中口袋上下文与整表操作分区展示，并明确作用范围', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const handoffZone = wrapper.get('[data-testid="pockets-handoff-zone"]')
    expect(handoffZone.text()).toContain('targets.pockets.selectedScopeTitle')
    expect(handoffZone.text()).toContain('targets.pockets.selectedScopeHint')
    expect(handoffZone.find('[data-testid="pockets-handoff-generation"]').exists()).toBe(true)

    const tableZone = wrapper.get('[data-testid="pockets-table-zone"]')
    expect(tableZone.text()).toContain('targets.pockets.tableScopeTitle')
    expect(tableZone.text()).toContain('targets.pockets.tableScopeHint')
  })

  it('从残基页返回时按 pocket_id 恢复上次查看的口袋上下文', async () => {
    routeState.query.pocket_id = 'pk-1'
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('[data-testid="pockets-restored-context"]').text()).toContain(
      'targets.pockets.restoredHint'
    )
    expect(wrapper.get('[data-testid="pockets-selected-summary"]').text()).toContain(
      'targets.pockets.selectedBadge'
    )
  })

  it('点击口袋行进入残基页时带上项目上下文', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await wrapper.get('.pocket-row-click').trigger('click')
    expect(pushMock).toHaveBeenCalledWith({
      name: 'PocketResidues',
      params: { pocketId: 'pk-1' },
      query: { project_id: 'p-1' },
    })
  })
})
