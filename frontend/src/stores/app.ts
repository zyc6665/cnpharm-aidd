import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { setLocale as syncI18nLocale } from '@/locales'
import { safeLocalStorage } from '@/utils/safe-storage'

export type Locale = 'zh-CN' | 'en-US'
export type Theme = 'light' | 'dark'

export const LOCALE_STORAGE_KEY = 'cpumodel_locale'
export const THEME_STORAGE_KEY = 'cpumodel_theme'

const getInitialLocale = (): Locale => {
  // 隐私模式等禁用存储的场景：安全封装返回 null，退回默认中文。
  return safeLocalStorage.getItem(LOCALE_STORAGE_KEY) === 'en-US' ? 'en-US' : 'zh-CN'
}

/**
 * 主题初值。默认浅色，只有用户显式保存过 `dark` 才进入暗色；
 * 无偏好、值非法、localStorage 不可用（隐私模式）一律浅色，
 * 与 `index.html` 的首屏脚本保持同一口径，避免刷新闪屏。
 * 刻意不跟随 `prefers-color-scheme`：演示与验收截图需要一致观感。
 */
export const resolveInitialTheme = (): Theme => {
  return safeLocalStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
}

const getInitialTheme = (): Theme => resolveInitialTheme()

export const useAppStore = defineStore('app', () => {
  // State
  const locale = ref<Locale>(getInitialLocale())
  const theme = ref<Theme>(getInitialTheme())
  const collapsed = ref(false)
  const loading = ref(false)
  /**
   * 管理后台需要更宽的内容区，进入 /admin 时自动收起全局导航。
   * 这里刻意不改写持久化的 `collapsed` 偏好：刷新或关闭标签页时若把管理区的
   * 临时折叠态写进 localStorage，会永久覆盖用户在普通工作区选择的展开状态。
   * 管理区改用独立、不持久化的有效折叠态：`adminCollapsedOverride ?? true`；
   * 离开 /admin 时清空，自然恢复持久化的 `collapsed`。
   */
  const adminLayoutActive = ref(false)
  const adminCollapsedOverride = ref<boolean | null>(null)

  // Getters
  const isDark = computed(() => theme.value === 'dark')
  const isCollapsed = computed(() =>
    adminLayoutActive.value
      ? (adminCollapsedOverride.value ?? true)
      : collapsed.value
  )

  // Actions
  const setLocale = (newLocale: Locale) => {
    locale.value = newLocale
    syncI18nLocale(newLocale)
  }

  const toggleLocale = () => {
    setLocale(locale.value === 'zh-CN' ? 'en-US' : 'zh-CN')
  }

  const setTheme = (newTheme: Theme) => {
    theme.value = newTheme
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', newTheme)
    }
    // 不写存储的话，用户切到暗色后刷新一次就回浅色——这是评审时发现的缺陷。
    // 存储不可用时仅本次会话生效，不阻断界面切换。
    safeLocalStorage.setItem(THEME_STORAGE_KEY, newTheme)
  }

  const toggleTheme = () => {
    setTheme(theme.value === 'light' ? 'dark' : 'light')
  }

  const setCollapsed = (value: boolean) => {
    // 管理区内的手动切换只改本次会话的覆盖态，不污染持久化偏好。
    if (adminLayoutActive.value) {
      adminCollapsedOverride.value = value
      return
    }
    collapsed.value = value
  }

  const toggleCollapsed = () => {
    if (adminLayoutActive.value) {
      adminCollapsedOverride.value = !isCollapsed.value
      return
    }
    collapsed.value = !collapsed.value
  }

  const enterAdminLayout = () => {
    if (adminLayoutActive.value) return
    adminLayoutActive.value = true
    adminCollapsedOverride.value = null
  }

  const exitAdminLayout = () => {
    adminLayoutActive.value = false
    adminCollapsedOverride.value = null
  }

  const setLoading = (value: boolean) => {
    loading.value = value
  }

  return {
    // State
    locale,
    theme,
    collapsed,
    loading,
    adminLayoutActive,
    adminCollapsedOverride,
    // Getters
    isDark,
    isCollapsed,
    // Actions
    setLocale,
    toggleLocale,
    setTheme,
    toggleTheme,
    setCollapsed,
    toggleCollapsed,
    enterAdminLayout,
    exitAdminLayout,
    setLoading
  }
}, {
  persist: {
    // 主题不进 `app` 持久化：旧版本会把默认暗色一起写进 `app` 存储，
    // 若继续从那里恢复，会覆盖用户在 `cpumodel_theme` 里的显式选择。
    // 主题唯一真源是 `cpumodel_theme`（setTheme 写入，首屏脚本读取）。
    pick: ['locale', 'collapsed']
  }
})
