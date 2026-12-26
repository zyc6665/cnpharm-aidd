import { ref } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import {
  resolveResourceProject,
  shouldSyncProjectQuery,
  withProjectQuery
} from '@/domain/targets/project-attribution'

/**
 * 资源归属 → 页面项目上下文。
 *
 * 详情类页面拿到后端返回的 `project_id` 后调用 `applyProject`：
 * - 以资源实际归属为准，查询串只用于提示 mismatch；
 * - 把网址上的 `project_id` 修正为实际归属（replace 不污染前进/后退栈），
 *   侧边栏项目切换器据此恢复当前项目，刷新/后退也能保留归属。
 */
export function useResourceProjectSync() {
  const route = useRoute()
  const router = useRouter()
  const projectId = ref('')
  const mismatch = ref(false)

  function applyProject(actualProjectId: unknown): string {
    const resolution = resolveResourceProject(actualProjectId, route.query?.project_id)
    projectId.value = resolution.projectId
    mismatch.value = resolution.mismatch
    if (
      resolution.actualProjectId &&
      shouldSyncProjectQuery(route.query, resolution.actualProjectId)
    ) {
      const replace = router.replace
      if (typeof replace === 'function') {
        void replace({
          path: route.path,
          query: withProjectQuery(route.query, resolution.actualProjectId) as LocationQueryRaw
        })
      }
    }
    return resolution.projectId
  }

  function reset(): void {
    projectId.value = ''
    mismatch.value = false
  }

  return { projectId, mismatch, applyProject, reset }
}
