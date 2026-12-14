import { describe, expect, it } from 'vitest'
import { shouldAttemptTokenRefresh } from './auth-request-policy'

describe('auth-request-policy', () => {
  it('SSO 发起与回调失败时不得刷新或重放', () => {
    expect(shouldAttemptTokenRefresh('/auth/oidc/authorize')).toBe(false)
    expect(shouldAttemptTokenRefresh('/auth/oidc/callback')).toBe(false)
    expect(shouldAttemptTokenRefresh('/auth/portal/authorize')).toBe(false)
    expect(shouldAttemptTokenRefresh('/api/v1/auth/portal/callback')).toBe(false)
  })

  it('普通业务请求仍允许刷新会话', () => {
    expect(shouldAttemptTokenRefresh('/users/me')).toBe(true)
    expect(shouldAttemptTokenRefresh('/api/v1/tasks')).toBe(true)
  })
})
