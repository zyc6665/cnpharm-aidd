import { getApiPrefixCandidates } from '@/utils/app-base'

const PUBLIC_AUTH_PATHS = [
  '/auth/login',
  '/auth/logout',
  '/auth/refresh'
] as const

const stripApiPrefix = (path: string, apiBaseUrl?: string): string => {
  for (const prefix of getApiPrefixCandidates(apiBaseUrl)) {
    if (path === prefix) {
      return '/'
    }
    if (path.startsWith(`${prefix}/`)) {
      return path.slice(prefix.length)
    }
  }
  return path
}

const normalizeRequestPath = (url?: string, apiBaseUrl?: string): string => {
  if (!url) {
    return ''
  }

  try {
    const path = new URL(url, 'http://localhost').pathname
    return stripApiPrefix(path, apiBaseUrl)
  } catch {
    return stripApiPrefix(url, apiBaseUrl)
  }
}

const isPublicAuthPath = (url?: string, apiBaseUrl?: string): boolean => {
  const normalizedPath = normalizeRequestPath(url, apiBaseUrl)

  return PUBLIC_AUTH_PATHS.some(path => (
    normalizedPath === path || normalizedPath.startsWith(`${path}/`)
  ))
}

/**
 * 是否允许在 401 后尝试通过 `POST /auth/refresh` 恢复会话。
 * 登录/刷新/登出接口自身失败时不再递归刷新。
 */
export const shouldAttemptTokenRefresh = (url?: string, apiBaseUrl?: string): boolean => {
  if (!url) {
    return true
  }

  return !isPublicAuthPath(url, apiBaseUrl)
}
