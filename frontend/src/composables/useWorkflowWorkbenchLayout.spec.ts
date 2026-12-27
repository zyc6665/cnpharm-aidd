import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWorkflowWorkbenchLayout } from './useWorkflowWorkbenchLayout'

function mockViewportWidth(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const maxWidth = query.match(/max-width:\s*(\d+)px/)
    return {
      matches: maxWidth ? width <= Number(maxWidth[1]) : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }
  })
}

describe('useWorkflowWorkbenchLayout', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('clamps sidebar widths and toggles collapsed state', () => {
    const layout = useWorkflowWorkbenchLayout({
      left: { defaultWidth: 320, minWidth: 280, maxWidth: 480 },
      right: { defaultWidth: 380, minWidth: 320, maxWidth: 560 },
    })

    layout.setLeftWidth(900)
    layout.setRightWidth(120)

    expect(layout.leftWidth.value).toBe(480)
    expect(layout.rightWidth.value).toBe(320)

    layout.toggleLeftCollapsed()
    layout.toggleRightCollapsed()

    expect(layout.leftCollapsed.value).toBe(true)
    expect(layout.rightCollapsed.value).toBe(true)
  })

  it('小屏默认收起右侧结果栏，宽屏保持展开', () => {
    mockViewportWidth(1280)
    const narrow = useWorkflowWorkbenchLayout({
      left: { defaultWidth: 320, minWidth: 280, maxWidth: 480 },
      right: { defaultWidth: 380, minWidth: 320, maxWidth: 560 },
      autoCollapseRightBelow: 1440,
    })

    expect(narrow.rightCollapsed.value).toBe(true)
    expect(narrow.leftCollapsed.value).toBe(false)

    mockViewportWidth(1440)
    const wide = useWorkflowWorkbenchLayout({
      left: { defaultWidth: 320, minWidth: 280, maxWidth: 480 },
      right: { defaultWidth: 380, minWidth: 320, maxWidth: 560 },
      autoCollapseRightBelow: 1440,
    })

    expect(wide.rightCollapsed.value).toBe(false)
  })
})
