/**
 * 二级目录部署路径工具（如 `VITE_APP_BASE=/aidrug/`）。
 *
 * 默认根路径部署时 `BASE_URL` 为 `'/'`，所有辅助函数均为无副作用透传。
 */

const DEFAULT_API_PREFIX = '/api/v1'

export function normalizeAppBase(raw?: string): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed || trimmed === '/') {
    return '/'
  }
  const withoutEdgeSlashes = trimmed.replace(/^\/+|\/+$/g, '')
  if (!withoutEdgeSlashes) {
    return '/'
  }
  return `/${withoutEdgeSlashes}/`
}

export function getAppBase(): string {
  return normalizeAppBase(import.meta.env.BASE_URL)
}

/**
 * 从完整浏览器路径（如 `/aidrug/projects?tab=1`）剥离应用二级目录前缀，
 * 还原为 Vue Router 内部路径（如 `/projects?tab=1`）。
 */
export function stripAppBase(path: string, base: string = getAppBase()): string {
  const normalizedBase = normalizeAppBase(base)
  if (normalizedBase === '/') {
    return path || '/'
  }
  const basePrefix = normalizedBase.slice(0, -1) // '/aidrug'
  if (path === basePrefix || path === normalizedBase) {
    return '/'
  }
  if (path.startsWith(normalizedBase)) {
    return `/${path.slice(normalizedBase.length)}`
  }
  if (
    path.startsWith(`${basePrefix}?`) ||
    path.startsWith(`${basePrefix}#`)
  ) {
    return `/${path.slice(basePrefix.length)}`
  }
  return path || '/'
}

/**
 * 为站内根相对路径（如 `/login?redirect=...`）拼上应用二级目录前缀。
 */
export function withAppBase(path: string, base: string = getAppBase()): string {
  const normalizedBase = normalizeAppBase(base)
  if (!path) {
    return normalizedBase
  }
  if (normalizedBase === '/') {
    return path.startsWith('/') ? path : `/${path}`
  }
  if (path === normalizedBase || path.startsWith(normalizedBase)) {
    return path
  }
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path
  return `${normalizedBase}${normalizedPath}`
}

/**
 * 解析当前配置的 API 路径前缀（无尾斜杠，如 `/api/v1` 或 `/aidrug/api/v1`）。
 */
export function getApiBasePath(apiBaseUrl?: string): string {
  const raw = (apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '').trim()
  if (!raw) {
    return DEFAULT_API_PREFIX
  }
  try {
    const pathname = new URL(raw, 'http://localhost').pathname.replace(/\/+$/, '')
    return pathname || DEFAULT_API_PREFIX
  } catch {
    const cleaned = raw.replace(/\/+$/, '')
    return cleaned || DEFAULT_API_PREFIX
  }
}

/**
 * 返回需要识别的 API 路径前缀列表（配置前缀优先，同时兜底 `/api/v1`）。
 */
export function getApiPrefixCandidates(apiBaseUrl?: string): string[] {
  const configured = getApiBasePath(apiBaseUrl)
  if (configured === DEFAULT_API_PREFIX) {
    return [DEFAULT_API_PREFIX]
  }
  return [configured, DEFAULT_API_PREFIX]
}
