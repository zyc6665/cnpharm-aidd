/**
 * 「切换项目」时应该落到哪里。
 *
 * 用户在某页面里换项目，期望留在同一个界面上看另一个项目的数据，而不是被弹回工作台。
 * 四种上下文分别处理：
 * 1. 路由路径里带 `:projectId`（`/projects/:projectId/targets` 这类）→ 同名路由换参数；
 * 2. 用查询参数携带项目（`/tasks?project_id=…`、`/design?project_id=…`）→ 同一个 path 换查询参数；
 * 3. 工具详情页（`/tools/:id`）→ 留在当前工具，补上 `project_id` 查询参数；
 * 4. 三者都没有 → 没有「同一个界面」可言，落到该项目总览。
 *
 * 换项目时 query 不能原样照抄：只保留与项目无关的安全视图筛选，旧项目的预填/产物/来源参数
 * （file_id、candidate_set_id、target_id、protein_id、structure_id、pocket_id、ligand_file_id、
 * artifact_id、task_id、from、return_to 等）一律清掉；含旧资源编号的详情路径要落到新项目下的
 * 安全列表页，避免路径里的项目编号与 query 里的项目编号互相冲突。
 */

export interface ProjectSwitchLocation {
  name?: string | null
  path: string
  params: Record<string, unknown>
  query: Record<string, unknown>
}

export interface ProjectSwitchTarget {
  name?: string
  path?: string
  params?: Record<string, unknown>
  query?: Record<string, unknown>
}

/** 切换项目后仍可保留的纯视图筛选参数（与项目数据归属无关）。 */
export const PROJECT_VIEW_QUERY_KEYS = [
  'view',
  'type',
  'scope',
  'tab',
  'filter',
  'artifact_filter',
  'focus',
  'prepare',
  'tool',
  'status',
  'sort',
  'order',
  'page',
  'page_size',
  'q',
  'keyword',
  'search',
  'range',
  'time_range',
  'category'
] as const

const SAFE_VIEW_QUERY_KEY_SET = new Set<string>(PROJECT_VIEW_QUERY_KEYS)

/** 路径里带 `:projectId` 且还带旧资源参数的详情路由 → 新项目下的安全列表路径后缀。 */
const PROJECT_DETAIL_SAFE_SUFFIX: Record<string, string> = {
  ProjectTaskDetail: 'tasks',
  ProjectTaskResult: 'tasks',
  ProjectResultDetail: 'results'
}

/** 不在路径里带项目、但路径参数指向旧项目资源的详情路由 → 新项目下的安全页面。 */
const RESOURCE_DETAIL_SAFE_SUFFIX: Record<string, string> = {
  TargetDetail: 'targets',
  StructurePredict: 'targets',
  StructurePockets: 'targets',
  StructureDetail: 'targets',
  PocketResidues: 'targets',
  CompoundDetail: 'candidates',
  CandidateSetDetail: 'candidates',
  CandidateDetail: 'candidates',
  TaskResult: 'tasks',
  GenerationResults: 'tasks',
  PropertyPredictResult: 'tasks',
  ScreenResult: 'tasks',
  DockingResultDetail: 'tasks',
  MdResult: 'tasks',
  FreeEnergyResult: 'tasks',
  ResultDetail: 'tasks',
  TaskDetail: 'tasks',
  WorkflowRunDetail: 'workflow'
}

function buildProjectPath(projectId: string, suffix?: string): string {
  const base = `/projects/${encodeURIComponent(projectId)}`
  return suffix ? `${base}/${suffix}` : base
}

/**
 * 清理切换项目时的查询参数：只保留白名单里的安全视图筛选；
 * 需要时把 `project_id` 替换为新项目编号（路径已带项目编号时不要重复写 query）。
 */
export function sanitizeProjectSwitchQuery(
  query: Record<string, unknown> | null | undefined,
  projectId?: string | null
): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue
    if (!SAFE_VIEW_QUERY_KEY_SET.has(key)) continue
    next[key] = value
  }
  if (projectId) next.project_id = projectId
  return next
}

export function resolveProjectSwitchTarget(
  location: ProjectSwitchLocation,
  projectId: string
): ProjectSwitchTarget {
  const query = location.query ?? {}
  const params = location.params ?? {}
  const routeProjectId = params.projectId

  if (typeof routeProjectId === 'string' && routeProjectId.length > 0 && location.name) {
    const extraParamKeys = Object.keys(params).filter(
      key => key !== 'projectId' && params[key] !== undefined && params[key] !== ''
    )
    if (extraParamKeys.length > 0) {
      const suffix = PROJECT_DETAIL_SAFE_SUFFIX[location.name]
      return {
        path: buildProjectPath(projectId, suffix),
        query: sanitizeProjectSwitchQuery(query)
      }
    }
    return {
      name: location.name,
      params: { ...params, projectId },
      // 路径参数已经携带新项目编号，query 不再保留 project_id，避免与路径冲突。
      query: sanitizeProjectSwitchQuery(query)
    }
  }

  // 工具详情页与三维结构分析页都能直接消费项目产物：
  // 换项目时留在当前界面并更新 project_id，避免被弹回项目总览。
  if (location.name === 'ToolDetail' || location.name === 'StructureViewer' || location.path === '/viewer') {
    if (typeof query.project_id === 'string' && query.project_id.length > 0) {
      return {
        path: location.path,
        query: sanitizeProjectSwitchQuery(query, projectId)
      }
    }
    return location.name
      ? {
          name: location.name,
          params: { ...params },
          query: sanitizeProjectSwitchQuery(query, projectId)
        }
      : {
          path: location.path,
          query: sanitizeProjectSwitchQuery(query, projectId)
        }
  }

  // 旧项目资源的详情路径（/structures/:id、/tasks/:id 等）不能沿用旧资源编号，
  // 落到新项目下对应的安全页面，路径与 query 都不携带旧项目信息。
  if (location.name && RESOURCE_DETAIL_SAFE_SUFFIX[location.name]) {
    return {
      path: buildProjectPath(projectId, RESOURCE_DETAIL_SAFE_SUFFIX[location.name]),
      query: sanitizeProjectSwitchQuery(query)
    }
  }

  const queryProjectId = query.project_id
  if (typeof queryProjectId === 'string' && queryProjectId.length > 0) {
    return {
      path: location.path,
      query: sanitizeProjectSwitchQuery(query, projectId)
    }
  }

  return { path: buildProjectPath(projectId) }
}

/** 当前路由属于哪个项目：路径参数优先，其次查询参数。 */
export function resolveActiveProjectId(
  params: Record<string, unknown>,
  query: Record<string, unknown>
): string {
  const fromPath = params.projectId
  if (typeof fromPath === 'string' && fromPath.length > 0) return fromPath

  const fromQuery = query.project_id
  if (typeof fromQuery === 'string' && fromQuery.length > 0) return fromQuery

  return ''
}
