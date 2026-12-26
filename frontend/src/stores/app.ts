import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { setLocale as syncI18nLocale } from '@/locales'

export type Locale = 'zh-CN' | 'en-US'
export type Theme = 'light' | 'dark'

export const LOCALE_STORAGE_KEY = 'cpumodel_locale'
export const THEME_STORAGE_KEY = 'cpumodel_theme'

const getInitialLocale = (): Locale => {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY) === 'en-US' ? 'en-US' : 'zh-CN'
  } catch {
    // 隐私模式等禁用存储的场景：退回默认中文。
    return 'zh-CN'
  }
}

/**
 * 主题初值。默认浅色，只有用户显式保存过 `dark` 才进入暗色；
 * 无偏好、值非法、localStorage 不可用（隐私模式）一律浅色，
 * 与 `index.html` 的首屏脚本保持同一口径，避免刷新闪屏。
 * 刻意不跟随 `prefers-color-scheme`：演示与验收截图需要一致观感。
 */
export const resolveInitialTheme = (): Theme => {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

const getInitialTheme = (): Theme => resolveInitialTheme()

export const useAppStore = defineStore('app', () => {
  // State
  const locale = ref<Locale>(getInitialLocale())
  const theme = ref<Theme>(getInitialTheme())
  const collapsed = ref(false)
  const loading = ref(false)

  // Getters
  const isDark = computed(() => theme.value === 'dark')
  const isCollapsed = computed(() => collapsed.value)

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
    try {
      localStorage.setItem(THEME_STORAGE_KEY, newTheme)
    } catch {
      // 存储不可用时仅本次会话生效，不阻断界面切换。
    }
  }

  const toggleTheme = () => {
    setTheme(theme.value === 'light' ? 'dark' : 'light')
  }

  const setCollapsed = (value: boolean) => {
    collapsed.value = value
  }

  const toggleCollapsed = () => {
    collapsed.value = !collapsed.value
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
