/**
 * 结构准备状态判定（U02 核对结论 + U16）。
 *
 * 真值来源只有两个：
 * 1. 结构行自身的 `prepared_urn` / `prepared_file_id` —— 已就绪的唯一依据；
 * 2. 后端任务记录（`GET /tasks/{id}` 的 `domain.structure_id` 精确匹配）。
 *
 * 现有接口没有 `preparation_status` 或按 structure_id 过滤任务的能力（见
 * U02 文档缺口 G1/G2），因此这里定义「未知」状态并把判定规则收敛成纯函数，
 * 界面刷新后重新拉取/推导，不使用本地持久缓存冒充真值。
 */
import type { TaskFailureDiagnosticsPayload } from '@/types/models'
import type { ProteinStructureDetail } from '@/types/targets'

export const PREPARATION_TOOL_SLUG = 'protein-preparation'
export const PREPARATION_DOMAIN_KIND = 'structure_preparation'
export const PREPARATION_KEYWORD_LENGTH = 8

const PREPARING_STATUSES = new Set(['pending', 'queued', 'running'])
const FAILED_STATUSES = new Set(['failure', 'timeout', 'canceled', 'rejected'])

/**
 * 任务详情在领域内的独立模型。
 *
 * 不直接暴露后端 `Task`：领域需要把运行时的未知状态保留为 string，并允许部分
 * 字段缺失；接口边界由 `api/targets.ts` 的显式适配器从 `Task` 逐字段映射而来，
 * 不再用 `as` 断言连接接口响应。
 */
export interface PreparationTaskSnapshot {
  id: string
  status: string
  progress?: number | null
  created_at?: string | null
  updated_at?: string | null
  error_message?: string | null
  failure_diagnostics?: TaskFailureDiagnosticsPayload | null
  domain?: Record<string, unknown> | null
  tool_slug?: string | null
}

export type PreparationUnknownReason =
  | 'lookup_failed'
  | 'lookup_incomplete'
  | 'detail_incomplete'
  | 'success_without_artifact'
  | 'unrecognized_status'
  | 'submit_uncertain'

export type StructurePreparationState =
  | { status: 'ready'; taskId: string | null; taskStatus: string | null }
  | { status: 'preparing'; taskId: string; taskStatus: string; progress: number | null }
  | { status: 'failed'; taskId: string; taskStatus: string; reason: string }
  | {
      status: 'unknown'
      reason: PreparationUnknownReason
      taskId: string | null
      taskStatus: string | null
      /** 可公开的业务错误原因（查询失败时来自后端 message，不含传输技术细节）。 */
      detail?: string
    }
  | { status: 'idle'; taskId: null }

export type PreparationBlocker = 'missing_structure_file' | null

export function normalizeTaskStatus(status: unknown): string {
  return typeof status === 'string' ? status.trim().toLowerCase() : ''
}

export function preparationTaskKeyword(structureId: string): string {
  return structureId.trim().slice(0, PREPARATION_KEYWORD_LENGTH)
}

export function structureHasPreparedArtifact(
  structure: Pick<ProteinStructureDetail, 'prepared_urn' | 'prepared_file_id'> | null | undefined
): boolean {
  if (!structure) {
    return false
  }
  return Boolean(
    structure.prepared_file_id?.trim() || structure.prepared_urn?.trim()
  )
}

export function structureHasSourceFile(
  structure:
    | Pick<ProteinStructureDetail, 'structure_urn' | 'structure_file_id'>
    | null
    | undefined
): boolean {
  if (!structure) {
    return false
  }
  return Boolean(structure.structure_file_id?.trim() || structure.structure_urn?.trim())
}

export function getPreparationBlocker(
  structure:
    | Pick<ProteinStructureDetail, 'structure_urn' | 'structure_file_id'>
    | null
    | undefined
): PreparationBlocker {
  if (!structure) {
    return 'missing_structure_file'
  }
  return structureHasSourceFile(structure) ? null : 'missing_structure_file'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** 任务详情的 `domain` 是否精确指向该结构。 */
export function taskMatchesPreparationStructure(
  task: Pick<PreparationTaskSnapshot, 'domain'> | null | undefined,
  structureId: string
): boolean {
  if (!task || !structureId) {
    return false
  }
  const domain = asRecord(task.domain)
  if (!domain) {
    return false
  }
  return (
    domain.kind === PREPARATION_DOMAIN_KIND &&
    typeof domain.structure_id === 'string' &&
    domain.structure_id === structureId
  )
}

function isUnverifiablePreparationCandidate(task: PreparationTaskSnapshot): boolean {
  const domain = asRecord(task.domain)
  if (!domain) {
    return true
  }
  if (domain.kind !== PREPARATION_DOMAIN_KIND) {
    return false
  }
  return typeof domain.structure_id !== 'string' || !domain.structure_id.trim()
}

function timestampOf(task: PreparationTaskSnapshot): number {
  const raw = task.created_at ?? task.updated_at ?? ''
  const parsed = typeof raw === 'string' ? Date.parse(raw) : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

/** 最新口径：`created_at desc, id desc`（与任务列表排序一致）。 */
export function comparePreparationTaskRecency(
  a: PreparationTaskSnapshot,
  b: PreparationTaskSnapshot
): number {
  const delta = timestampOf(a) - timestampOf(b)
  if (delta !== 0) {
    return delta
  }
  return a.id.localeCompare(b.id)
}

export interface PreparationTaskSelection {
  latest: PreparationTaskSnapshot | null
  hasUnverifiableCandidate: boolean
}

export function selectLatestPreparationTask(
  tasks: readonly PreparationTaskSnapshot[] | null | undefined,
  structureId: string
): PreparationTaskSelection {
  let latest: PreparationTaskSnapshot | null = null
  let hasUnverifiableCandidate = false
  for (const task of tasks ?? []) {
    if (taskMatchesPreparationStructure(task, structureId)) {
      if (!latest || comparePreparationTaskRecency(task, latest) > 0) {
        latest = task
      }
    } else if (isUnverifiablePreparationCandidate(task)) {
      hasUnverifiableCandidate = true
    }
  }
  return { latest, hasUnverifiableCandidate }
}

/** 失败原因优先取 diagnostics，其次任务自身的 error_message。 */
export function resolvePreparationFailureReason(
  task: Pick<PreparationTaskSnapshot, 'error_message' | 'failure_diagnostics'> | null | undefined
): string {
  if (!task) {
    return ''
  }
  const diagnostics = task.failure_diagnostics ?? null
  const candidates = [
    diagnostics?.error_message,
    diagnostics?.standard_artifact_message,
    diagnostics?.stderr,
    task.error_message,
    diagnostics?.stdout
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  return ''
}

export interface ResolvePreparationStateInput {
  structureId: string
  structure: Pick<
    ProteinStructureDetail,
    'prepared_urn' | 'prepared_file_id' | 'structure_urn' | 'structure_file_id'
  >
  /** 查询到的任务详情；`null` 表示任务查询本身失败。 */
  tasks: readonly PreparationTaskSnapshot[] | null
  lookupTruncated?: boolean
  /** 任务查询失败时可公开的业务原因；仅用于 unknown.lookup_failed 展示。 */
  lookupErrorDetail?: string
  /** 后端提交回执/刚查到的任务，可作为后端真值参与判定（非本地缓存）。 */
  knownTask?: PreparationTaskSnapshot | null
}

export function resolvePreparationState(
  input: ResolvePreparationStateInput
): StructurePreparationState {
  const candidates: PreparationTaskSnapshot[] = []
  if (input.tasks) {
    candidates.push(...input.tasks)
  }
  if (input.knownTask) {
    candidates.push(input.knownTask)
  }
  const { latest, hasUnverifiableCandidate } = selectLatestPreparationTask(
    candidates,
    input.structureId
  )

  if (structureHasPreparedArtifact(input.structure)) {
    return {
      status: 'ready',
      taskId: latest?.id ?? null,
      taskStatus: latest ? normalizeTaskStatus(latest.status) || null : null
    }
  }

  if (input.tasks === null && !input.knownTask) {
    const detail = input.lookupErrorDetail?.trim()
    return detail
      ? { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null, detail }
      : { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null }
  }

  if (latest) {
    const status = normalizeTaskStatus(latest.status)
    if (PREPARING_STATUSES.has(status)) {
      return {
        status: 'preparing',
        taskId: latest.id,
        taskStatus: status,
        progress: typeof latest.progress === 'number' ? latest.progress : null
      }
    }
    if (FAILED_STATUSES.has(status)) {
      return {
        status: 'failed',
        taskId: latest.id,
        taskStatus: status,
        reason: resolvePreparationFailureReason(latest)
      }
    }
    if (status === 'success') {
      return {
        status: 'unknown',
        reason: 'success_without_artifact',
        taskId: latest.id,
        taskStatus: status
      }
    }
    return {
      status: 'unknown',
      reason: 'unrecognized_status',
      taskId: latest.id,
      taskStatus: status || null
    }
  }

  if (hasUnverifiableCandidate) {
    return { status: 'unknown', reason: 'detail_incomplete', taskId: null, taskStatus: null }
  }
  if (input.lookupTruncated) {
    return { status: 'unknown', reason: 'lookup_incomplete', taskId: null, taskStatus: null }
  }
  return { status: 'idle', taskId: null }
}

export function canSubmitPreparation(
  state: StructurePreparationState | null | undefined,
  structure: Pick<ProteinStructureDetail, 'structure_urn' | 'structure_file_id'> | null | undefined
): boolean {
  if (!state) {
    return false
  }
  if (state.status !== 'idle' && state.status !== 'failed') {
    return false
  }
  return structureHasSourceFile(structure)
}

export function isPreparationInProgress(
  state: StructurePreparationState | null | undefined
): boolean {
  return state?.status === 'preparing'
}

export function buildKnownPreparationTask(
  taskId: string,
  structureId: string,
  status: string,
  progress: number | null = null
): PreparationTaskSnapshot {
  return {
    id: taskId,
    status,
    progress,
    created_at: new Date().toISOString(),
    domain: { kind: PREPARATION_DOMAIN_KIND, structure_id: structureId }
  }
}
