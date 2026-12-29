/**
 * 结果中心的路由拼装：列表 ↔ 详情 ↔ 谱系 ↔ 下游工具。
 *
 * 统一在这里生成路径，避免「标题链接走项目路径、行点击走全局路径」这类
 * 同一行两个入口不一致的问题（U13 G24）。所有路径都是纯字符串，
 * 页面只负责 `router.push`，便于单测逐条断言。
 */

/** 结果列表允许被带到详情页、再带回来的筛选参数（白名单）。 */
const RESULT_LIST_QUERY_KEYS = ['status'] as const

export type ResultListQuery = Record<string, string>

function firstQueryValue(value: unknown): string | null {
  const candidate = Array.isArray(value) ? value[0] : value
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
}

/**
 * 从 `route.query` 里读出结果列表的筛选参数。
 *
 * 只认白名单键：详情页的 `?artifactId=&versionId=` 等定位参数不能被原样
 * 带到「返回列表」，否则列表会恢复成一份带无关参数的 URL。
 */
export function readResultListQuery(
  query: Record<string, unknown> | null | undefined
): ResultListQuery {
  const result: ResultListQuery = {}
  if (!query) {
    return result
  }

  for (const key of RESULT_LIST_QUERY_KEYS) {
    const value = firstQueryValue(query[key])
    if (value) {
      result[key] = value
    }
  }
  return result
}

/** 把查询参数按固定顺序拼到路径后面；空值直接省略，参数顺序稳定便于测试与缓存。 */
export function appendQuery(path: string, query: Record<string, string | null | undefined>): string {
  const entries = Object.entries(query).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0
  )
  if (entries.length === 0) {
    return path
  }

  const search = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  return `${path}?${search}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

/** 项目结果列表；没有项目上下文时退回全局结果页。 */
export function buildResultListPath(
  projectId: string | null | undefined,
  query?: ResultListQuery
): string {
  const base = projectId ? `/projects/${encodeSegment(projectId)}/results` : '/results'
  return appendQuery(base, query ?? {})
}

/** 结果详情：有项目时走项目内路由，保证归属与返回路径一致。 */
export function buildResultDetailPath(
  projectId: string | null | undefined,
  taskId: string,
  query?: ResultListQuery
): string {
  const base = projectId
    ? `/projects/${encodeSegment(projectId)}/results/${encodeSegment(taskId)}`
    : `/results/${encodeSegment(taskId)}`
  return appendQuery(base, query ?? {})
}

/** 任务详情（无输出时「查看任务详情」的去处）。 */
export function buildTaskDetailPath(
  projectId: string | null | undefined,
  taskId: string
): string {
  if (!projectId) {
    return `/tasks/${encodeSegment(taskId)}`
  }
  return `/projects/${encodeSegment(projectId)}/tasks/${encodeSegment(taskId)}`
}

/**
 * 任务执行日志入口：日志在任务详情页的折叠面板里，没有独立路由，
 * 带 `tab=logs` 提示落点，便于后续任务页识别（当前不识别也不会 404）。
 */
export function buildTaskLogsPath(
  projectId: string | null | undefined,
  taskId: string
): string {
  return appendQuery(buildTaskDetailPath(projectId, taskId), { tab: 'logs' })
}

export interface ArtifactLineageTarget {
  taskId: string
  artifactId: string
  versionId?: string | null
}

/** 谱系页定位链接：带上任务、产物与版本，进入谱系后能定位到具体节点。 */
export function buildArtifactLineagePath(
  projectId: string,
  target: ArtifactLineageTarget
): string {
  return appendQuery(
    `/projects/${encodeSegment(projectId)}/lineage`,
    {
      taskId: target.taskId,
      artifactId: target.artifactId,
      versionId: target.versionId ?? undefined
    }
  )
}

export interface CompatibleToolContext {
  projectId?: string | null
  artifactId?: string | null
  versionId?: string | null
  inputSlot?: string | null
}

/**
 * 下游工具页：只携带上下文，不带任何「自动提交」标记。
 * 工具页读 `project_id` 选择项目，其余参数留给输入槽预填（用户仍需手动提交）。
 */
export function buildCompatibleToolPath(
  toolId: string,
  context: CompatibleToolContext = {}
): string {
  return appendQuery(`/tools/${encodeSegment(toolId)}`, {
    project_id: context.projectId ?? undefined,
    artifact_id: context.artifactId ?? undefined,
    version_id: context.versionId ?? undefined,
    input_slot: context.inputSlot ?? undefined
  })
}
