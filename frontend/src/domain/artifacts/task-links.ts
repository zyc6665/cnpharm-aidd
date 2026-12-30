/**
 * U21：任务 → 产物版本 → 谱系 / 结果详情 的链接与返回路径纯函数。
 *
 * 约定：
 * - 谱系深链接固定为 `/projects/{projectId}/lineage?taskId=&artifactId=&versionId=`；
 * - 结果详情深链接带项目与版本参数；
 * - 「返回任务列表」优先使用 `route.query.from`（仅接受站内任务列表路径），
 *   否则把当前路由上的列表筛选 query 原样带回，绝不回退成无筛选全量列表。
 */

import type { ResultOutputArtifact } from '@/types/compounds'
import { buildArtifactVersionDownloadUrl } from '@/api/artifacts'

/** 任务列表页会消费/保留的筛选参数（见 `views/tasks/List.vue`）。 */
export const TASK_LIST_FILTER_KEYS = [
  'view',
  'type',
  'scope',
  'q',
  'keyword',
  'tool',
  'tool_id',
  'status',
  'page',
  'page_size',
  'created_from',
  'created_to',
  'workflow_run_id',
  'workflow_definition_id',
  'workflow_node_id',
  'project_id'
] as const

const TASK_LIST_PATH_PATTERN = /^\/projects\/[^/?#]+\/tasks\/?$/
const GLOBAL_TASK_LIST_PATH_PATTERN = /^\/tasks\/?$/

export type TaskQueryRecord = Record<string, unknown>

function queryStringValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function appendQueryParam(params: URLSearchParams, key: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) appendQueryParam(params, key, item)
    return
  }
  const text = queryStringValue(value)
  if (text !== null) params.append(key, text)
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value)
}

export function isGlobalTaskListPath(value: string): boolean {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return false
  const pathname = value.split(/[?#]/, 1)[0] ?? ''
  return GLOBAL_TASK_LIST_PATH_PATTERN.test(pathname)
}

export function isSafeTaskListPath(value: string): boolean {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return false
  const pathname = value.split(/[?#]/, 1)[0] ?? ''
  return GLOBAL_TASK_LIST_PATH_PATTERN.test(pathname) || TASK_LIST_PATH_PATTERN.test(pathname)
}

/**
 * 构造任务列表页跳转详情/结果页时携带的 `from` 来源路径。
 * 仅保留站内任务列表路径与列表筛选参数，避免多层 `from` 嵌套。
 */
export function buildCurrentTaskListFromPath(params: {
  path?: string | null
  query?: TaskQueryRecord | null
  fallbackPath: string
}): string {
  const basePath = params.path && isSafeTaskListPath(params.path)
    ? params.path
    : params.fallbackPath
  const search = new URLSearchParams()
  if (params.query) {
    for (const key of TASK_LIST_FILTER_KEYS) {
      appendQueryParam(search, key, params.query[key])
    }
  }
  const queryString = search.toString()
  return queryString ? `${basePath}?${queryString}` : basePath
}

/**
 * 谱系追溯深链接。缺少 projectId 时返回 null（无法构造项目内路径，不退回全局猜测）。
 */
export function buildTaskLineageLink(params: {
  projectId?: string | null
  taskId: string
  artifactId: string
  versionId?: string | null
}): string | null {
  const projectId = params.projectId?.trim()
  if (!projectId || !params.taskId || !params.artifactId) return null
  const search = new URLSearchParams()
  search.set('taskId', params.taskId)
  search.set('artifactId', params.artifactId)
  if (params.versionId) search.set('versionId', params.versionId)
  return `/projects/${encodePathSegment(projectId)}/lineage?${search.toString()}`
}

/** 结果详情深链接（带项目与版本参数）。 */
export function buildTaskResultDetailLink(params: {
  projectId?: string | null
  taskId: string
  artifactId?: string | null
  versionId?: string | null
}): string {
  const search = new URLSearchParams()
  const projectId = params.projectId?.trim()
  if (projectId) search.set('project_id', projectId)
  if (params.artifactId) search.set('artifactId', params.artifactId)
  if (params.versionId) search.set('versionId', params.versionId)
  const query = search.toString()
  const base = projectId
    ? `/projects/${encodePathSegment(projectId)}/results/${encodePathSegment(params.taskId)}`
    : `/results/${encodePathSegment(params.taskId)}`
  return query ? `${base}?${query}` : base
}

/** 从当前路由 query 中挑出需要原样带回任务列表的筛选参数（含合法的 `from`）。 */
export function pickTaskListFilterQuery(query: TaskQueryRecord | null | undefined): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {}
  if (!query) return result
  for (const key of TASK_LIST_FILTER_KEYS) {
    const value = query[key]
    if (Array.isArray(value)) {
      const strings = value
        .map(item => queryStringValue(item))
        .filter((item): item is string => item !== null)
      if (strings.length) result[key] = strings
      continue
    }
    const text = queryStringValue(value)
    if (text !== null) result[key] = text
  }
  const from = queryStringValue(query.from)
  if (from) result.from = from
  return result
}

/**
 * 读取 SPA 导航的上一条完整路径（Vue Router 4 写入 `history.state.back`）。
 * 任务列表页当前直接 `router.push('/projects/{id}/tasks/{taskId}')` 不带 query，
 * 通过这里兜底找回「从任务列表带着筛选进入」的原路径；非任务列表路径会被忽略。
 */
export function readHistoryBackPath(): string | null {
  try {
    if (typeof window === 'undefined') return null
    const state = (window.history?.state ?? null) as { back?: unknown } | null
    return typeof state?.back === 'string' ? state.back : null
  } catch {
    return null
  }
}

/**
 * 「返回任务列表」目标路径：
 * 1. `query.from` 是合法的站内任务列表路径 → 直接使用（保留进入前的完整筛选）；
 * 2. `query.from` 以 `?` 开头 → 拼到 fallback 路径后；
 * 3. `historyBack` 是合法的任务列表路径 → 使用它（列表页跳转未显式带 query 时的兜底）；
 * 4. 否则把当前路由上的筛选参数拼到 fallback 路径后。
 * 任何情况下都不接受外链或非任务列表路径，防止开放重定向。
 */
export function buildTaskListReturnPath(params: {
  query: TaskQueryRecord | null | undefined
  fallbackPath: string
  historyBack?: string | null
}): string {
  const { query, fallbackPath, historyBack } = params
  const from = queryStringValue(query?.from)
  if (from) {
    if (isSafeTaskListPath(from)) return from
    if (from.startsWith('?') && from.length > 1) return `${fallbackPath}${from}`
  }
  if (historyBack && isSafeTaskListPath(historyBack)) return historyBack

  const search = new URLSearchParams()
  if (query) {
    for (const key of TASK_LIST_FILTER_KEYS) {
      appendQueryParam(search, key, query[key])
    }
  }
  const queryString = search.toString()
  return queryString ? `${fallbackPath}?${queryString}` : fallbackPath
}

export interface TaskArtifactOutputItem {
  key: string
  artifactId: string
  versionId: string | null
  version: number | null
  artifactType: string
  semanticType: string | null
  standardType: string | null
  standardVersion: string | number | null
  name: string | null
  filename: string | null
  sizeBytes: number | null
  sha256: string | null
  downloadable: boolean
  downloadUrl: string | null
  lineageLink: string | null
  resultDetailLink: string
}

export interface TaskArtifactOutputContext {
  projectId?: string | null
  taskId: string
}

/**
 * 把 `GET /results/{task_id}` 的 `outputs[]` 规范化为可渲染的版本级产物项。
 * 缺 `version_id` 的项仍保留展示，但禁用下载并给出明确提示。
 */
export function buildTaskArtifactOutputs(
  outputs: ResultOutputArtifact[] | null | undefined,
  context: TaskArtifactOutputContext
): TaskArtifactOutputItem[] {
  if (!Array.isArray(outputs) || !outputs.length) return []
  return outputs.map((output, index) => {
    const artifactId = output.id
    const versionId = output.version_id || null
    const downloadable = Boolean(artifactId && versionId)
    return {
      key: `${artifactId}:${versionId ?? output.version ?? index}:${index}`,
      artifactId,
      versionId,
      version: output.version ?? null,
      artifactType: output.artifact_type,
      semanticType: output.semantic_type ?? null,
      standardType: output.standard_type ?? null,
      standardVersion: output.standard_version ?? null,
      name: output.name ?? null,
      filename: output.filename ?? null,
      sizeBytes: output.size_bytes ?? null,
      sha256: output.sha256 ?? null,
      downloadable,
      downloadUrl: downloadable && versionId ? buildArtifactVersionDownloadUrl(artifactId, versionId) : null,
      lineageLink: buildTaskLineageLink({
        projectId: context.projectId,
        taskId: context.taskId,
        artifactId,
        versionId
      }),
      resultDetailLink: buildTaskResultDetailLink({
        projectId: context.projectId,
        taskId: context.taskId,
        artifactId,
        versionId
      })
    }
  })
}

/** 该任务产出的产物/版本计数（多输出场景直接用于标题文案）。 */
export function summarizeTaskArtifactOutputs(items: TaskArtifactOutputItem[]): {
  total: number
  artifactCount: number
  versionCount: number
} {
  const artifactIds = new Set(items.map(item => item.artifactId))
  const versionIds = new Set(
    items.map(item => item.versionId).filter((value): value is string => Boolean(value))
  )
  return {
    total: items.length,
    artifactCount: artifactIds.size,
    versionCount: versionIds.size
  }
}
