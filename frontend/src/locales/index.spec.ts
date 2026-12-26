import { afterEach, describe, expect, it, vi } from 'vitest'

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

describe('locales 入口存储容错', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('localStorage getter 抛错时仍可导入并切换语言', async () => {
    const restore = installThrowingGetter()
    try {
      vi.resetModules()
      const mod = await import('./index')
      expect(mod.getLocale()).toBe('zh-CN')
      expect(() => mod.setLocale('en-US')).not.toThrow()
      expect(mod.getLocale()).toBe('en-US')
      expect(document.documentElement.getAttribute('lang')).toBe('en')
    } finally {
      restore()
    }
  })

  it('localStorage 方法抛错时仍可导入并切换语言', async () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('test denied', 'SecurityError')
      })
    }
    vi.resetModules()
    const mod = await import('./index')
    expect(mod.getLocale()).toBe('zh-CN')
    expect(() => mod.setLocale('en-US')).not.toThrow()
    expect(mod.getLocale()).toBe('en-US')
  })

  it('正常存储下记住上次选择的语言', async () => {
    window.localStorage.setItem('cpumodel_locale', 'en-US')
    vi.resetModules()
    const mod = await import('./index')
    expect(mod.getLocale()).toBe('en-US')
    mod.setLocale('zh-CN')
    expect(window.localStorage.getItem('cpumodel_locale')).toBe('zh-CN')
    expect(document.documentElement.getAttribute('lang')).toBe('zh')
  })
})
