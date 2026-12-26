import { ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import {
  isNormalizedProjectQueryValue,
  isSameQueryRecord,
  resolveResourceProject,
  sanitizeResourceSyncQuery,
  sanitizeUnknownOwnershipQuery,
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
 *   跨页动作误把未核实项目当成当前归属，同时保留合法站内返回路径；
 * - 同一资源路径内查询串被改成别的 project_id（含重复键）时，按已验证归属重新校正，
 *   离开当前资源路径后不再改写下一页面。
 */
export function useResourceProjectSync() {
  const route = useRoute()
  const router = useRouter()
  const projectId = ref('')
  const mismatch = ref(false)
  const ownershipUnknown = ref(false)
  const ownershipUnknownReason = ref('')
  let resourcePath = ''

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
    resourcePath = route.path || ''
    if (!resolution.verified) {
      // 后端没有给出可确认的归属：查询串不是已验证归属，转入归属未知流程。
      return markUnknown()
    }

    projectId.value = resolution.actualProjectId
    mismatch.value = resolution.mismatch
    ownershipUnknown.value = false
    ownershipUnknownReason.value = ''

    const rawProjectQuery = (route.query as QueryRecord | undefined)?.project_id
    if (resolution.mismatch) {
      // 直接链接带了别的项目：只保留实际归属与合法站内返回路径，
      // 旧项目文件/产物/来源参数与依赖旧来源的深链动作一律不继承。
      replaceQuery(sanitizeResourceSyncQuery(route.query, resolution.actualProjectId))
    } else if (!isNormalizedProjectQueryValue(rawProjectQuery, resolution.actualProjectId)) {
      // 重复键/数组或缺失时规范为单一已验证 project_id。
      const nextQuery =
        Array.isArray(rawProjectQuery) ||
        (typeof rawProjectQuery === 'string' && rawProjectQuery.trim().length > 0)
          ? sanitizeResourceSyncQuery(route.query, resolution.actualProjectId)
          : withProjectQuery(route.query, resolution.actualProjectId)
      replaceQuery(nextQuery)
    }
    return resolution.actualProjectId
  }

  /** 归属无法确认（资源加载失败/归属链断裂/缺关联字段）：提示未知并清理不可信查询参数。 */
  function markUnknown(reason = ''): string {
    projectId.value = ''
    mismatch.value = false
    ownershipUnknown.value = true
    ownershipUnknownReason.value = reason
    resourcePath = route.path || resourcePath
    replaceQuery(sanitizeUnknownOwnershipQuery(route.query))
    return ''
  }

  /** 开始新的加载时清空本地上下文，不做 URL 改写（等待资源返回后再决定）。 */
  function reset(): void {
    projectId.value = ''
    mismatch.value = false
    ownershipUnknown.value = false
    ownershipUnknownReason.value = ''
    resourcePath = ''
  }

  watch(
    () => [route.path, route.query] as const,
    () => {
      // 离开当前资源路径后绝不改写下一页的网址。
      if (!resourcePath || route.path !== resourcePath) {
        return
      }
      if (ownershipUnknown.value) {
        const sanitized = sanitizeUnknownOwnershipQuery(route.query)
        if (!isSameQueryRecord(route.query, sanitized)) {
          replaceQuery(sanitized)
        }
        return
      }
      if (!projectId.value) {
        return
      }
      const rawProjectQuery = (route.query as QueryRecord | undefined)?.project_id
      const resolution = resolveResourceProject(projectId.value, rawProjectQuery)
      if (resolution.mismatch) {
        const sanitized = sanitizeResourceSyncQuery(route.query, projectId.value)
        if (!isSameQueryRecord(route.query, sanitized)) {
          replaceQuery(sanitized)
        }
        return
      }
      if (!isNormalizedProjectQueryValue(rawProjectQuery, projectId.value)) {
        const nextQuery =
          Array.isArray(rawProjectQuery) ||
          (typeof rawProjectQuery === 'string' && rawProjectQuery.trim().length > 0)
            ? sanitizeResourceSyncQuery(route.query, projectId.value)
            : withProjectQuery(route.query, projectId.value)
        if (!isSameQueryRecord(route.query, nextQuery)) {
          replaceQuery(nextQuery)
        }
      }
    },
    { deep: true, flush: 'post' }
  )

  return {
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    applyProject,
    markUnknown,
    reset
  }
}
