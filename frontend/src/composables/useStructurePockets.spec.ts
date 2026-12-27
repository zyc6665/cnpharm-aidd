import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('@/api/targets', () => ({ listPockets: vi.fn(), selectPocket: vi.fn() }))
import { nextTick, ref } from 'vue'
import { listPockets, selectPocket } from '@/api/targets'
import { useStructurePockets } from './useStructurePockets'

function pocket(id: string, rank: number, score: number, selected: boolean) {
  return { id, rank, score, selected }
}

describe('useStructurePockets', () => {
  beforeEach(() => {
    vi.mocked(listPockets).mockReset()
    vi.mocked(selectPocket).mockReset()
  })

  it('loads, sorts and exposes selected pocket', async () => {
    vi.mocked(listPockets).mockResolvedValue({
      data: {
        items: [
          { id: 'b', rank: 2, score: 0.5, selected: false },
          { id: 'a', rank: 1, score: 0.9, selected: true },
        ],
      },
    } as never)
    const c = useStructurePockets(ref('s1'))
    await c.load()
    expect(c.sorted.value.map(p => p.id)).toEqual(['a', 'b'])
    expect(c.selected.value?.id).toBe('a')
  })

  it('连续选择 A、B 各自发出真实请求，最终选中 B，选定锁与加载态都归零', async () => {
    let selectedId = ''
    vi.mocked(listPockets).mockImplementation(async () => ({
      data: {
        items: [
          pocket('a', 1, 0.9, selectedId === 'a'),
          pocket('b', 2, 0.5, selectedId === 'b'),
        ],
      },
    }) as never)
    vi.mocked(selectPocket).mockImplementation(async (id: string) => {
      selectedId = id
      return { data: { id, selected: true } } as never
    })

    const c = useStructurePockets(ref('s1'))
    await c.load()

    expect(await c.select('a')).toBe('selected')
    expect(selectPocket).toHaveBeenCalledTimes(1)
    expect(selectPocket).toHaveBeenLastCalledWith('a', true)
    expect(c.selected.value?.id).toBe('a')
    expect(c.selectingId.value).toBe('')
    expect(c.loading.value).toBe(false)

    expect(await c.select('b')).toBe('selected')
    expect(selectPocket).toHaveBeenCalledTimes(2)
    expect(selectPocket).toHaveBeenLastCalledWith('b', true)
    expect(c.selected.value?.id).toBe('b')
    expect(c.selectingId.value).toBe('')
    expect(c.loading.value).toBe(false)
  })

  it('选定中刷新列表不抢选定清理权；重复点击返回 busy 且不再发请求', async () => {
    let resolveSelect!: (value: unknown) => void
    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, false), pocket('b', 2, 0.5, false)] },
    } as never)
    vi.mocked(selectPocket).mockReturnValue(
      new Promise(resolve => { resolveSelect = resolve }) as never
    )

    const c = useStructurePockets(ref('s1'))
    await c.load()

    const selecting = c.select('a')
    expect(c.selectingId.value).toBe('a')
    expect(await c.select('b')).toBe('busy')
    expect(selectPocket).toHaveBeenCalledTimes(1)

    // 选定在途时列表刷新完成：列表 loading 归零，但选定锁仍由在途选定持有。
    await c.load()
    expect(c.loading.value).toBe(false)
    expect(c.selectingId.value).toBe('a')

    vi.mocked(listPockets).mockResolvedValueOnce({
      data: { items: [pocket('a', 1, 0.9, true), pocket('b', 2, 0.5, false)] },
    } as never)
    resolveSelect({ data: { id: 'a', selected: true } })
    expect(await selecting).toBe('selected')
    expect(c.selected.value?.id).toBe('a')
    expect(c.selectingId.value).toBe('')
    expect(c.loading.value).toBe(false)
  })

  it('切换结构时在途选定返回 stale，不写新结构状态且锁归零', async () => {
    let resolveSelect!: (value: unknown) => void
    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, false)] },
    } as never)
    vi.mocked(selectPocket).mockReturnValue(
      new Promise(resolve => { resolveSelect = resolve }) as never
    )

    const structureId = ref('s1')
    const c = useStructurePockets(structureId)
    await c.load()

    const selecting = c.select('a')
    expect(c.selectingId.value).toBe('a')
    structureId.value = 's2'
    await nextTick()
    expect(c.selectingId.value).toBe('')

    resolveSelect({ data: { id: 'a', selected: true } })
    expect(await selecting).toBe('stale')
    expect(selectPocket).toHaveBeenCalledTimes(1)
    expect(c.error.value).toBe('')
    expect(c.selectingId.value).toBe('')
  })

  it('选定接口失败返回 failed 并置错误，锁归零', async () => {
    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, false)] },
    } as never)
    vi.mocked(selectPocket).mockRejectedValue(new Error('network'))

    const c = useStructurePockets(ref('s1'))
    await c.load()
    expect(await c.select('a')).toBe('failed')
    expect(c.error.value).toBe('select-failed')
    expect(c.selectingId.value).toBe('')
    expect(c.loading.value).toBe(false)
  })

  it('选定已接受但列表重拉失败时返回 unconfirmed，不报告成功', async () => {
    vi.mocked(listPockets)
      .mockResolvedValueOnce({
        data: { items: [pocket('a', 1, 0.9, false), pocket('b', 2, 0.5, false)] },
      } as never)
      .mockRejectedValueOnce(new Error('refresh failed'))
    vi.mocked(selectPocket).mockResolvedValue({ data: { id: 'b', selected: true } } as never)

    const c = useStructurePockets(ref('s1'))
    await c.load()
    expect(await c.select('b')).toBe('unconfirmed')
    expect(selectPocket).toHaveBeenCalledTimes(1)
    expect(c.selectionUnconfirmed.value).toBe(true)
    expect(c.error.value).toBe('load-failed')
    expect(c.pockets.value).toEqual([])
    expect(c.selected.value).toBeNull()
    expect(c.selectingId.value).toBe('')
    expect(c.loading.value).toBe(false)
  })

  it('选定后的重拉被新列表请求抢先时返回 unconfirmed，不把旧选中当确认', async () => {
    let resolveSecondList!: (value: unknown) => void
    let resolveThirdList!: (value: unknown) => void
    vi.mocked(listPockets)
      .mockResolvedValueOnce({
        data: { items: [pocket('a', 1, 0.9, true), pocket('b', 2, 0.5, false)] },
      } as never)
      .mockImplementationOnce(
        () => new Promise(resolve => { resolveSecondList = resolve }) as never
      )
      .mockImplementationOnce(
        () => new Promise(resolve => { resolveThirdList = resolve }) as never
      )
    vi.mocked(selectPocket).mockResolvedValue({ data: { id: 'b', selected: true } } as never)

    const c = useStructurePockets(ref('s1'))
    await c.load()
    const selecting = c.select('b')
    await Promise.resolve()
    await Promise.resolve()
    const refresh = c.load()
    resolveSecondList({
      data: { items: [pocket('a', 1, 0.9, true), pocket('b', 2, 0.5, false)] },
    })
    expect(await selecting).toBe('unconfirmed')
    expect(c.selectionUnconfirmed.value).toBe(true)
    expect(c.selected.value?.id).toBe('a')

    resolveThirdList({
      data: { items: [pocket('a', 1, 0.9, false), pocket('b', 2, 0.5, true)] },
    })
    await refresh
    expect(c.selected.value?.id).toBe('b')
    expect(c.loading.value).toBe(false)
    expect(c.selectingId.value).toBe('')
  })

  it('重拉成功但选中结果与用户选择不符时返回 unconfirmed，释放锁后可再选', async () => {
    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, true), pocket('b', 2, 0.5, false)] },
    } as never)
    vi.mocked(selectPocket).mockResolvedValue({ data: { id: 'b', selected: true } } as never)

    const c = useStructurePockets(ref('s1'))
    await c.load()
    expect(await c.select('b')).toBe('unconfirmed')
    expect(c.selectionUnconfirmed.value).toBe(true)
    expect(c.selected.value?.id).toBe('a')
    expect(c.selectingId.value).toBe('')

    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, false), pocket('b', 2, 0.5, true)] },
    } as never)
    expect(await c.select('b')).toBe('selected')
    expect(selectPocket).toHaveBeenCalledTimes(2)
    expect(c.selectionUnconfirmed.value).toBe(false)
    expect(c.selected.value?.id).toBe('b')
  })

  it('切换结构同步清空旧列表状态并让旧选定返回 stale', async () => {
    let resolveSelect!: (value: unknown) => void
    vi.mocked(listPockets).mockResolvedValue({
      data: { items: [pocket('a', 1, 0.9, true)] },
    } as never)
    vi.mocked(selectPocket).mockReturnValue(
      new Promise(resolve => { resolveSelect = resolve }) as never
    )

    const structureId = ref('s1')
    const c = useStructurePockets(structureId)
    await c.load()
    expect(c.pockets.value).toHaveLength(1)
    const selecting = c.select('a')

    structureId.value = 's2'
    expect(c.pockets.value).toEqual([])
    expect(c.selected.value).toBeNull()
    expect(c.loading.value).toBe(false)
    expect(c.error.value).toBe('')
    expect(c.selectingId.value).toBe('')
    expect(c.selectionUnconfirmed.value).toBe(false)

    resolveSelect({ data: { id: 'a', selected: true } })
    expect(await selecting).toBe('stale')
    expect(c.pockets.value).toEqual([])
  })
})
