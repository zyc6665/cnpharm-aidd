/**
 * 靶点结构域的展示层计算。
 *
 * P-06~P-11 只负责编排，日期/置信度/来源文案与 3D 预览所需的
 * `TypedArtifact` 组装全部收敛在这里，便于单测覆盖。
 */
import { formatDateTimeSeconds } from '@/utils/datetime'
import type { ArtifactVersionFile, TypedArtifact } from '@/types/artifacts'
import type {
  ProteinStructureDetail,
  StructureFileLink,
  ToolRef,
} from '@/types/targets'

/** 缺省占位符，保持与口袋域一致。 */
const PLACEHOLDER = '-'

/** 结构 3D 预览优先使用的文件角色（结构 → 准备后结构 → pdbqt）。 */
export const STRUCTURE_PREVIEW_FILE_ROLES: readonly string[] = ['structure', 'prepared', 'pdbqt']

const STRUCTURE_FILE_EXTENSION: Record<string, string> = {
  structure: '.pdb',
  prepared: '.pdb',
  pdbqt: '.pdbqt',
}

/** 文本占位：空串/null/undefined 一律显示 `-`。 */
export function formatOptionalText(value: string | null | undefined): string {
  if (typeof value !== 'string') {
    return PLACEHOLDER
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : PLACEHOLDER
}

/** 时间戳展示（本地时间 YYYY-MM-DD HH:mm:ss）；无法解析时回退为原始文本。 */
export function formatTargetDateTime(value: string | null | undefined): string {
  if (!value) {
    return PLACEHOLDER
  }
  return formatDateTimeSeconds(value)
}

/** 平均 pLDDT 展示（保留两位小数）。 */
/**
 * pLDDT 置信度分档（AlphaFold/ESMFold 通用口径）：
 * ≥90 很高、70~90 可信、50~70 低、<50 很低。
 * 只给数字时研发人员不知道 87 算好还是不好，所以展示层要带一档文字。
 */
export type PlddtBand = 'veryHigh' | 'confident' | 'low' | 'veryLow'

export function plddtBand(value: number | null | undefined): PlddtBand | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  if (value >= 90) return 'veryHigh'
  if (value >= 70) return 'confident'
  if (value >= 50) return 'low'
  return 'veryLow'
}

export function formatPlddtMean(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : PLACEHOLDER
}

/** 模型/工具标识展示：`name version`，缺失时显示占位符。 */
export function formatToolRef(ref: ToolRef | null | undefined): string {
  if (!ref) {
    return PLACEHOLDER
  }
  const name = ref.name?.trim() ?? ''
  const version = ref.version?.trim() ?? ''
  if (name && version) {
    return `${name} ${version}`
  }
  if (name) {
    return name
  }
  return version || PLACEHOLDER
}

/**
 * 结构版本展示：按“有效版本字段”而不是“名称是否存在”选择。
 *
 * 1. 模型版本非空 → 模型名 + 模型版本；
 * 2. 否则工具版本非空 → 工具名 + 工具版本（同一模型名、不同工具版本时可区分）；
 * 3. 都没有版本时回退到明确标记的摘要 `sha256:<前8位>`，或明确“未知版本”。
 */
export function formatStructureVersion(
  structure: Pick<ProteinStructureDetail, 'model' | 'tool' | 'sha256'>,
  translate?: (key: string) => string
): string {
  const modelVersion = structure.model?.version?.trim() ?? ''
  if (modelVersion) {
    return formatToolRef(structure.model)
  }
  const toolVersion = structure.tool?.version?.trim() ?? ''
  if (toolVersion) {
    return formatToolRef(structure.tool)
  }
  const modelName = structure.model?.name?.trim() ?? ''
  const toolName = structure.tool?.name?.trim() ?? ''
  const fallbackName = modelName || toolName
  const digest = structure.sha256?.trim() ?? ''
  const unknownLabel = translate ? translate('targets.prepare.versionUnknown') : '未知版本'
  if (digest) {
    const digestLabel = `sha256:${digest.slice(0, 8)}`
    return fallbackName ? `${fallbackName} · ${digestLabel}` : digestLabel
  }
  if (fallbackName) {
    return `${fallbackName} · ${unknownLabel}`
  }
  return unknownLabel
}

/** 按偏好角色挑一个可下载的结构文件；找不到返回 null。 */
export function pickStructureFile(
  files: readonly StructureFileLink[],
  preferredRoles: readonly string[] = STRUCTURE_PREVIEW_FILE_ROLES
): StructureFileLink | null {
  for (const role of preferredRoles) {
    const match = files.find((file) => file.role === role && file.download_url)
    if (match) {
      return match
    }
  }
  // 调用方给定的角色全部落空时，仍按默认优先级（结构 → 准备后 → pdbqt）兜底，
  // 避免因为清单顺序把 pdbqt 当成首选渲染。
  for (const role of STRUCTURE_PREVIEW_FILE_ROLES) {
    if (preferredRoles.includes(role)) {
      continue
    }
    const match = files.find((file) => file.role === role && file.download_url)
    if (match) {
      return match
    }
  }
  return files.find((file) => Boolean(file.download_url)) ?? null
}

function structureFileName(structureId: string, role: string): string {
  const extension = STRUCTURE_FILE_EXTENSION[role] ?? '.pdb'
  return `${structureId}-${role}${extension}`
}

/**
 * 把结构详情 + 文件清单组装成 `StructureArtifactPreview` 需要的 `TypedArtifact`。
 *
 * 后端 `GET /structures/{id}/pdb` 只返回 `{role, file_id, urn, download_url}`，
 * 不含文件名，因此这里按角色推断扩展名（structure/prepared → .pdb，pdbqt → .pdbqt）。
 */
export interface StructurePreviewBuildOptions {
  /** 允许的预览角色；默认 structure → prepared → pdbqt。 */
  roles?: readonly string[]
  /** 严格只接受指定角色（例如“查看准备结果”必须命中 prepared，不回退原始结构）。 */
  strict?: boolean
}

export function buildStructurePreviewArtifact(
  structure: ProteinStructureDetail,
  files: readonly StructureFileLink[],
  options: StructurePreviewBuildOptions = {}
): TypedArtifact | null {
  const roles = options.roles ?? STRUCTURE_PREVIEW_FILE_ROLES
  const primary = options.strict
    ? files.find(file => roles.includes(file.role) && Boolean(file.download_url)) ?? null
    : pickStructureFile(files, roles)
  if (!primary) {
    return null
  }

  const selectedFiles = options.strict
    ? files.filter(file => file.file_id === primary.file_id)
    : files
  const versionFiles: ArtifactVersionFile[] = selectedFiles.map((file, index) => ({
    id: file.file_id,
    role: file.role,
    file_id: file.file_id,
    is_primary: file.file_id === primary.file_id,
    sort_order: index,
    filename: structureFileName(structure.id, file.role),
    content_type: null,
    size_bytes: null,
    sha256: structure.sha256,
    download_url: file.download_url,
  }))

  return {
    id: structure.id,
    project_id: '',
    artifact_type: 'protein_structure',
    semantic_type: 'protein_structure',
    name: structureFileName(structure.id, primary.role),
    description: null,
    latest_version: {
      id: structure.id,
      version: 1,
      filename: structureFileName(structure.id, primary.role),
      content_type: null,
      size_bytes: 0,
      sha256: structure.sha256 ?? '',
      status: 'ready',
      created_at: structure.created_at ?? '',
      files: versionFiles,
    },
    created_at: structure.created_at ?? '',
    updated_at: structure.updated_at ?? '',
  }
}

/**
 * 结构来源的展示标签。
 *
 * 后端枚举是 `PREDICTED` / `IMPORTED` / `PREPARED`，直接印在页面上就是内部术语。
 * 这里翻成中文，未知值原样透出——宁可露出原始枚举，也不要吞成「-」让人以为是空数据。
 * 传入 translator 时使用双语词条（目标页接入 t），未传时保持既有中文口径。
 */
const STRUCTURE_SOURCE_LABELS: Record<string, string> = {
  PREDICTED: '预测',
  IMPORTED: '导入',
  PREPARED: '预处理',
}

const STRUCTURE_SOURCE_KEYS: Record<string, string> = {
  PREDICTED: 'targets.structure.sourcePredicted',
  IMPORTED: 'targets.structure.sourceImported',
  PREPARED: 'targets.structure.sourcePrepared',
}

export function formatSourceType(
  value: string | null | undefined,
  translate?: (key: string) => string
): string {
  if (!value) {
    return PLACEHOLDER
  }
  const sourceKey = STRUCTURE_SOURCE_KEYS[value]
  if (sourceKey && translate) {
    return translate(sourceKey)
  }
  return STRUCTURE_SOURCE_LABELS[value] ?? value
}

/**
 * 靶点类型的展示标签。
 *
 * 一期只支持蛋白（`PROTEIN`），但枚举留着其它类型的余地，因此做成映射而不是写死。
 */
const TARGET_TYPE_LABELS: Record<string, string> = {
  PROTEIN: '蛋白',
  RNA: 'RNA',
  DNA: 'DNA',
  SMALL_MOLECULE: '小分子',
}

export function formatTargetType(value: string | null | undefined): string {
  if (!value) {
    return PLACEHOLDER
  }
  return TARGET_TYPE_LABELS[value] ?? value
}

type ErrorLike = {
  response?: { data?: { message?: unknown; detail?: unknown } }
  message?: unknown
  code?: unknown
  isAxiosError?: unknown
  request?: unknown
  config?: unknown
}

function extractBackendMessage(cause: unknown): string {
  const data = (cause as ErrorLike | null | undefined)?.response?.data
  if (!data || typeof data !== 'object') {
    return ''
  }
  if (typeof data.message === 'string' && data.message.trim()) {
    return data.message.trim()
  }
  const detail = data.detail
  if (typeof detail === 'string' && detail.trim()) {
    return detail.trim()
  }
  if (Array.isArray(detail)) {
    const first = detail.find(item => item && typeof item === 'object' && 'msg' in item) as
      | { msg?: unknown }
      | undefined
    if (first && typeof first.msg === 'string' && first.msg.trim()) {
      return first.msg.trim()
    }
  }
  return ''
}

/**
 * 从请求异常里取用户可读的错误文案。
 *
 * 优先使用后端业务 message/detail；只有非传输类错误（普通 Error/对象）才回退
 * 到自身 message；axios 超时/网络错误等技术消息一律使用本地兜底，避免泄露
 * `timeout of 30000ms exceeded` / `Request failed with status code 500`。
 */
export function resolveTargetErrorMessage(cause: unknown, fallback: string): string {
  const backendMessage = extractBackendMessage(cause)
  if (backendMessage) {
    return backendMessage
  }

  const record = cause as ErrorLike | null | undefined
  const isTransportError = Boolean(
    record &&
      typeof record === 'object' &&
      (record.isAxiosError || record.code || record.request || record.config || record.response)
  )
  if (!isTransportError) {
    const message = record?.message
    if (typeof message === 'string' && message.trim()) {
      return message.trim()
    }
  }

  return fallback
}
