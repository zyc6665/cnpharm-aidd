import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  getCurrentUser: vi.fn(),
}))

vi.mock('@/api/auth', () => ({
  login: apiMocks.login,
  logout: apiMocks.logout,
  getCurrentUser: apiMocks.getCurrentUser,
}))

import { useUserStore } from '../user'

function seedLoggedInUser() {
  const store = useUserStore()
  store.userInfo = {
    id: 'u-1',
    username: 'alice',
    display_name: 'Alice',
    role: 'user',
    status: 'active',
  } as never
  return store
}

describe('用户 store 退出登录', () => {
  beforeEach(() => {
    localStorage.clear()
    apiMocks.login.mockReset()
    apiMocks.logout.mockReset()
    apiMocks.getCurrentUser.mockReset()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('服务端注销成功时返回 completed 并清本地态', async () => {
    apiMocks.logout.mockResolvedValue({ code: 200, data: null })
    const store = seedLoggedInUser()

    const outcome = await store.logout()

    expect(outcome).toBe('completed')
    expect(apiMocks.logout).toHaveBeenCalledTimes(1)
    expect(store.userInfo).toBeNull()
  })

  it('服务端返回 401 时按已失效处理，同样视为退出成功', async () => {
    apiMocks.logout.mockRejectedValue({ response: { status: 401 } })
    const store = seedLoggedInUser()

    const outcome = await store.logout()

    expect(outcome).toBe('already_invalid')
    expect(store.userInfo).toBeNull()
  })

  it('退出接口超时时返回 local_only，本地态清理但会话状态未知', async () => {
    apiMocks.logout.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' })
    const store = seedLoggedInUser()

    const outcome = await store.logout()

    expect(outcome).toBe('local_only')
    expect(store.userInfo).toBeNull()
  })

  it('退出接口 5xx 时返回 local_only，不虚报成功', async () => {
    apiMocks.logout.mockRejectedValue({ response: { status: 503, data: { detail: 'unavailable' } } })
    const store = seedLoggedInUser()

    const outcome = await store.logout()

    expect(outcome).toBe('local_only')
    expect(store.userInfo).toBeNull()
  })

  it('存储清理抛错时仍清内存用户态并返回结果', async () => {
    apiMocks.logout.mockRejectedValue({ response: { status: 500 } })
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('test denied', 'SecurityError')
      })
    }
    const store = seedLoggedInUser()

    await expect(store.logout()).resolves.toBe('local_only')
    expect(store.userInfo).toBeNull()
  })
})
