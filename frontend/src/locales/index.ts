import { createI18n } from 'vue-i18n'
import zhCN from './zh-CN'
import enUS from './en-US'
import { safeLocalStorage } from '@/utils/safe-storage'

export type Locale = 'zh-CN' | 'en-US'

const LOCALE_STORAGE_KEY = 'cpumodel_locale'

// 存储不可用（getter SecurityError / 方法抛错）时回退默认中文，不能阻断模块导入。
const savedLocale = safeLocalStorage.getItem(LOCALE_STORAGE_KEY)

const i18n = createI18n({
  legacy: false,
  locale: savedLocale === 'en-US' ? savedLocale : 'zh-CN',
  fallbackLocale: 'en-US',
  messages: {
    'zh-CN': zhCN,
    'en-US': enUS
  }
})

export const setLocale = (locale: Locale) => {
  i18n.global.locale.value = locale
  // 持久化失败只影响下次启动的语言，不阻断当前切换。
  safeLocalStorage.setItem(LOCALE_STORAGE_KEY, locale)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('lang', locale === 'zh-CN' ? 'zh' : 'en')
  }
}

export const getLocale = (): Locale => {
  return i18n.global.locale.value as Locale
}

export default i18n
