<template>
  <AuthShell :title="t('auth.login')">
    <a-form
      v-if="!configLoaded || passwordEnabled"
      ref="formRef"
      :model="formState"
      :rules="rules"
      layout="vertical"
      @finish="handleSubmit"
    >
          <a-form-item name="username" :label="t('auth.account')">
            <a-input
              v-model:value="formState.username"
              size="large"
              :placeholder="t('auth.validation.accountRequired')"
            >
              <template #prefix>
                <UserOutlined />
              </template>
            </a-input>
          </a-form-item>

          <a-form-item name="password" :label="t('auth.password')">
            <a-input-password
              v-model:value="formState.password"
              size="large"
              :placeholder="t('auth.validation.passwordRequired')"
            >
              <template #prefix>
                <LockOutlined />
              </template>
            </a-input-password>
          </a-form-item>

          <a-form-item>
            <a-checkbox v-model:checked="formState.remember">
              {{ t('auth.rememberMe') }}
            </a-checkbox>
          </a-form-item>

          <a-form-item>
            <a-button type="primary" html-type="submit" size="large" block :loading="loading">
              {{ t('auth.login') }}
            </a-button>
          </a-form-item>
    </a-form>

    <div v-if="hasSso" class="sso-section">
      <div v-if="passwordEnabled" class="sso-divider">
        <span>{{ t('auth.orDivider') }}</span>
      </div>
      <p class="sso-title">{{ t('auth.ssoTitle') }}</p>
      <a-button
        v-if="portalReady"
        class="sso-button"
        size="large"
        block
        :loading="ssoLoading === 'portal'"
        :disabled="!!ssoLoading && ssoLoading !== 'portal'"
        @click="startSso('portal')"
      >
        <template #icon>
          <SafetyOutlined />
        </template>
        {{ t('auth.ssoPortal') }}
      </a-button>
      <a-button
        v-if="oidcReady"
        class="sso-button"
        size="large"
        block
        :loading="ssoLoading === 'oidc'"
        :disabled="!!ssoLoading && ssoLoading !== 'oidc'"
        @click="startSso('oidc')"
      >
        <template #icon>
          <SafetyOutlined />
        </template>
        {{ t('auth.ssoOidc') }}
      </a-button>
    </div>

    <a-alert
      v-if="configLoaded && !passwordEnabled && !hasSso"
      type="warning"
      show-icon
      :message="t('auth.ssoUnavailable')"
    />
    <a-alert
      v-else-if="configLoaded && !passwordEnabled"
      class="sso-hint"
      type="info"
      show-icon
      :message="t('auth.passwordLoginDisabled')"
    />
  </AuthShell>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, reactive } from 'vue'
  import { useRouter, useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import type { FormInstance, Rule } from 'ant-design-vue/es/form'
  import {
    UserOutlined,
    LockOutlined,
    SafetyOutlined
  } from '@ant-design/icons-vue'
  import AuthShell from '@/components/auth/AuthShell.vue'
  import { useUserStore } from '@/stores'
  import {
    getAuthConfig,
    startOidcLogin,
    startPortalLogin,
    type AuthConfig
  } from '@/api/auth'
  import { saveSsoRedirect } from '@/utils/sso'

  type SsoProvider = 'portal' | 'oidc'

  const router = useRouter()
  const route = useRoute()
  const { t } = useI18n()
  const userStore = useUserStore()

  const formRef = ref<FormInstance>()
  const loading = ref(false)
  const ssoLoading = ref<SsoProvider | ''>('')
  const configLoaded = ref(false)
  const authConfig = ref<AuthConfig | null>(null)

  // 配置接口异常时回退为「账号密码可用」，避免把用户锁在门外。
  const passwordEnabled = computed(
    () => authConfig.value?.password_login_enabled !== false
  )
  const portalReady = computed(
    () => !!authConfig.value?.portal?.enabled && authConfig.value.portal.configured !== false
  )
  const oidcReady = computed(
    () => !!authConfig.value?.oidc?.enabled && authConfig.value.oidc.configured !== false
  )
  const hasSso = computed(() => portalReady.value || oidcReady.value)

  const formState = reactive({
    username: '',
    password: '',
    remember: true
  })

  const rules: Record<string, Rule[]> = {
    username: [
      { required: true, message: t('auth.validation.accountRequired'), trigger: 'blur' }
    ],
    password: [
      { required: true, message: t('auth.validation.passwordRequired'), trigger: 'blur' }
    ]
  }

  const handleSubmit = async () => {
    loading.value = true
    try {
      await userStore.login({
        username: formState.username,
        password: formState.password,
        remember: formState.remember
      })
      message.success(t('auth.loginSuccess'))
      const redirect = route.query.redirect as string
      router.push(redirect || '/')
    } catch {
      // 错误已在请求层处理
    } finally {
      loading.value = false
    }
  }

  const startSso = async (provider: SsoProvider) => {
    if (ssoLoading.value) return
    ssoLoading.value = provider
    try {
      const res = provider === 'portal'
        ? await startPortalLogin()
        : await startOidcLogin()
      // 门户 state 绑定在 Cookie 里，跳转前的站内目标则暂存到 sessionStorage。
      saveSsoRedirect(route.query.redirect)
      window.location.assign(res.data.authorize_url)
    } catch {
      ssoLoading.value = ''
      message.error(t('auth.ssoStartFailed'))
    }
  }

  onMounted(async () => {
    try {
      const res = await getAuthConfig({ silent: true, skipAuthRedirect: true })
      authConfig.value = res.data
    } catch {
      // 配置不可用时保留账号密码登录（后端仍会做最终校验）。
    } finally {
      configLoaded.value = true
    }
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  :deep(.ant-btn-primary) {
    background: @accent-color;
    border-color: @accent-color;

    &:hover {
      background: @accent-color-hover;
      border-color: @accent-color-hover;
    }
  }

  .sso-section {
    margin-top: 8px;
  }

  .sso-divider {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 8px 0 16px;
    color: @text-color-secondary;
    font-size: 12px;

    &::before,
    &::after {
      content: '';
      flex: 1;
      height: 1px;
      background: @border-color-base;
    }
  }

  .sso-title {
    margin: 0 0 12px;
    color: @text-color-secondary;
    font-size: 13px;
    text-align: center;
  }

  .sso-button {
    margin-bottom: 12px;
  }

  .sso-hint {
    margin-top: 4px;
  }
</style>
