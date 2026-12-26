/**
 * 靶点域资源的项目归属与查询串同步。
 *
 * 详情类路由（`/targets/:id`、`/structures/:id` 等）路径里没有项目编号，
 * 侧边栏与项目导航只能从 `?project_id=` 或资源自身归属恢复项目。原则：
 * 1. 只有后端返回的资源实际归属（`project_id`）才是已验证归属；资源未确认时
 *    不把查询串里的 `project_id` 当作已验证归属用于跨页操作或写入；
 * 2. 查询串里的项目与资源归属不一致（mismatch）时按实际归属修正网址，且只保留
 *    实际项目与合法站内返回路径，不继承旧项目的文件/产物/来源参数与深链动作；
 * 3. 所有跨页链接都带已验证的 `project_id`，刷新/后退后仍能恢复归属。
 */
import { safeInternalPath } from '@/utils/sso'

export type QueryRecord = Record<string, unknown>

export interface ResourceProjectResolution {
  /** 最终采用的项目编号：只取资源实际归属；未确认时为空串。 */
  projectId: string
  /** 后端返回的资源实际归属。 */
  actualProjectId: string
  /** 网址查询串里带来的 `project_id`。 */
  queryProjectId: string
  /** 是否拿到了后端确认的资源归属。 */
  verified: boolean
  /** 实际归属与查询串同时存在且不同：直接链接带了别的项目，不能串用。 */
  mismatch: boolean
  /** 资源归属未确认（actualProjectId 缺失）：必须提示归属未知并引导核实。 */
  ownershipUnknown: boolean
  /** 查询串带了 project_id 但资源归属未确认：该值被忽略，不得作为归属使用。 */
  queryIgnored: boolean
}

export function normalizeQueryText(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim()
  }
  if (Array.isArray(value)) {
    const first = value.find(item => typeof item === 'string' && item.trim().length > 0)
    return typeof first === 'string' ? first.trim() : ''
  }
  return ''
}

function queryProjectValues(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap(item => {
      if (typeof item !== 'string') return []
      const trimmed = item.trim()
      return trimmed ? [trimmed] : []
    })
  }
  return []
}

export function resolveResourceProject(actual: unknown, query: unknown): ResourceProjectResolution {
  const actualProjectId = normalizeQueryText(actual)
  const queryValues = queryProjectValues(query)
  const queryProjectId = queryValues[0] ?? ''
  const verified = actualProjectId.length > 0
  return {
    projectId: actualProjectId,
    actualProjectId,
    queryProjectId,
    verified,
    mismatch: Boolean(
      verified && queryValues.some(value => value !== actualProjectId)
    ),
    ownershipUnknown: !verified,
    queryIgnored: !verified && queryValues.length > 0
  }
}

/** 查询串里的 project_id 是否已经是单一、与已验证归属完全一致的值。 */
export function isNormalizedProjectQueryValue(value: unknown, projectId: string): boolean {
  const normalized = projectId.trim()
  return Boolean(normalized) && typeof value === 'string' && value === normalized
}

function isQueryRecord(value: unknown): value is QueryRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 允许在 mismatch / 归属未知时保留的返回路径参数键（值必须是合法站内路径）。 */
export const SAFE_RETURN_QUERY_KEYS = [
  'returnTo',
  'return_to',
  'redirect',
  'from',
  'back'
] as const

/** 只保留值仍是合法站内路径的返回参数；外链、`//host`、反斜杠一律丢弃。 */
export function preserveSafeReturnPaths(query: unknown): QueryRecord {
  const source = isQueryRecord(query) ? query : {}
  const next: QueryRecord = {}
  for (const key of SAFE_RETURN_QUERY_KEYS) {
    const raw = source[key]
    if (typeof raw !== 'string') {
      continue
    }
    const safe = safeInternalPath(raw)
    if (safe) {
      next[key] = safe
    }
  }
  return next
}

/**
 * mismatch 时重写查询串：只保留实际项目编号与合法站内返回路径。
 *
 * 旧项目的文件/产物/来源参数（`file_id`、`artifact_id`、`source`、`task_id` 等）
 * 以及依赖旧来源的深链动作（`import`、`addProtein`、`prepare`、`create` 等）
 * 一律不继承，避免把旧项目数据带进新归属页面。
 */
export function sanitizeResourceSyncQuery(query: unknown, actualProjectId: string): QueryRecord {
  const next = preserveSafeReturnPaths(query)
  const normalized = actualProjectId.trim()
  if (normalized) {
    next.project_id = normalized
  }
  return next
}

/** 归属未知时重写查询串：移除 project_id 与不可信来源参数，仅保留合法站内返回路径。 */
export function sanitizeUnknownOwnershipQuery(query: unknown): QueryRecord {
  return preserveSafeReturnPaths(query)
}

function canonicalQueryValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map(item => (item == null ? '' : String(item)))
      .filter(item => item.length > 0)
      .join('\u0000')
  }
  if (value == null) {
    return ''
  }
  return String(value).trim()
}

/** 判断当前路由查询串与目标查询串是否等价（用于避免无意义的 replace）。 */
export function isSameQueryRecord(current: unknown, next: QueryRecord): boolean {
  const currentRecord = isQueryRecord(current) ? current : {}
  const currentKeys = Object.keys(currentRecord)
    .filter(key => canonicalQueryValue(currentRecord[key]).length > 0)
    .sort()
  const nextKeys = Object.keys(next)
    .filter(key => canonicalQueryValue(next[key]).length > 0)
    .sort()
  if (currentKeys.length !== nextKeys.length) {
    return false
  }
  return currentKeys.every(
    (key, index) =>
      key === nextKeys[index] &&
      canonicalQueryValue(currentRecord[key]) === canonicalQueryValue(next[key])
  )
}

/** 复制查询串并把 `project_id` 改成给定值（保留其余键，不修改入参）。 */
export function withProjectQuery(query: unknown, projectId: string): QueryRecord {
  const next: QueryRecord = { ...(isQueryRecord(query) ? query : {}) }
  const normalized = projectId.trim()
  if (normalized) {
    next.project_id = normalized
  } else {
    delete next.project_id
  }
  return next
}

/** 当前网址是否需要把 `project_id` 修正为资源实际归属。 */
export function shouldSyncProjectQuery(query: unknown, projectId: string): boolean {
  const normalized = projectId.trim()
  if (!normalized) {
    return false
  }
  const current = isQueryRecord(query) ? normalizeQueryText(query.project_id) : ''
  return current !== normalized
}

/** 给站内路径追加 `project_id` 查询参数（保留已有查询与 hash）。 */
export function appendProjectQuery(path: string, projectId: string): string {
  const normalized = projectId.trim()
  if (!normalized || !path) {
    return path
  }
  const hashIndex = path.indexOf('#')
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : ''
  const base = hashIndex >= 0 ? path.slice(0, hashIndex) : path
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}project_id=${encodeURIComponent(normalized)}${hash}`
}

export function buildProjectOverviewPath(projectId: string): string {
  const normalized = projectId.trim()
  return normalized ? `/projects/${encodeURIComponent(normalized)}` : '/workspace'
}

export function buildProjectTargetsPath(projectId: string): string {
  const normalized = projectId.trim()
  return normalized ? `/projects/${encodeURIComponent(normalized)}/targets` : '/workspace'
}

export function buildTargetDetailPath(targetId: string, projectId = ''): string {
  return appendProjectQuery(`/targets/${encodeURIComponent(targetId)}`, projectId)
}

/** 深链：进入靶点详情并直接打开指定蛋白的结构导入弹窗。 */
export function buildTargetImportPath(
  targetId: string,
  proteinId: string,
  projectId = ''
): string {
  return appendProjectQuery(
    `/targets/${encodeURIComponent(targetId)}?import=${encodeURIComponent(proteinId)}`,
    projectId
  )
}

/** 深链：进入靶点详情并直接打开新增蛋白弹窗。 */
export function buildTargetAddProteinPath(targetId: string, projectId = ''): string {
  return appendProjectQuery(`/targets/${encodeURIComponent(targetId)}?addProtein=1`, projectId)
}

export function buildProteinPredictPath(proteinId: string, projectId = ''): string {
  return appendProjectQuery(`/proteins/${encodeURIComponent(proteinId)}/predict`, projectId)
}

export function buildStructureDetailPath(structureId: string, projectId = ''): string {
  return appendProjectQuery(`/structures/${encodeURIComponent(structureId)}`, projectId)
}

export function buildStructurePocketsPath(structureId: string, projectId = ''): string {
  return appendProjectQuery(`/structures/${encodeURIComponent(structureId)}/pockets`, projectId)
}

export function buildPocketResiduesPath(pocketId: string, projectId = ''): string {
  return appendProjectQuery(`/pockets/${encodeURIComponent(pocketId)}/residues`, projectId)
}

export function buildTaskDetailPath(taskId: string): string {
  return `/tasks/${encodeURIComponent(taskId)}`
}

/** 项目任务中心（查准备任务时的查询入口；只带项目，避免伪造未支持的筛选参数）。 */
export function buildProjectTaskCenterPath(projectId: string): string {
  const normalized = projectId.trim()
  if (!normalized) {
    return '/tasks'
  }
  return `/tasks?project_id=${encodeURIComponent(normalized)}`
}
