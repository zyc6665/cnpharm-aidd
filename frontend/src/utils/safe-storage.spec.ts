import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeLocalStorage, createSafeStorage } from './safe-storage'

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

describe('safeLocalStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    try {
      window.localStorage.clear()
    } catch {
      // getter 已被恢复，正常应可清理。
    }
  })

  it('正常存储可读写删除', () => {
    expect(safeLocalStorage.setItem('k', 'v')).toBe(true)
    expect(safeLocalStorage.getItem('k')).toBe('v')
    expect(safeLocalStorage.removeItem('k')).toBe(true)
    expect(safeLocalStorage.getItem('k')).toBeNull()
  })

  it('localStorage getter 抛 SecurityError 时返回空值且不抛错', () => {
    const restore = installThrowingGetter()
    try {
      expect(safeLocalStorage.getItem('k')).toBeNull()
      expect(safeLocalStorage.setItem('k', 'v')).toBe(false)
      expect(safeLocalStorage.removeItem('k')).toBe(false)

      const storage = createSafeStorage()
      expect(storage.getItem('k')).toBeNull()
      expect(storage.length).toBe(0)
      expect(storage.key(0)).toBeNull()
      expect(() => storage.setItem('k', 'v')).not.toThrow()
      expect(() => storage.removeItem('k')).not.toThrow()
      expect(() => storage.clear()).not.toThrow()
    } finally {
      restore()
    }
  })

  it('getItem/setItem/removeItem 抛错时静默降级', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('test denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('test denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('test denied', 'SecurityError')
    })

    expect(safeLocalStorage.getItem('k')).toBeNull()
    expect(safeLocalStorage.setItem('k', 'v')).toBe(false)
    expect(safeLocalStorage.removeItem('k')).toBe(false)

    const storage = createSafeStorage()
    expect(() => storage.setItem('k', 'v')).not.toThrow()
    expect(() => storage.removeItem('k')).not.toThrow()
    expect(storage.getItem('k')).toBeNull()
  })
})
