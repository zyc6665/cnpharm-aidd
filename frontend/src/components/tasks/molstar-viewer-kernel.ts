import type { Viewer as MolstarViewer } from 'molstar/lib/apps/viewer/app'
import { Color } from 'molstar/lib/mol-util/color'
import type { MolstarBackground, MolstarViewerMode } from '@/domain/tasks'
import { trackDownload } from '@/utils/download-history'

export type { MolstarBackground, MolstarViewerMode } from '@/domain/tasks'

export const MOLSTAR_BACKGROUND_HEX: Readonly<Record<MolstarBackground, number>> = {
  dark: 0x0b1a2e,
  white: 0xffffff,
}

export interface MolstarViewerKernelOptions {
  allowNativeFullscreen?: boolean
  showControls?: boolean
  backgroundColor?: number
}

const viewerCleanups = new WeakMap<MolstarViewer, () => void>()

/**
 * 离线合规：原地中和 Mol* 默认渲染在视口角落的外部水印链接（a.msp-logo）。
 * 不能调用 node.remove() 直接从 DOM 摘除该节点：Mol* 内部使用 React 管理
 * ViewportCanvas，加载结构时 React 会主动执行 removeChild 卸载 logo，
 * 提前摘除会导致 NotFoundError。原地移除 href/target 并隐藏既满足离线合规，
 * 又与 React 生命周期完全兼容。
 */
export function stripMolstarExternalLogo(host: HTMLElement): () => void {
  const neutralizeLogos = () => {
    host.querySelectorAll<HTMLElement>('.msp-logo').forEach((node) => {
      node.removeAttribute('href')
      node.removeAttribute('target')
      node.setAttribute('aria-hidden', 'true')
      node.setAttribute('tabindex', '-1')
      node.style.display = 'none'
    })
  }
  neutralizeLogos()
  if (typeof MutationObserver === 'undefined') {
    return () => {}
  }
  const observer = new MutationObserver(() => {
    neutralizeLogos()
  })
  observer.observe(host, { childList: true, subtree: true })
  return () => observer.disconnect()
}

/**
 * Shared Mol* lifecycle/configuration boundary for all structure viewers.
 * Rendering presets stay in the host component so molecule/protein/pocket
 * views can retain their domain-specific defaults.
 */
export async function createMolstarViewer(
  host: HTMLElement,
  options: MolstarViewerKernelOptions = {},
): Promise<MolstarViewer> {
  const { Viewer } = await import('molstar/lib/apps/viewer/app')
  const viewer = await Viewer.create(host, {
    layoutIsExpanded: false,
    layoutShowControls: options.showControls ?? false,
    collapseLeftPanel: true,
    collapseRightPanel: true,
    viewportShowControls: false,
    viewportShowExpand: false,
    viewportShowToggleFullscreen: options.allowNativeFullscreen ?? false,
    viewportShowSettings: false,
    viewportShowSelectionMode: false,
    viewportShowAnimation: false,
    viewportShowTrajectoryControls: false,
    viewportShowScreenshotControls: false,
  })

  viewerCleanups.set(viewer, stripMolstarExternalLogo(host))

  if (options.backgroundColor !== undefined) {
    try {
      viewer.plugin.canvas3d?.setProps({
        renderer: { backgroundColor: Color(options.backgroundColor) },
      })
    } catch {
      // Background configuration is best-effort and must not block structure loading.
    }
  }

  return viewer
}

export interface RevocableResourceRegistry {
  add(revoke: () => void): void
  clear(): void
}

/** Keeps browser object URLs scoped to one viewer render lifecycle. */
export function createRevocableResourceRegistry(): RevocableResourceRegistry {
  let revokers: Array<() => void> = []
  return {
    add(revoke) { revokers.push(revoke) },
    clear() { revokers.forEach(revoke => revoke()); revokers = [] },
  }
}

export function setMolstarBackgroundColor(
  viewer: MolstarViewer | null,
  background: MolstarBackground,
): void {
  if (!viewer) {
    return
  }
  try {
    viewer.plugin.canvas3d?.setProps({
      renderer: { backgroundColor: Color(MOLSTAR_BACKGROUND_HEX[background]) },
    })
  } catch {
    // Background configuration is best-effort and must not block structure loading.
  }
}

export async function downloadMolstarScreenshot(
  viewer: MolstarViewer | null,
  filename = 'structure-snapshot.png',
): Promise<boolean> {
  if (!viewer) {
    return false
  }
  try {
    const helper = viewer.plugin.helpers.viewportScreenshot
    if (!helper) {
      return false
    }
    await trackDownload(filename, async () => {
      await helper.download(filename)
    })
    return true
  } catch {
    return false
  }
}

export function disposeMolstarViewer(viewer: MolstarViewer | null): void {
  if (!viewer) {
    return
  }
  viewerCleanups.get(viewer)?.()
  viewerCleanups.delete(viewer)
  viewer.dispose()
}
