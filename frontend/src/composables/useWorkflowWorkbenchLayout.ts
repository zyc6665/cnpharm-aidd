import { ref } from 'vue'

interface SidebarConfig {
  defaultWidth: number
  minWidth: number
  maxWidth: number
}

interface WorkbenchLayoutOptions {
  left: SidebarConfig
  right: SidebarConfig
  /**
   * 视口宽度小于该值时默认折叠右侧结果栏，把横向空间让给画布。
   * 用户仍可通过侧栏折叠按钮手动展开；不传则不自动折叠。
   */
  autoCollapseRightBelow?: number
}

function clampWidth(value: number, config: SidebarConfig) {
  return Math.min(config.maxWidth, Math.max(config.minWidth, Math.round(value)))
}

function isNarrowViewport(threshold?: number): boolean {
  if (!threshold || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(`(max-width: ${threshold - 1}px)`).matches
}

export function useWorkflowWorkbenchLayout(options: WorkbenchLayoutOptions) {
  const leftWidth = ref(options.left.defaultWidth)
  const rightWidth = ref(options.right.defaultWidth)
  const leftCollapsed = ref(false)
  const rightCollapsed = ref(isNarrowViewport(options.autoCollapseRightBelow))

  function setLeftWidth(value: number) {
    leftWidth.value = clampWidth(value, options.left)
  }

  function setRightWidth(value: number) {
    rightWidth.value = clampWidth(value, options.right)
  }

  function toggleLeftCollapsed() {
    leftCollapsed.value = !leftCollapsed.value
  }

  function toggleRightCollapsed() {
    rightCollapsed.value = !rightCollapsed.value
  }

  return {
    leftWidth,
    rightWidth,
    leftCollapsed,
    rightCollapsed,
    setLeftWidth,
    setRightWidth,
    toggleLeftCollapsed,
    toggleRightCollapsed,
  }
}
