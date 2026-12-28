<template>
  <AppErrorState
    code="404"
    :title="t('error.notFound')"
    :description="t('error.404.description')"
    :action-text="actionText"
    :to="target"
  />
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import { useUserStore } from '@/stores'

  const { t } = useI18n()
  const userStore = useUserStore()

  // 按实际登录态给出下一步：已登录回工作台，未登录去登录页。
  const target = computed(() => (userStore.isLoggedIn ? '/workspace' : '/login'))
  const actionText = computed(() =>
    userStore.isLoggedIn ? t('error.backToWorkspace') : t('error.goToLogin')
  )
</script>
