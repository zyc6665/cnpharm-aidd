import { describe, expect, it } from 'vitest'
import { classifyLogoutError, logoutFeedbackKey } from './logout'

describe('退出登录结果分类', () => {
  it('401 表示会话已失效，按退出成功处理', () => {
    expect(classifyLogoutError({ response: { status: 401 } })).toBe('already_invalid')
    expect(logoutFeedbackKey('already_invalid')).toBe('auth.logoutSuccess')
  })

  it('超时、网络中断与 5xx 归为仅本地退出，不能展示成功', () => {
    expect(classifyLogoutError({ code: 'ECONNABORTED', message: 'timeout' })).toBe('local_only')
    expect(classifyLogoutError(new Error('Network Error'))).toBe('local_only')
    expect(classifyLogoutError({ response: { status: 500 } })).toBe('local_only')
    expect(classifyLogoutError({ response: { status: 503 } })).toBe('local_only')
    expect(classifyLogoutError(undefined)).toBe('local_only')
    expect(logoutFeedbackKey('local_only')).toBe('auth.logoutLocalOnly')
  })

  it('服务端确认注销时展示成功', () => {
    expect(logoutFeedbackKey('completed')).toBe('auth.logoutSuccess')
  })
})
