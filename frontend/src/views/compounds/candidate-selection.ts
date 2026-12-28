/**
 * 候选物对比选择状态（按项目隔离）。
 *
 * 列表页与对比页共用同一份存储：从候选物列表多选后进入对比，再返回列表时仍保留
 * 同项目下的选中状态；切换项目时清理旧项目选择，严禁跨项目串用候选物 ID。
 */
const STORAGE_PREFIX = 'compounds:compare-selection:'

export function compareSelectionStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`
}

export function readCompareSelection(projectId: string): string[] {
  if (!projectId || typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(compareSelectionStorageKey(projectId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
  } catch {
    return []
  }
}

export function writeCompareSelection(projectId: string, ids: readonly string[]): void {
  if (!projectId || typeof localStorage === 'undefined') return
  const unique = [...new Set(ids.filter(id => id.trim() !== ''))]
  try {
    if (unique.length === 0) {
      localStorage.removeItem(compareSelectionStorageKey(projectId))
    } else {
      localStorage.setItem(compareSelectionStorageKey(projectId), JSON.stringify(unique))
    }
  } catch {
    // 存储不可用时仅影响返回列表后的保留状态，不阻断对比。
  }
}

export function clearCompareSelection(projectId: string): void {
  if (!projectId || typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(compareSelectionStorageKey(projectId))
  } catch {
    // ignore
  }
}

export function parseSelectionQuery(raw: unknown): string[] {
  if (typeof raw !== 'string') return []
  return [...new Set(raw.split(',').map(id => id.trim()).filter(Boolean))]
}
