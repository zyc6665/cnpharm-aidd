import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { listPockets, selectPocket } from '@/api/targets'
import { findSelectedPocket, sortPocketsByScore } from '@/domain/targets'
import { useRequestSequence } from '@/composables/useRequestSequence'
import type { PocketSummary } from '@/types/targets'

/** 选定操作的结果：调用方只在 selected 时提示成功，busy/stale 一律静默。 */
export type PocketSelectResult = 'selected' | 'busy' | 'stale' | 'failed'

/**
 * 某结构下的口袋列表 + 选定（供既有 Pockets 页与「上游接力条」同源复用）。
 * 选定是「同结构内互斥」语义，故选定后整表重拉，避免本地 patch 漏掉后端连带规则。
 *
 * 列表加载与选定各自使用独立的请求序号：列表刷新不能作废在途选定的清理权，
 * 选定成功后的整表重拉也不能反过来让选定锁永远释放不掉。
 */
export function useStructurePockets(structureId: Ref<string>) {
  const pockets: Ref<PocketSummary[]> = ref([])
  const loading: Ref<boolean> = ref(false)
  const error: Ref<string> = ref('')
  const selectingId: Ref<string> = ref('')
  const listRequests = useRequestSequence()
  const selectRequests = useRequestSequence()

  // 切换结构：旧结构上的选定回执作废，并释放旧结构的在途锁（旧 finally 不再有清理权）。
  watch(structureId, () => {
    selectRequests.invalidate()
    selectingId.value = ''
  })

  const sorted: ComputedRef<PocketSummary[]> = computed(() => sortPocketsByScore(pockets.value))
  const selected: ComputedRef<PocketSummary | null> = computed(() => findSelectedPocket(pockets.value))

  async function load(): Promise<void> {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return
    }
    const requestSeq = listRequests.next()
    loading.value = true
    error.value = ''
    try {
      const response = await listPockets(requestedStructureId)
      // 路由切换结构后迟到的旧响应不能覆盖新结构的数据。
      if (!listRequests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return
      }
      pockets.value = response.data.items
    } catch {
      if (!listRequests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return
      }
      error.value = 'load-failed'
      pockets.value = []
    } finally {
      if (listRequests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  async function select(pocketId: string): Promise<PocketSelectResult> {
    if (selectingId.value) {
      return 'busy'
    }
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return 'stale'
    }
    const selectSeq = selectRequests.next()
    selectingId.value = pocketId
    error.value = ''
    try {
      await selectPocket(pocketId, true)
      if (!selectRequests.isCurrent(selectSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      await load()
      if (!selectRequests.isCurrent(selectSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      return 'selected'
    } catch {
      if (!selectRequests.isCurrent(selectSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      error.value = 'select-failed'
      return 'failed'
    } finally {
      if (selectRequests.isCurrent(selectSeq)) {
        selectingId.value = ''
      }
    }
  }

  return { pockets, sorted, selected, loading, error, selectingId, load, select }
}
