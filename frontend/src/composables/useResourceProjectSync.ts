import { ref } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import {
  isSameQueryRecord,
  resolveResourceProject,
  sanitizeResourceSyncQuery,
  sanitizeUnknownOwnershipQuery,
  shouldSyncProjectQuery,
  withProjectQuery,
  type QueryRecord
} from '@/domain/targets/project-attribution'

/**
 * 资源归属 → 页面项目上下文。
 *
 * 详情类页面拿到后端返回的 `project_id` 后调用 `applyProject`：
 * - 只有资源实际归属才记为已验证项目；资源未确认时项目上下文保持空并提示归属未知，
 *   绝不把查询串里的 `project_id` 当作已验证归属用于链接、提交或写回；
 * - mismatch 时按实际归属重写网址，只保留实际 project_id 与合法站内返回路径，
 *   不继承旧项目的文件/产物/来源参数；
 * - 归属未知时（`markUnknown`）移除网址上的 `project_id` 与不可信参数，避免侧边栏/
 *   跨页动作误把未核实项目当成当前归属，同时保留合法站内返回路径。
 */
export function useResourceProjectSync() {
  const route = useRoute()
  const router = useRouter()
  const projectId = ref('')
  const mismatch = ref(false)
  const ownershipUnknown = ref(false)

  function replaceQuery(nextQuery: QueryRecord): void {
    if (isSameQueryRecord(route.query, nextQuery)) {
      return
    }
    const replace = router.replace
    if (typeof replace === 'function') {
      void replace({
        path: route.path,
        query: nextQuery as LocationQueryRaw
      })
    }
  }

  function applyProject(actualProjectId: unknown): string {
    const resolution = resolveResourceProject(actualProjectId, route.query?.project_id)
    if (!resolution.verified) {
      // 后端没有给出可确认的归属：查询串不是已验证归属，转入归属未知流程。
      return markUnknown()
    }

    projectId.value = resolution.actualProjectId
    mismatch.value = resolution.mismatch
    ownershipUnknown.value = false

    if (resolution.mismatch) {
      // 直接链接带了别的项目：只保留实际归属与合法站内返回路径，
      // 旧项目文件/产物/来源参数与依赖旧来源的深链动作一律不继承。
      replaceQuery(sanitizeResourceSyncQuery(route.query, resolution.actualProjectId))
    } else if (shouldSyncProjectQuery(route.query, resolution.actualProjectId)) {
      replaceQuery(withProjectQuery(route.query, resolution.actualProjectId))
    }
    return resolution.actualProjectId
  }

  /** 归属无法确认（资源加载失败/归属链断裂）：提示未知并清理不可信查询参数。 */
  function markUnknown(): string {
    projectId.value = ''
    mismatch.value = false
    ownershipUnknown.value = true
    replaceQuery(sanitizeUnknownOwnershipQuery(route.query))
    return ''
  }

  /** 开始新的加载时清空本地上下文，不做 URL 改写（等待资源返回后再决定）。 */
  function reset(): void {
    projectId.value = ''
    mismatch.value = false
    ownershipUnknown.value = false
  }

  return { projectId, mismatch, ownershipUnknown, applyProject, markUnknown, reset }
}
