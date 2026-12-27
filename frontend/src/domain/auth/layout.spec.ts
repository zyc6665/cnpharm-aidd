import { describe, expect, it } from 'vitest'
import { isShellLessPath } from './layout'

describe('认证回调壳层判定', () => {
  it('首页、登录页、两类统一认证回调与错误页不套业务壳层', () => {
    for (const path of [
      '/',
      '/login',
      '/auth',
      '/auth/oidc/callback',
      '/auth/portal/callback',
      '/403',
      '/404',
    ]) {
      expect(isShellLessPath(path), path).toBe(true)
    }
  })

  it('业务页面仍使用 AppShell，且前缀匹配有路径边界', () => {
    for (const path of [
      '/workspace',
      '/tools',
      '/tasks',
      '/projects/abc/settings',
      '/login-history',
      '/authz',
      '/403-demo',
    ]) {
      expect(isShellLessPath(path), path).toBe(false)
    }
  })
})
