import type { AssetArtifactType } from './enums.generated'
import type { CursorPageMeta } from './models'

// 契约枚举统一来自 codegen 产物（计划 §3.2，勿手改）。
export type { AssetArtifactType } from './enums.generated'

export interface ArtifactVersionFile {
  id: string
  role: string
  file_id: string
  is_primary: boolean
  sort_order: number
  filename?: string | null
  content_type?: string | null
  size_bytes?: number | null
  sha256?: string | null
  download_url: string
}

export interface ArtifactVersion {
  id: string
  version: number
  filename: string
  content_type?: string | null
  size_bytes: number
  sha256: string
  status: string
  manifest_json?: {
    metadata?: Record<string, unknown>
    [key: string]: unknown
  } | null
  // 标准化/工具写入的轻量摘要：分子数、行数、跳过原因等。列表页不必再打开
  // JSON 角色文件。
  summary_json?: Record<string, unknown> | null
  expires_at?: string | null
  created_at: string
  // 版本级来源：产出该版本的任务（source_task_id）与该任务的哪次尝试/重试
  // （source_attempt_id）。历史/上传版本可能为空，追溯 UI 需按可空处理。
  source_task_id?: string | null
  source_attempt_id?: string | null
  // G08/G10：版本关联文件的可用性。`missing_file_count` 统计关联记录存在但
  // 底层文件缺失/不可用的数量；`file_status` 是后端聚合后的文件状态。
  missing_file_count?: number
  file_status?: ArtifactVersionFileStatus
  files?: ArtifactVersionFile[]
}

export type ArtifactVersionFileStatus = 'available' | 'missing' | 'expired' | 'unavailable'

export interface ArtifactStandardizationSummary {
  status: 'succeeded' | 'partial' | 'failed' | (string & {})
  source_artifact_id?: string
  source_filename?: string
  source_format?: string
  input_count?: number
  output_count?: number
  valid_count?: number
  skipped_count?: number
  rejected_count?: number
  rejection_reasons?: Record<string, number>
  table_artifact_id?: string | null
  ligand_artifact_id?: string | null
  report_artifact_id?: string | null
  warnings?: string[]
  error?: string | null
}

export interface TypedArtifact {
  id: string
  project_id: string
  // 反序列化边界：后端已收敛为受控 8 值，但历史响应仍可能带 `type@version`/旧别名，
  // 这里保留 `(string & {})` 供边界容错；渲染分派处必须用类型守卫收窄，不能直接断言。
  artifact_type: AssetArtifactType | (string & {})
  semantic_type: string
  standard_type?: string | null
  standard_version?: number | null
  name: string
  description?: string | null
  /**
   * 后端 G09 起空版本产物会返回 `latest_version: null`（不再抛 500）。
   * 注意：`TypedArtifact` 仍保留非空声明以兼容既有未判空调用方（本次改动
   * 不允许触碰那些文件）；新代码读取时必须走 `getArtifactLatestVersion()`
   * 或可选链，不能假设运行时一定存在。
   */
  latest_version: ArtifactVersion
  // 实体级来源（首建任务）与最新版本 id，供追溯判定「实体级来源回退」。
  source_task_id?: string | null
  latest_version_id?: string | null
  versions?: ArtifactVersion[]
  deduplicated?: boolean
  // 仅上传接口返回：小分子文件在上传时被标准化后的摘要。
  standardization?: ArtifactStandardizationSummary | null
  created_at: string
  updated_at: string
  [key: string]: unknown
}

export interface ArtifactListResponse extends CursorPageMeta {
  items: TypedArtifact[]
  total?: number
  page?: number
  page_size?: number
  total_pages?: number
}

export type ArtifactLineageGraphNodeKind =
  | 'artifact'
  | 'version'
  | 'task'
  | 'workflow_node'

export type ArtifactLineageGraphEdgeKind =
  | 'has_version'
  | 'derived_from'
  | 'produced_by'
  | 'runs_task'
  | (string & {})

export interface ArtifactLineageGraphNode {
  id: string
  kind: ArtifactLineageGraphNodeKind
  label: string
  artifact_id?: string | null
  version_id?: string | null
  task_id?: string | null
  workflow_run_id?: string | null
  workflow_definition_id?: string | null
  workflow_node_id?: string | null
  name?: string | null
  artifact_type?: string | null
  semantic_type?: string | null
  standard_type?: string | null
  standard_version?: number | null
  source_task_id?: string | null
  source_attempt_id?: string | null
  latest_version_id?: string | null
  version?: number | null
  filename?: string | null
  content_type?: string | null
  size_bytes?: number | null
  status?: string | null
  tool_id?: string | null
  tool_name?: string | null
  tool_slug?: string | null
  created_at?: string | null
  updated_at?: string | null
  // G03/G04 新增（旧后端缺失，前端按 artifact.latest_version_id 自行判定）：
  is_latest?: boolean
  expires_at?: string | null
  source_scope?: ArtifactLineageSourceScope
  [key: string]: unknown
}

export type ArtifactLineageSourceScope = 'version' | 'artifact_fallback' | 'unknown' | (string & {})

export interface ArtifactLineageGraphEdge {
  id: string
  kind: ArtifactLineageGraphEdgeKind
  source: string
  target: string
  relation_type?: string | null
  lineage_id?: string | null
  project_id?: string | null
  created_at?: string | null
  // produced_by 边可选：version（版本级来源）/ artifact_fallback（实体级回退）
  source_scope?: ArtifactLineageSourceScope
  [key: string]: unknown
}

export interface ArtifactLineageGraphSummary {
  artifacts: number
  versions: number
  tasks: number
  workflow_nodes: number
  lineage_edges: number
  // G04 新增拆分计数（旧后端缺失时前端按 edges 自行计算）。
  derived_from_edges?: number
  produced_by_edges?: number
  has_version_edges?: number
  runs_task_edges?: number
  total_edges?: number
  dangling_edges?: number
}

export interface ArtifactCompatibleToolItem {
  tool_id: string
  tool_slug: string
  tool_name: string
  input_slot: string
  status: 'ready' | 'needs_preparation' | 'needs_conversion' | 'invalid' | (string & {})
  reason?: string | null
  suggested_tool_slug?: string | null
  selected_role?: string | null
  artifact_version_id?: string | null
}

export interface ArtifactCompatibleToolsResponse {
  artifact_id: string
  version_id: string
  version?: ArtifactVersion | null
  items: ArtifactCompatibleToolItem[]
}

export interface ArtifactLineageGraph {
  project_id: string
  nodes: ArtifactLineageGraphNode[]
  edges: ArtifactLineageGraphEdge[]
  summary: ArtifactLineageGraphSummary
}

export interface ArtifactUploadInput {
  file: File
  artifact_type: AssetArtifactType
  semantic_type: string
  standard_type?: string
  standard_version?: number
  description?: string
  expires_at?: string
  standardize?: boolean
}
