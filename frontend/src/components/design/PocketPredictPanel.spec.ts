import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import i18n from '@/locales'

vi.mock('@/api/projects', () => ({
  listProjects: vi.fn().mockImplementation(async () => ({
    data: { items: [{ id: 'p1', name: 'Project 1', role: 'owner', status: 'active' }] }
  }))
}))
vi.mock('@/api/targets', () => ({
  listPockets: vi.fn().mockResolvedValue({ data: { items: [] } }),
  selectPocket: vi.fn(),
  predictPockets: vi.fn().mockResolvedValue({ data: { task_id: 't1' } }),
}))
vi.mock('@/composables/useTaskCompletion', () => ({
  waitForTaskCompletion: vi.fn().mockResolvedValue({ status: 'failure', ok: false }),
}))

import PocketPredictPanel from './PocketPredictPanel.vue'

const TableStub = {
  props: ['dataSource'],
  template:
    '<div><div v-for="record in dataSource" :key="record.id" class="pocket-row-stub"><slot name="bodyCell" :column="{ key: \'actions\' }" :record="record" /></div></div>',
}

const stubs = {
  'a-alert': { props: ['message'], template: '<div class="stub-alert">{{ message }}</div>' },
  'a-table': TableStub,
}

describe('PocketPredictPanel', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows an error when the prediction task fails instead of staying silent', async () => {
    const w = mount(PocketPredictPanel, { props: { structureId: 's1', projectId: 'p1' }, global: { plugins: [i18n], stubs } })
    await flushPromises()
    await w.find('[data-testid="pocket-predict-button"]').trigger('click')
    await flushPromises()
    await new Promise(r => setTimeout(r))
    await flushPromises()
    expect(w.text()).toContain('口袋预测任务提交失败')
  })

  it('blocks pocket prediction when the project role cannot write (viewer)', async () => {
    const { listProjects } = await import('@/api/projects')
    vi.mocked(listProjects).mockResolvedValueOnce({
      data: { items: [{ id: 'p1', name: 'Project 1', role: 'viewer', status: 'active' }] }
    } as never)
    const w = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    expect(w.find('[data-testid="pocket-access-notice"]').text()).toContain(
      i18n.global.t('tools.access.writeForbidden')
    )
  })

  it('选定忙碌时不把上一个已选口袋误报给上游，仅实际上报新选定的口袋', async () => {
    const { listPockets, selectPocket } = await import('@/api/targets')
    let selectedId = 'a'
    const listItems = () => [
      { id: 'a', rank: 1, score: 0.9, selected: selectedId === 'a' },
      { id: 'b', rank: 2, score: 0.5, selected: selectedId === 'b' },
    ]
    vi.mocked(listPockets).mockReset()
    vi.mocked(listPockets).mockImplementation(async () => ({ data: { items: listItems() } }) as never)
    vi.mocked(selectPocket).mockReset()
    let resolveSelect!: (value: unknown) => void
    vi.mocked(selectPocket).mockReturnValueOnce(new Promise(resolve => { resolveSelect = resolve }) as never)

    const w = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    const buttons = w.findAll('[data-testid="pocket-select-button"]')
    expect(buttons).toHaveLength(2)

    await buttons[1]!.trigger('click')
    await flushPromises()
    expect(selectPocket).toHaveBeenCalledTimes(1)
    expect(selectPocket).toHaveBeenLastCalledWith('b', true)

    // 选定 b 在途时再点 a：busy 不得把旧的已选 a 再上报一次。
    await buttons[0]!.trigger('click')
    await flushPromises()
    expect(selectPocket).toHaveBeenCalledTimes(1)
    expect(w.emitted('selected')).toBeUndefined()

    selectedId = 'b'
    resolveSelect({ data: { id: 'b', selected: true } })
    await flushPromises()
    const emitted = w.emitted('selected')
    expect(emitted).toHaveLength(1)
    expect(emitted![0]![0]).toMatchObject({ id: 'b', selected: true })
  })

  it('选定失败或切换结构过期时不上报旧口袋', async () => {
    const { listPockets, selectPocket } = await import('@/api/targets')
    vi.mocked(listPockets).mockReset()
    vi.mocked(listPockets).mockImplementation(async () => ({
      data: {
        items: [
          { id: 'a', rank: 1, score: 0.9, selected: true },
          { id: 'b', rank: 2, score: 0.5, selected: false },
        ],
      },
    }) as never)
    vi.mocked(selectPocket).mockReset()
    vi.mocked(selectPocket).mockRejectedValueOnce(new Error('network'))

    const failed = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    await failed.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()
    expect(failed.emitted('selected')).toBeUndefined()
    expect(failed.text()).toContain(i18n.global.t('targets.pockets.selectFailed'))

    let resolveSelect!: (value: unknown) => void
    vi.mocked(selectPocket).mockReturnValueOnce(new Promise(resolve => { resolveSelect = resolve }) as never)
    const switching = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    await switching.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()
    await switching.setProps({ structureId: 's2' })
    await flushPromises()
    resolveSelect({ data: { id: 'b', selected: true } })
    await flushPromises()
    expect(switching.emitted('selected')).toBeUndefined()
  })

  it('重拉结果与所选不符时不 emit 旧口袋并提示未确认', async () => {
    const { listPockets, selectPocket } = await import('@/api/targets')
    vi.mocked(listPockets).mockReset()
    vi.mocked(listPockets).mockImplementation(async () => ({
      data: {
        items: [
          { id: 'a', rank: 1, score: 0.9, selected: true },
          { id: 'b', rank: 2, score: 0.5, selected: false },
        ],
      },
    }) as never)
    vi.mocked(selectPocket).mockReset()
    vi.mocked(selectPocket).mockResolvedValue({ data: { id: 'b', selected: true } } as never)

    const w = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    await w.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()

    expect(selectPocket).toHaveBeenCalledWith('b', true)
    expect(w.emitted('selected')).toBeUndefined()
    expect(w.text()).toContain(i18n.global.t('targets.pockets.selectUnconfirmed'))
  })

  it('选定后重拉失败时不 emit 旧口袋并提示未确认', async () => {
    const { listPockets, selectPocket } = await import('@/api/targets')
    vi.mocked(listPockets).mockReset()
    vi.mocked(listPockets)
      .mockResolvedValueOnce({
        data: {
          items: [
            { id: 'a', rank: 1, score: 0.9, selected: true },
            { id: 'b', rank: 2, score: 0.5, selected: false },
          ],
        },
      } as never)
      .mockRejectedValueOnce(new Error('refresh failed'))
    vi.mocked(selectPocket).mockReset()
    vi.mocked(selectPocket).mockResolvedValue({ data: { id: 'b', selected: true } } as never)

    const w = mount(PocketPredictPanel, {
      props: { structureId: 's1', projectId: 'p1' },
      global: { plugins: [i18n], stubs }
    })
    await flushPromises()
    await w.findAll('[data-testid="pocket-select-button"]')[1]!.trigger('click')
    await flushPromises()

    expect(w.emitted('selected')).toBeUndefined()
    expect(w.text()).toContain(i18n.global.t('targets.pockets.selectUnconfirmed'))
  })
})
