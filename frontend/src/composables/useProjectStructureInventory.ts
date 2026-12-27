import { ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { useRequestSequence } from '@/composables/useRequestSequence'
import {
  loadProjectStructureInventory,
  mergeProjectStructureInventories,
  type ProjectStructureInventory
} from '@/composables/useProjectStructures'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type { ProteinStructureDetail } from '@/types/targets'

/**
 * 结构准备弹窗清单加载状态：首屏分页、加载更多、覆盖范围与失败原因。
 * 每次只取一个靶点分页，合并时去重；错误区分首屏失败与加载更多失败。
 */
export function useProjectStructureInventory(
  projectId: MaybeRefOrGetter<string>,
  onEntriesLoaded?: (structures: ProteinStructureDetail[]) => void
) {
  const requests = useRequestSequence()
  const inventory: Ref<ProjectStructureInventory | null> = ref(null)
  const loading = ref(false)
  const loadingMore = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const loadMoreError = ref('')

  watch(
    () => toValue(projectId),
    () => {
      requests.invalidate()
      inventory.value = null
      loading.value = false
      loadingMore.value = false
      loadError.value = false
      loadErrorDetail.value = ''
      loadMoreError.value = ''
    }
  )

  function reset(): void {
    requests.invalidate()
    inventory.value = null
    loading.value = false
    loadingMore.value = false
    loadError.value = false
    loadErrorDetail.value = ''
    loadMoreError.value = ''
  }

  async function loadFirst(): Promise<ProjectStructureInventory | null> {
    const pid = toValue(projectId)
    if (!pid) {
      return null
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    loadMoreError.value = ''
    try {
      const result = await loadProjectStructureInventory(pid, { page: 1 })
      if (!requests.isCurrent(requestSeq)) {
        return null
      }
      inventory.value = result
      onEntriesLoaded?.(result.entries.map(entry => entry.structure))
      return result
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return null
      }
      inventory.value = null
      loadError.value = true
      loadErrorDetail.value = resolveTargetErrorMessage(cause, '')
      return null
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  async function loadMore(): Promise<ProjectStructureInventory | null> {
    const current = inventory.value
    const pid = toValue(projectId)
    if (!current || !pid || !current.hasMoreTargets || loadingMore.value) {
      return current
    }
    const nextPage = current.nextPage ?? current.page + 1
    const requestSeq = requests.next()
    loadingMore.value = true
    loadMoreError.value = ''
    try {
      const result = await loadProjectStructureInventory(pid, {
        page: nextPage,
        pageSize: current.pageSize
      })
      if (!requests.isCurrent(requestSeq)) {
        return null
      }
      const merged = mergeProjectStructureInventories(current, result)
      inventory.value = merged
      onEntriesLoaded?.(result.entries.map(entry => entry.structure))
      return merged
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return null
      }
      loadMoreError.value = resolveTargetErrorMessage(cause, '')
      return current
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loadingMore.value = false
      }
    }
  }

  return {
    inventory,
    loading,
    loadingMore,
    loadError,
    loadErrorDetail,
    loadMoreError,
    loadFirst,
    loadMore,
    reset
  }
}
