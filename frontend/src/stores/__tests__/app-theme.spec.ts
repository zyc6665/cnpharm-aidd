import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  THEME_STORAGE_KEY,
  resolveInitialTheme,
  useAppStore
} from '../app'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function readAppStoreSource(): string {
  return readFileSync(resolve(rootDir, 'src/stores/app.ts'), 'utf8')
}

describe('应用主题偏好', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('无偏好、非法值与存储不可用时回退浅色', () => {
    expect(resolveInitialTheme()).toBe('light')

    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    expect(resolveInitialTheme()).toBe('light')

    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    expect(resolveInitialTheme()).toBe('light')

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    expect(resolveInitialTheme()).toBe('light')
  })

  it('显式保存过暗色时返回暗色', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    expect(resolveInitialTheme()).toBe('dark')

    const appStore = useAppStore()
    expect(appStore.theme).toBe('dark')
    expect(appStore.isDark).toBe(true)
  })

  it('首访 store 默认浅色，存储禁用也不抛错', () => {
    const appStore = useAppStore()
    expect(appStore.theme).toBe('light')
    expect(appStore.isDark).toBe(false)

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    setActivePinia(createPinia())
    expect(useAppStore().theme).toBe('light')
  })

  it('切换暗色会写入 cpumodel_theme 与 DOM，刷新后仍为暗色', () => {
    const appStore = useAppStore()
    appStore.setTheme('dark')

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    // 模拟刷新：重新建 store，初值从存储恢复
    setActivePinia(createPinia())
    expect(useAppStore().theme).toBe('dark')

    appStore.setTheme('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('存储写入失败时仍能切换当前会话主题', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    const appStore = useAppStore()

    expect(() => appStore.setTheme('dark')).not.toThrow()
    expect(appStore.theme).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('主题不再走 app 持久化，避免旧版本默认暗色覆盖显式偏好', () => {
    const source = readAppStoreSource()
    expect(source).toContain("pick: ['locale', 'collapsed']")
    expect(source).not.toContain("pick: ['locale', 'theme', 'collapsed']")
  })
})
