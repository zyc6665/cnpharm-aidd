import { createPinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSafeStorage } from '@/utils/safe-storage'
import { useAppStore } from '../app'

function installThrowingGetter(): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('test denied', 'SecurityError')
    },
  })
  return () => {
    if (original) {
      Object.defineProperty(window, 'localStorage', original)
    } else {
      delete (window as unknown as { localStorage?: Storage }).localStorage
    }
  }
}

function createAppStoreWithSafePersistence() {
  const pinia = createPinia()
  pinia.use(createPersistedState({ storage: createSafeStorage() }))
  setActivePinia(pinia)
  return useAppStore()
}

describe('pinia 持久化存储容错', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.documentElement.removeAttribute('data-theme')
  })

  it('localStorage getter 抛错时仍能创建持久化 store', () => {
    const store = createAppStoreWithSafePersistence()
    const restore = installThrowingGetter()
    try {
      // 模拟刷新后的 store 创建与主题写入都不应抛错。
      const refreshed = createAppStoreWithSafePersistence()
      expect(refreshed.theme).toBe('light')
      expect(() => refreshed.setTheme('dark')).not.toThrow()
      expect(refreshed.theme).toBe('dark')
      expect(store.theme).toBe('light')
    } finally {
      restore()
    }
  })

  it('getItem/setItem/removeItem 抛错时仍能创建并写入持久化 store', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('test denied', 'SecurityError')
      })
    }
    const store = createAppStoreWithSafePersistence()
    expect(store.theme).toBe('light')
    expect(() => store.setTheme('dark')).not.toThrow()
    expect(store.theme).toBe('dark')
  })
})
