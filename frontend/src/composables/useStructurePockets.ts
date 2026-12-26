import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { listPockets, selectPocket } from '@/api/targets'
import { findSelectedPocket, sortPocketsByScore } from '@/domain/targets'
import { useRequestSequence } from '@/composables/useRequestSequence'
import type { PocketSummary } from '@/types/targets'

/** 列表加载结果：选定后的重拉必须确认确实加载成功，不能吞掉失败或被新请求抢先。 */
export type PocketLoadResult = 'loaded' | 'stale' | 'failed'

/** 选定操作的结果：调用方只在 selected 时确认成功；busy/stale 静默，unconfirmed 需提示未确认。 */
export type PocketSelectResult = 'selected' | 'busy' | 'stale' | 'failed' | 'unconfirmed'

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
  /** 选定请求已被接受、但重拉失败/过期/结果不符时的未确认反馈。 */
  const selectionUnconfirmed: Ref<boolean> = ref(false)
  const listRequests = useRequestSequence()
  const selectRequests = useRequestSequence()

  // 切换结构：同步清空旧结构列表与反馈，旧选定/加载回执全部作废，并释放旧结构的在途锁。
  watch(
    structureId,
    () => {
      selectRequests.invalidate()
      listRequests.invalidate()
      selectingId.value = ''
      loading.value = false
      error.value = ''
      selectionUnconfirmed.value = false
      pockets.value = []
    },
    { flush: 'sync' }
  )

  const sorted: ComputedRef<PocketSummary[]> = computed(() => sortPocketsByScore(pockets.value))
  const selected: ComputedRef<PocketSummary | null> = computed(() => findSelectedPocket(pockets.value))

  async function load(): Promise<PocketLoadResult> {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return 'stale'
    }
    const requestSeq = listRequests.next()
    loading.value = true
    error.value = ''
    selectionUnconfirmed.value = false
    try {
      const response = await listPockets(requestedStructureId)
      // 路由切换结构后迟到的旧响应不能覆盖新结构的数据。
      if (!listRequests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      pockets.value = response.data.items
      return 'loaded'
    } catch {
      if (!listRequests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      error.value = 'load-failed'
      pockets.value = []
      return 'failed'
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
    selectionUnconfirmed.value = false
    try {
      await selectPocket(pocketId, true)
      if (!selectRequests.isCurrent(selectSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      const reloadResult = await load()
      if (!selectRequests.isCurrent(selectSeq) || requestedStructureId !== structureId.value) {
        return 'stale'
      }
      // 重拉失败、被新请求抢先或结果与用户所选的 pocket 不符：不能报告已确认。
      if (reloadResult !== 'loaded' || selected.value?.id !== pocketId) {
        selectionUnconfirmed.value = true
        return 'unconfirmed'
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

  return {
    pockets,
    sorted,
    selected,
    loading,
    error,
    selectingId,
    selectionUnconfirmed,
    load,
    select
  }
}
