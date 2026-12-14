import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getApiBasePath,
  getApiPrefixCandidates,
  normalizeAppBase,
  stripAppBase,
  withAppBase,
} from './app-base'
import { shouldAttemptTokenRefresh } from '@/api/auth-request-policy'
import { isProtectedFileDownloadUrl } from '@/utils/protected-file-access'

describe('app-base subpath helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('normalizes VITE_APP_BASE inputs consistently', () => {
    expect(normalizeAppBase(undefined)).toBe('/')
    expect(normalizeAppBase('')).toBe('/')
    expect(normalizeAppBase('/')).toBe('/')
    expect(normalizeAppBase('aidrug')).toBe('/aidrug/')
    expect(normalizeAppBase('/aidrug')).toBe('/aidrug/')
    expect(normalizeAppBase('/aidrug/')).toBe('/aidrug/')
    expect(normalizeAppBase('///aidrug/v2///')).toBe('/aidrug/v2/')
  })

  it('strips app base prefix without double-stripping or mangling root', () => {
    expect(stripAppBase('/projects?tab=1', '/')).toBe('/projects?tab=1')
    expect(stripAppBase('/aidrug', '/aidrug/')).toBe('/')
    expect(stripAppBase('/aidrug/', '/aidrug/')).toBe('/')
    expect(stripAppBase('/aidrug?from=sso', '/aidrug/')).toBe('/?from=sso')
    expect(stripAppBase('/aidrug/projects/123?tab=files#top', '/aidrug/')).toBe('/projects/123?tab=files#top')
    expect(stripAppBase('/other/path', '/aidrug/')).toBe('/other/path')
  })

  it('prepends app base prefix safely', () => {
    expect(withAppBase('/login?redirect=%2Fworkspace', '/')).toBe('/login?redirect=%2Fworkspace')
    expect(withAppBase('/login?redirect=%2Fworkspace', '/aidrug/')).toBe('/aidrug/login?redirect=%2Fworkspace')
    expect(withAppBase('login', '/aidrug/')).toBe('/aidrug/login')
    expect(withAppBase('/aidrug/login', '/aidrug/')).toBe('/aidrug/login')
  })

  it('resolves configured API prefix and keeps /api/v1 fallback', () => {
    expect(getApiBasePath('/api/v1')).toBe('/api/v1')
    expect(getApiBasePath('/aidrug/api/v1/')).toBe('/aidrug/api/v1')
    expect(getApiBasePath('https://example.internal/aidrug/api/v1')).toBe('/aidrug/api/v1')
    expect(getApiPrefixCandidates('/api/v1')).toEqual(['/api/v1'])
    expect(getApiPrefixCandidates('/aidrug/api/v1')).toEqual(['/aidrug/api/v1', '/api/v1'])
  })

  it('recognizes public auth endpoints under subpath API prefix', () => {
    expect(shouldAttemptTokenRefresh('/aidrug/api/v1/auth/login', '/aidrug/api/v1')).toBe(false)
    expect(shouldAttemptTokenRefresh('/aidrug/api/v1/auth/refresh', '/aidrug/api/v1')).toBe(false)
    expect(shouldAttemptTokenRefresh('/aidrug/api/v1/projects', '/aidrug/api/v1')).toBe(true)
    expect(shouldAttemptTokenRefresh('/api/v1/auth/login', '/aidrug/api/v1')).toBe(false)
  })

  it('recognizes protected file download URLs under subpath API prefix', () => {
    vi.stubEnv('VITE_API_BASE_URL', '/aidrug/api/v1')
    expect(isProtectedFileDownloadUrl('/aidrug/api/v1/files/file-1/download')).toBe(true)
    expect(isProtectedFileDownloadUrl('/api/v1/files/file-1/download')).toBe(true)
    expect(isProtectedFileDownloadUrl('/aidrug/api/v1/files/file-1/preview')).toBe(false)
  })
})
