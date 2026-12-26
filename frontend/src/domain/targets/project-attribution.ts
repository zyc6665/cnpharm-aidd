/**
 * 靶点域资源的项目归属与查询串同步。
 *
 * 详情类路由（`/targets/:id`、`/structures/:id` 等）路径里没有项目编号，
 * 侧边栏与项目导航只能从 `?project_id=` 或资源自身归属恢复项目。原则：
 * 1. 资源实际归属（由后端返回的 `project_id`）优先，绝不信任查询串里带了什么；
 * 2. 查询串里的项目与资源归属不一致时只提示 mismatch，并按实际归属修正网址；
 * 3. 所有跨页链接都带上 `project_id`，刷新/后退后仍能恢复归属。
 */

export type QueryRecord = Record<string, unknown>

export interface ResourceProjectResolution {
  /** 最终采用的项目编号：资源实际归属优先，缺失时才回退查询串。 */
  projectId: string
  /** 后端返回的资源实际归属。 */
  actualProjectId: string
  /** 网址查询串里带来的 `project_id`。 */
  queryProjectId: string
  /** 两者都存在且不同：直接链接带了别的项目，不能串用。 */
  mismatch: boolean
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

export function resolveResourceProject(actual: unknown, query: unknown): ResourceProjectResolution {
  const actualProjectId = normalizeQueryText(actual)
  const queryProjectId = normalizeQueryText(query)
  return {
    projectId: actualProjectId || queryProjectId,
    actualProjectId,
    queryProjectId,
    mismatch: Boolean(actualProjectId && queryProjectId && actualProjectId !== queryProjectId)
  }
}

function isQueryRecord(value: unknown): value is QueryRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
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
