import { ref, watch, type Ref } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { message } from 'ant-design-vue'
import { useI18n } from 'vue-i18n'
import { normalizeQueryText } from '@/domain/targets/project-attribution'
import type { ProteinDetail, TargetSummary } from '@/types/targets'

interface TargetCreateEntryOptions {
  projectId: Ref<string>
  reload: () => void | Promise<void>
  onPrepareShortcut?: () => void
}

/** 新建靶点弹窗入口（仅靶点 / 含首条蛋白）与创建完成后的刷新/跳转。 */
export function useTargetCreateEntry(options: TargetCreateEntryOptions) {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const createModalOpen = ref(false)
  const openWithProtein = ref(false)

  function openCreateModal(): void {
    openWithProtein.value = false
    createModalOpen.value = true
  }

  function openCreateModalWithProtein(): void {
    openWithProtein.value = true
    createModalOpen.value = true
  }

  /** 靶点已落库、蛋白可能还在保存：先刷新列表，取消后也能看到刚建的靶点。 */
  function handleTargetCreatedEarly(): void {
    void options.reload()
  }

  async function handleTargetCreated(target: TargetSummary, protein?: ProteinDetail): Promise<void> {
    message.success(
      protein
        ? t('targets.list.createAndAddProteinSuccess')
        : t('targets.list.createSuccess')
    )
    await router.push({
      name: 'TargetDetail',
      params: { targetId: target.id },
      query: options.projectId.value ? { project_id: options.projectId.value } : undefined
    })
  }

  function openPreparedCreateTarget(): void {
    openWithProtein.value = true
    createModalOpen.value = true
  }

  function consumeQueryKeys(keys: readonly string[]): boolean {
    const currentQuery = route.query ?? {}
    const hasTargetKey = keys.some(key => normalizeQueryText(currentQuery[key]) !== '')
    if (!hasTargetKey) {
      return false
    }
    const nextQuery: Record<string, unknown> = { ...currentQuery }
    for (const key of keys) {
      delete nextQuery[key]
    }
    void router.replace({
      path: route.path || `/projects/${options.projectId.value}/targets`,
      query: nextQuery as LocationQueryRaw
    })
    return true
  }

  // 快捷入口：?prepare=1 打开结构准备对话框，?create=with-protein 打开含首条蛋白弹窗；
  // 消费后移除参数，取消/刷新不会反复弹出。
  watch(
    () => [normalizeQueryText(route.query?.prepare), normalizeQueryText(route.query?.create)] as const,
    ([prepare, create]) => {
      if (prepare === '1') {
        consumeQueryKeys(['prepare'])
        options.onPrepareShortcut?.()
      } else if (create === 'with-protein') {
        consumeQueryKeys(['create'])
        openCreateModalWithProtein()
      }
    },
    { immediate: true }
  )

  return {
    consumeQueryKeys,
    createModalOpen,
    openWithProtein,
    openCreateModal,
    openCreateModalWithProtein,
    handleTargetCreatedEarly,
    handleTargetCreated,
    openPreparedCreateTarget
  }
}
