import { ref, watch, type Ref } from 'vue'
import { listTargets } from '@/api/targets'
import { useRequestSequence } from '@/composables/useRequestSequence'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type { TargetSummary } from '@/types/targets'

export const DEFAULT_TARGET_PAGE_SIZE = 20

/** 靶点列表数据与分页（含切项目重拉、迟到响应与请求序号守卫）。 */
export function useTargetListData(projectId: Ref<string>) {
  const requests = useRequestSequence()
  const targets = ref<TargetSummary[]>([])
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(DEFAULT_TARGET_PAGE_SIZE)
  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')

  async function load(): Promise<void> {
    if (!projectId.value) {
      return
    }
    const requestSeq = requests.next()
    const requestedProjectId = projectId.value
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    try {
      const response = await listTargets(requestedProjectId, {
        page: page.value,
        page_size: pageSize.value
      })
      if (!requests.isCurrent(requestSeq) || requestedProjectId !== projectId.value) {
        return
      }
      // 直接链接/切项目时，只展示归属当前项目的记录，不串用其他项目数据。
      targets.value = response.data.items.filter(
        item => !item.project_id || item.project_id === requestedProjectId
      )
      total.value = response.data.total
    } catch (cause) {
      if (!requests.isCurrent(requestSeq) || requestedProjectId !== projectId.value) {
        return
      }
      loadError.value = true
      loadErrorDetail.value = resolveTargetErrorMessage(cause, '')
      targets.value = []
      total.value = 0
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  function handlePageChange(nextPage: number): void {
    page.value = nextPage
    void load()
  }

  watch(
    projectId,
    () => {
      page.value = 1
      void load()
    },
    { immediate: true }
  )

  return {
    targets,
    total,
    page,
    pageSize,
    loading,
    loadError,
    loadErrorDetail,
    load,
    handlePageChange
  }
}
