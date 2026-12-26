import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import type { UserInfo, LoginParams, LoginResponse } from '@/types/models'
import {
  changePassword as apiChangePassword,
  updateUserProfile
} from '@/api/users'
import { normalizeUserInfo } from '@/utils/user-normalization'
import {
  login as apiLogin,
  logout as apiLogout,
  getCurrentUser
} from '@/api/auth'
import { AUTH_CLEARED_EVENT, clearTokens } from '@/api/request'
import { getCsrfToken } from '@/utils/cookies'
import { classifyLogoutError, type LogoutOutcome } from '@/domain/auth/logout'

export const useUserStore = defineStore('user', () => {
  // State：不再持有 access/refresh token，登录态以 Cookie 会话 + userInfo 为准
  const userInfo = ref<UserInfo | null>(null)
  const loading = ref(false)
  const authReady = ref(false)
  let bootstrapPromise: Promise<UserInfo | null> | null = null

  // Getters
  const isLoggedIn = computed(() => !!userInfo.value)
  const isAuthenticated = isLoggedIn
  const user = computed(() => normalizeUserInfo(userInfo.value))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const username = computed(() => user.value?.username || '')
  const userRole = computed(() => user.value?.role || 'user')
  const avatar = computed(() => user.value?.avatar || '')

  // Aliases for backwards compatibility
  const role = computed(() => userRole.value)

  const clearLocalAuthState = () => {
    userInfo.value = null
    authReady.value = true
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_CLEARED_EVENT, clearLocalAuthState)
    onScopeDispose(() => {
      window.removeEventListener(AUTH_CLEARED_EVENT, clearLocalAuthState)
    })
  }

  // Actions
  const login = async (params: LoginParams) => {
    loading.value = true
    try {
      const res = await apiLogin(params)
      // 清理历史遗留 token，再写入用户信息
      clearTokens()
      userInfo.value = normalizeUserInfo(res.data.user)
      authReady.value = true
      return res.data
    } finally {
      loading.value = false
    }
  }

  /**
   * 单点登录回调已由后端种下 Cookie 并返回用户信息，直接落 store，
   * 避免再打一次 /users/me（回调 code 一次性，失败重试成本高）。
   */
  const applySsoLogin = (response: LoginResponse) => {
    clearTokens()
    userInfo.value = normalizeUserInfo(response.user)
    authReady.value = true
    return userInfo.value
  }

  /**
   * 启动时恢复会话：后端 Cookie 对 JS 不可见，因此用可读的 CSRF Cookie
   * 判断「可能已有会话」，再通过 GET /users/me 校验并恢复用户信息。
   * 没有 token 也能恢复；没有 CSRF Cookie 时直接视为未登录，避免公开页 401。
   */
  const bootstrapAuthState = async (force = false) => {
    if (!force && authReady.value) {
      return userInfo.value
    }

    if (bootstrapPromise) {
      return bootstrapPromise
    }

    bootstrapPromise = (async () => {
      if (!getCsrfToken()) {
        userInfo.value = null
        authReady.value = true
        return null
      }

      loading.value = true
      try {
        const res = await getCurrentUser({ silent: true, skipAuthRedirect: true })
        userInfo.value = normalizeUserInfo(res.data)
        return userInfo.value
      } catch {
        userInfo.value = null
        return null
      } finally {
        loading.value = false
        authReady.value = true
      }
    })()

    try {
      return await bootstrapPromise
    } finally {
      bootstrapPromise = null
    }
  }

  const logout = async (): Promise<LogoutOutcome> => {
    let outcome: LogoutOutcome = 'completed'
    try {
      await apiLogout()
    } catch (error) {
      // 401：会话已失效，按退出成功处理。
      // 超时/网络中断/5xx：本地态仍要清，但服务端 Cookie 可能仍有效，不能虚报成功。
      outcome = classifyLogoutError(error)
    } finally {
      clearTokens()
      clearLocalAuthState()
    }
    return outcome
  }

  const fetchUserInfo = async () => {
    loading.value = true
    try {
      const res = await getCurrentUser()
      userInfo.value = normalizeUserInfo(res.data)
      return res.data
    } catch {
      // 会话无效，清除状态
      clearTokens()
      clearLocalAuthState()
      return null
    } finally {
      loading.value = false
      authReady.value = true
    }
  }

  const updateUserInfo = (info: Partial<UserInfo>) => {
    if (userInfo.value) {
      userInfo.value = normalizeUserInfo({ ...userInfo.value, ...info })
    }
  }

  // 更新个人资料
  const updateProfile = async (data: { username?: string; avatar_url?: string }) => {
    const res = await updateUserProfile({
      avatar_url: data.avatar_url
    })
    userInfo.value = normalizeUserInfo({
      ...userInfo.value,
      ...res.data
    })
    return res.data
  }

  // 修改密码
  const changePassword = async (oldPassword: string, newPassword: string) => {
    await apiChangePassword({
      old_password: oldPassword,
      new_password: newPassword
    })
    return true
  }

  return {
    // State
    userInfo,
    loading,
    authReady,
    // Getters
    isLoggedIn,
    isAuthenticated,
    isAdmin,
    username,
    userRole,
    avatar,
    // Aliases
    user,
    role,
    // Actions
    login,
    applySsoLogin,
    logout,
    fetchUserInfo,
    bootstrapAuthState,
    updateUserInfo,
    // Additional actions
    updateProfile,
    changePassword
  }
}, {
  persist: {
    pick: ['userInfo']
  }
})
