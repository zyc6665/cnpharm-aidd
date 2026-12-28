/**
 * 靶点结构域 API（P-06~P-11）。
 *
 * 约定：
 * - 全部请求走 `@/api/request`，并统一带 `{ silent: true, retry: 1 }`
 *   （列表/详情类可安全重试，写操作错误由页面就地呈现）。
 * - 路径不带 `/api/v1` 前缀，axios 实例的 `baseURL` 已是 `/api/v1`；
 *   只有 `structurePdbUrl` 返回浏览器可直接访问的完整路径。
 */
import { del, get, patch, post, put } from '@/api/request'
import { getTaskDetail, getTaskList } from '@/api/tasks'
import type { Task } from '@/types/models'
import {
  PREPARATION_KEYWORD_LENGTH,
  PREPARATION_TOOL_SLUG,
  type PreparationTaskSnapshot
} from '@/domain/targets/preparation'
import type {
  PaginatedTargets,
  PocketResidueList,
  PocketSummary,
  ProjectTargetLibrary,
  ProteinCreateInput,
  ProteinDetail,
  ProteinStructureDetail,
  StructureImportInput,
  StructurePdbManifest,
  StructurePredictInput,
  TargetCreateInput,
  TargetListParams,
  TargetSummary,
  TargetUpdateInput,
  TaskSubmission,
} from '@/types/targets'

const READ_OPTIONS = { silent: true, retry: 1 } as const

/** 结构准备入参（后端 `StructurePrepareRequest`）。 */
export interface StructurePrepareInput {
  tool_slug?: string
  params?: Record<string, string | number | boolean>
  priority?: 'low' | 'normal' | 'high'
}

/** GET /projects/{projectId}/targets */
export const listTargets = (projectId: string, params?: TargetListParams) =>
  get<PaginatedTargets, TargetListParams>(`/projects/${projectId}/targets`, params, READ_OPTIONS)

/** POST /projects/{projectId}/targets */
export const createTarget = (projectId: string, data: TargetCreateInput) =>
  post<TargetSummary>(`/projects/${projectId}/targets`, data, READ_OPTIONS)

/** GET /targets/{targetId} */
export const getTarget = (targetId: string) =>
  get<TargetSummary>(`/targets/${targetId}`, undefined, READ_OPTIONS)

/** PUT /targets/{targetId} */
export const updateTarget = (targetId: string, data: TargetUpdateInput) =>
  put<TargetSummary>(`/targets/${targetId}`, data, READ_OPTIONS)

/** DELETE /targets/{targetId} */
export const deleteTarget = (targetId: string) =>
  del<{ id: string }>(`/targets/${targetId}`, READ_OPTIONS)

/** POST /targets/{targetId}/proteins */
export const createProtein = (targetId: string, data: ProteinCreateInput) =>
  post<ProteinDetail>(`/targets/${targetId}/proteins`, data, READ_OPTIONS)

/** GET /proteins/{proteinId} */
export const getProtein = (proteinId: string) =>
  get<ProteinDetail>(`/proteins/${proteinId}`, undefined, READ_OPTIONS)

/** POST /proteins/{proteinId}/structures:predict → 任务提交回执（含 task_id） */
export const predictStructure = (proteinId: string, data: StructurePredictInput) =>
  post<TaskSubmission>(`/proteins/${proteinId}/structures:predict`, data, READ_OPTIONS)

/** POST /proteins/{proteinId}/structures:import */
export const importStructure = (proteinId: string, data: StructureImportInput) =>
  post<ProteinStructureDetail>(`/proteins/${proteinId}/structures:import`, data, READ_OPTIONS)

/** GET /proteins/{proteinId}/structures（后端返回 `{ items }`，非分页） */
export const listStructures = (proteinId: string) =>
  get<{ items: ProteinStructureDetail[] }>(
    `/proteins/${proteinId}/structures`,
    undefined,
    READ_OPTIONS
  )

/** GET /projects/{projectId}/targets/library（聚合查询：单次返回全部结构与口袋，避免 N+1） */
export const getProjectTargetLibrary = (projectId: string) =>
  get<ProjectTargetLibrary>(`/projects/${projectId}/targets/library`, undefined, READ_OPTIONS)

/** GET /structures/{structureId}（含 pockets） */
export const getStructure = (structureId: string) =>
  get<ProteinStructureDetail>(`/structures/${structureId}`, undefined, READ_OPTIONS)

/** PATCH /structures/{structureId} 更新可读展示名（不影响物理文件与 sha256） */
export const updateStructure = (structureId: string, data: { display_name: string | null }) =>
  patch<ProteinStructureDetail>(`/structures/${structureId}`, data, READ_OPTIONS)

/** POST /structures/{structureId}:prepare → 任务提交回执（含 task_id） */
export const prepareStructure = (structureId: string, data: StructurePrepareInput = {}) =>
  post<TaskSubmission>(`/structures/${structureId}:prepare`, data, READ_OPTIONS)

/** GET /structures/{structureId}/pdb 的浏览器访问地址（浏览器直连文件下载）。 */
export const structurePdbUrl = (structureId: string): string =>
  `/api/v1/structures/${structureId}/pdb`

/** GET /structures/{structureId}/pdb（结构化文件清单，含临时签名 download_url） */
export const getStructurePdbManifest = (structureId: string) =>
  get<StructurePdbManifest>(`/structures/${structureId}/pdb`, undefined, READ_OPTIONS)

/** GET /structures/{structureId}/pockets → `{ items }` */
export const listPockets = (structureId: string) =>
  get<{ items: PocketSummary[] }>(`/structures/${structureId}/pockets`, undefined, READ_OPTIONS)

/** POST /structures/{structureId}/pockets:predict → 任务提交回执 */
export const predictPockets = (structureId: string, data: StructurePredictInput = {}) =>
  post<TaskSubmission>(`/structures/${structureId}/pockets:predict`, data, READ_OPTIONS)

/** GET /pockets/{pocketId}（含 residues） */
export const getPocket = (pocketId: string) =>
  get<PocketSummary>(`/pockets/${pocketId}`, undefined, READ_OPTIONS)

/** POST /pockets/{pocketId}:select */
export const selectPocket = (pocketId: string, selected: boolean) =>
  post<PocketSummary>(`/pockets/${pocketId}:select`, { selected }, READ_OPTIONS)

/** GET /pockets/{pocketId}/residues?key_only= */
export const listPocketResidues = (pocketId: string, keyOnly?: boolean) =>
  get<PocketResidueList>(
    `/pockets/${pocketId}/residues`,
    keyOnly === undefined ? undefined : { key_only: keyOnly },
    READ_OPTIONS
  )

/** 准备任务候选查询上限：只取与结构 id 前 8 位匹配的最新任务。 */
export const PREPARATION_TASK_LOOKUP_LIMIT = 20

export interface PreparationTaskLookupResult {
  tasks: PreparationTaskSnapshot[]
  truncated: boolean
}

/** 接口边界显式适配：把后端 `Task` 归一化为准备领域模型，兼容未知状态与缺字段。 */
export function toPreparationTaskSnapshot(task: Task): PreparationTaskSnapshot {
  const domain =
    task.domain && typeof task.domain === 'object' && !Array.isArray(task.domain)
      ? { ...task.domain }
      : null
  return {
    id: String(task.id),
    // 后端契约是已知枚举，但运行时可能演进；领域保留原始字符串供未知态判定。
    status: typeof task.status === 'string' ? task.status : '',
    progress: typeof task.progress === 'number' ? task.progress : null,
    created_at: task.created_at ?? null,
    updated_at: task.updated_at ?? null,
    error_message: task.error_message ?? null,
    failure_diagnostics: task.failure_diagnostics ?? null,
    domain,
    tool_slug: task.tool_slug ?? null
  }
}

/** 按结构查找候选准备任务（U02 核对后的临时拼装，等待后端补 structure_id 过滤）：
 *
 * 1. `GET /tasks?project_id=&tool_slugs=protein-preparation&keyword=<id 前 8 位>`；
 * 2. 列表不返回 `domain`，所以逐个 `GET /tasks/{id}` 取详情，由调用方按
 *    `domain.kind === 'structure_preparation' && domain.structure_id === structureId` 精确过滤。
 *
 * 任何一步失败都会抛错，由调用方标记为「状态未知」，不能当作未准备。
 */
export const lookupStructurePreparationTasks = async (
  projectId: string,
  structureId: string
): Promise<PreparationTaskLookupResult> => {
  const keyword = structureId.trim().slice(0, PREPARATION_KEYWORD_LENGTH)
  const listResponse = await getTaskList(
    {
      project_id: projectId,
      tool_slugs: [PREPARATION_TOOL_SLUG],
      keyword,
      page: 1,
      page_size: PREPARATION_TASK_LOOKUP_LIMIT
    },
    { silent: true, retry: 1 }
  )
  const items = listResponse.data.items ?? []
  const total = listResponse.data.total ?? items.length
  const truncated = items.length >= PREPARATION_TASK_LOOKUP_LIMIT || total > items.length
  const details = await Promise.all(
    items
      .slice(0, PREPARATION_TASK_LOOKUP_LIMIT)
      .map(item => getTaskDetail(item.id, { silent: true, retry: 1 }))
  )
  return {
    tasks: details.map(response => toPreparationTaskSnapshot(response.data)),
    truncated
  }
}

/** 按任务 id 读取最新任务详情（提交准备后只此一次查询，不写持久缓存）。 */
export const fetchPreparationTaskDetail = async (
  taskId: string
): Promise<PreparationTaskSnapshot> => {
  const response = await getTaskDetail(taskId, { silent: true, retry: 1 })
  return toPreparationTaskSnapshot(response.data)
}
