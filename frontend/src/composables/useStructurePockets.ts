import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { listPockets, selectPocket } from '@/api/targets'
import { findSelectedPocket, sortPocketsByScore } from '@/domain/targets'
import { useRequestSequence } from '@/composables/useRequestSequence'
import type { PocketSummary } from '@/types/targets'

/**
 * 某结构下的口袋列表 + 选定（供既有 Pockets 页与「上游接力条」同源复用）。
 * 选定是「同结构内互斥」语义，故选定后整表重拉，避免本地 patch 漏掉后端连带规则。
 */
export function useStructurePockets(structureId: Ref<string>) {
  const pockets: Ref<PocketSummary[]> = ref([])
  const loading: Ref<boolean> = ref(false)
  const error: Ref<string> = ref('')
  const selectingId: Ref<string> = ref('')
  const requests = useRequestSequence()

  const sorted: ComputedRef<PocketSummary[]> = computed(() => sortPocketsByScore(pockets.value))
  const selected: ComputedRef<PocketSummary | null> = computed(() => findSelectedPocket(pockets.value))

  async function load(): Promise<void> {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    error.value = ''
    try {
      const response = await listPockets(requestedStructureId)
      // 路由切换结构后迟到的旧响应不能覆盖新结构的数据。
      if (!requests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return
      }
      pockets.value = response.data.items
    } catch {
      if (!requests.isCurrent(requestSeq) || requestedStructureId !== structureId.value) {
        return
      }
      error.value = 'load-failed'
      pockets.value = []
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  async function select(pocketId: string): Promise<void> {
    if (selectingId.value) {
      return
    }
    const requestSeq = requests.next()
    selectingId.value = pocketId
    error.value = ''
    try {
      await selectPocket(pocketId, true)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      await load()
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      error.value = 'select-failed'
    } finally {
      if (requests.isCurrent(requestSeq)) {
        selectingId.value = ''
      }
    }
  }

  return { pockets, sorted, selected, loading, error, selectingId, load, select }
}
