<template>
  <AuthShell :title="t('auth.ssoTitle')" :description="providerLabel">
    <div class="sso-callback">
      <a-spin v-if="processing" size="large" />
      <p v-if="processing" class="sso-callback__tip">
        {{ t('auth.ssoCallbackProcessing') }}
      </p>

      <template v-else-if="failed">
        <a-alert
          type="error"
          show-icon
          :message="t('auth.ssoCallbackFailed')"
          :description="errorDetail"
        />
        <a-button class="sso-callback__back" type="primary" block size="large" @click="backToLogin">
          {{ t('auth.reauthenticate') }}
        </a-button>
      </template>
    </div>
  </AuthShell>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import AuthShell from '@/components/auth/AuthShell.vue'
  import { useUserStore } from '@/stores'
  import type { AxiosError } from 'axios'
  import { buildErrorDisplayMessage } from '@/api/request'
  import { completeOidcLogin, completePortalLogin } from '@/api/auth'
  import type { ApiError } from '@/types/api'
  import { consumeSsoRedirect } from '@/utils/sso'

  type SsoProvider = 'portal' | 'oidc'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const userStore = useUserStore()

  const processing = ref(true)
  const failed = ref(false)
  const errorDetail = ref('')

  const provider = computed<SsoProvider>(() => {
    return route.meta.ssoProvider === 'portal' ? 'portal' : 'oidc'
  })
  const providerLabel = computed(() =>
    provider.value === 'portal' ? t('auth.ssoPortal') : t('auth.ssoOidc')
  )

  function firstQuery(...keys: string[]): string {
    for (const key of keys) {
      const raw = route.query[key]
      const value = Array.isArray(raw) ? raw[0] : raw
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
  }

  const backToLogin = () => {
    router.replace({ name: 'Login' })
  }

  onMounted(async () => {
    // 门户若直接回传错误，不再调用后端，避免二次报错。
    // 只认 OAuth 标准错误参数；门户的通用 message 字段可能承载正常信息。
    const callbackError = firstQuery('error', 'error_description')
    const code = firstQuery('code', 'authCode')
    const state = firstQuery('state')
    if (callbackError) {
      failed.value = true
      errorDetail.value = callbackError
      processing.value = false
      return
    }
    if (!code || !state) {
      failed.value = true
      errorDetail.value = t('auth.ssoCallbackInvalid')
      processing.value = false
      return
    }

    try {
      const res = provider.value === 'portal'
        ? await completePortalLogin({ code, state })
        : await completeOidcLogin({ code, state })
      userStore.applySsoLogin(res.data)
      message.success(t('auth.loginSuccess'))
      // 回调地址必须 replace，避免后退再次消费一次性 code。
      router.replace(consumeSsoRedirect() || '/workspace')
    } catch (error) {
      failed.value = true
      // 联调期需要看到「令牌端点失败码」「state 校验失败」等后端原因。
      errorDetail.value = buildErrorDisplayMessage(error as AxiosError<ApiError>)
    } finally {
      processing.value = false
    }
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .sso-callback {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 24px 0;
  }

  .sso-callback__tip {
    margin: 0;
    color: @text-color-secondary;
  }

  .sso-callback__back {
    margin-top: 8px;
  }
</style>
