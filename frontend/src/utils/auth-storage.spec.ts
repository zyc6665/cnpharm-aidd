import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearAuthStorage, AUTH_CLEARED_EVENT } from './auth-storage'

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

describe('auth-storage 清理容错', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('清理历史遗留 token 并广播认证失效事件', () => {
    localStorage.setItem('cpumodel_token', 'legacy-access')
    localStorage.setItem('cpumodel_refresh_token', 'legacy-refresh')
    const listener = vi.fn()
    window.addEventListener(AUTH_CLEARED_EVENT, listener)

    clearAuthStorage()

    expect(localStorage.getItem('cpumodel_token')).toBeNull()
    expect(localStorage.getItem('cpumodel_refresh_token')).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(AUTH_CLEARED_EVENT, listener)
  })

  it('localStorage getter 抛 SecurityError 时仍广播清理事件', () => {
    const listener = vi.fn()
    window.addEventListener(AUTH_CLEARED_EVENT, listener)
    const restore = installThrowingGetter()
    try {
      expect(() => clearAuthStorage()).not.toThrow()
      expect(listener).toHaveBeenCalledTimes(1)
    } finally {
      restore()
      window.removeEventListener(AUTH_CLEARED_EVENT, listener)
    }
  })

  it('removeItem 抛错时仍广播清理事件', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('test denied', 'SecurityError')
    })
    const listener = vi.fn()
    window.addEventListener(AUTH_CLEARED_EVENT, listener)

    expect(() => clearAuthStorage()).not.toThrow()
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(AUTH_CLEARED_EVENT, listener)
  })
})
