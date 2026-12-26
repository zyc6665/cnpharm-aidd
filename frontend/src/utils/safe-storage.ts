/**
 * 浏览器本地存储的容错封装。
 *
 * 隐私模式、企业策略或沙箱可能让 `window.localStorage` 的 getter 直接抛
 * SecurityError，或让 `getItem` / `setItem` / `removeItem` 抛错（配额、禁用）。
 * 直接写 `typeof localStorage !== 'undefined'` 也会触发 getter 抛错，因此所有
 * 启动期与会话清理期的访问都必须走这里：存储不可用时静默降级，不阻断页面渲染。
 */

function getLocalStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.localStorage ?? null
  } catch {
    return null
  }
}

export const safeLocalStorage = {
  getItem(key: string): string | null {
    const storage = getLocalStorage()
    if (!storage) return null
    try {
      return storage.getItem(key)
    } catch {
      return null
    }
  },

  setItem(key: string, value: string): boolean {
    const storage = getLocalStorage()
    if (!storage) return false
    try {
      storage.setItem(key, value)
      return true
    } catch {
      return false
    }
  },

  removeItem(key: string): boolean {
    const storage = getLocalStorage()
    if (!storage) return false
    try {
      storage.removeItem(key)
      return true
    } catch {
      return false
    }
  },
}

/**
 * 供 pinia-plugin-persistedstate 使用的 Storage 适配器。
 * 每次读写都延迟访问 `window.localStorage` 并捕获异常，避免插件初始化时
 * 因 localStorage getter 抛错导致整个应用挂载失败。
 */
export function createSafeStorage(): Storage {
  return {
    get length(): number {
      const storage = getLocalStorage()
      if (!storage) return 0
      try {
        return storage.length
      } catch {
        return 0
      }
    },
    clear(): void {
      const storage = getLocalStorage()
      if (!storage) return
      try {
        storage.clear()
      } catch {
        // 存储不可用时忽略。
      }
    },
    getItem(key: string): string | null {
      return safeLocalStorage.getItem(key)
    },
    key(index: number): string | null {
      const storage = getLocalStorage()
      if (!storage) return null
      try {
        return storage.key(index)
      } catch {
        return null
      }
    },
    removeItem(key: string): void {
      safeLocalStorage.removeItem(key)
    },
    setItem(key: string, value: string): void {
      safeLocalStorage.setItem(key, value)
    },
  }
}
