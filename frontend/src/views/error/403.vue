<template>
  <AppErrorState
    code="403"
    :title="t('error.forbidden')"
    :description="description"
    :action-text="actionText"
    :to="target"
  />
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import { useUserStore } from '@/stores'
  import { readHistoryBack, resolveBackTarget } from '@/domain/navigation/back'
  import { stripAppBase } from '@/utils/app-base'
  import { safeInternalPath } from '@/utils/sso'

  const { t } = useI18n()
  const route = useRoute()
  const userStore = useUserStore()

  /** 403 自身路径（含查询串、hash、二级目录前缀）不能作为返回目标或来源展示。 */
  function isForbiddenSelfPath(path: string): boolean {
    const pathname = (path.split('#')[0] || '').split('?')[0] || '/'
    const normalized = stripAppBase(pathname).replace(/\/+$/, '') || '/'
    return normalized === '/403'
  }

  const queryReturnPath = computed(() => {
    for (const key of ['from', 'returnTo', 'return_to', 'redirect', 'back']) {
      const raw = route.query?.[key]
      const value = Array.isArray(raw) ? raw[0] : raw
      const safe = safeInternalPath(value)
      if (safe && !isForbiddenSelfPath(safe)) {
        return safe
      }
    }
    return ''
  })

  const fallbackPath = computed(() => (userStore.isLoggedIn ? '/workspace' : '/'))

  const safeHistoryBack = computed(() => {
    if (typeof window === 'undefined') {
      return null
    }
    const back = readHistoryBack(window.history.state)
    if (!back || isForbiddenSelfPath(back)) {
      return null
    }
    return back
  })

  /**
   * 安全返回上一页：历史里有合法且不同于当前页的来路才按「上一页」返回；
   * 历史缺失或被过滤时，使用合法的站内来源路径；都没有则回退工作台或首页，
   * 避免直接打开链接或误带 ?from=/403 时原地打转。
   */
  const backDecision = computed(() => {
    if (safeHistoryBack.value) {
      const decision = resolveBackTarget({
        historyBack: safeHistoryBack.value,
        currentPath: route.fullPath || '',
        fallback: queryReturnPath.value || fallbackPath.value
      })
      if (decision.mode === 'back') {
        return decision
      }
    }
    if (queryReturnPath.value) {
      return { mode: 'back' as const, to: queryReturnPath.value }
    }
    return { mode: 'push' as const, to: fallbackPath.value }
  })

  const target = computed(() => backDecision.value.to)

  const sourcePath = computed(() => {
    if (queryReturnPath.value) {
      return queryReturnPath.value
    }
    return backDecision.value.mode === 'back' ? backDecision.value.to : ''
  })

  const actionText = computed(() => {
    if (backDecision.value.mode === 'back') {
      return t('error.backToPrevious')
    }
    return userStore.isLoggedIn ? t('error.backToWorkspace') : t('error.backHome')
  })

  const description = computed(() => {
    const base = t('error.403.description')
    const source = sourcePath.value
      ? ` ${t('error.403.source', { path: sourcePath.value })}`
      : ''
    return `${base}${source} ${t('error.403.contactAdmin')}`
  })
</script>
