/**
 * 结果产物 → 下游兼容工具推荐（U45 / U13 G18）。
 *
 * 两个数据源，优先级明确：
 * 1. **后端反向查询** `GET /api/v1/artifacts/{artifactId}/compatible-tools`：
 *    由后端复用 `resolve_artifact_binding()` 校验角色与就绪状态，返回
 *    `ready / needs_preparation / needs_conversion / invalid` 四态；
 * 2. **类型初筛降级**：接口 404（后端尚未部署）或不可用时，拉取已发布工具
 *    列表，仅按 `contract.artifacts.inputs[].type` 与产物类型匹配。此模式
 *    **不校验角色、就绪状态与版本可用性**，必须由 UI 显式标注，绝不能把
 *    `status` 伪装成 `ready`。
 *
 * 本模块同时承担「防重复口径」的作用：结果页只从这里拿推荐，类型匹配规则
 * 不散落在模板里。请求封装放在这里（而不是 `api/artifacts.ts`），是为了与
 * fe-lineage 组的产物接口维护边界解耦，集成时便于收敛。
 */

import { get } from '@/api/request'
import { getToolList } from '@/api/tools'
import type { Tool } from '@/types/models'
import { normalizeWorkflowSemanticType } from '@/workflow/semantic-types'

/** 后端 `artifact_binding_resolver` 的四种绑定决策。 */
export type CompatibleToolStatus =
  | 'ready'
  | 'needs_preparation'
  | 'needs_conversion'
  | 'invalid'

/**
 * 推荐项。`status` 为 `null` 只可能来自类型初筛降级——表示「未校验」，
 * 不是「不可用」，UI 必须区分展示。
 */
export interface CompatibleToolItem {
  tool_id: string | null
  tool_slug: string
  tool_name: string
  input_slot: string
  status: CompatibleToolStatus | null
  reason: string | null
  suggested_tool_slug: string | null
  selected_role: string | null
  artifact_version_id: string | null
}

/** 后端 G18 响应体（`data` 部分）。`version` 兼容完整版本对象（w2-be）或纯版本号数字。 */
export interface CompatibleToolsPayload {
  artifact_id: string
  version_id: string | null
  version: number | { version?: number | null } | null
  items: CompatibleToolItem[]
}

function normalizeVersionNumber(raw: CompatibleToolsPayload['version']): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (raw && typeof raw === 'object' && typeof raw.version === 'number' && Number.isFinite(raw.version)) {
    return raw.version
  }
  return null
}

export type CompatibleToolSource = 'server' | 'type_only'

export interface CompatibleToolRecommendations {
  source: CompatibleToolSource
  artifactId: string
  versionId: string | null
  version: number | null
  items: CompatibleToolItem[]
}

/** 参与类型匹配的产物描述（结果 `outputs[]` 子集）。 */
export interface ArtifactTypeDescriptor {
  artifact_type?: string | null
  semantic_type?: string | null
  standard_type?: string | null
}

const COMPATIBLE_STATUS_SET = new Set<string>([
  'ready',
  'needs_preparation',
  'needs_conversion',
  'invalid'
])

export function compatibleToolStatusKey(status: CompatibleToolStatus | null): string {
  return `results.compatibleTools.status.${status ?? 'unverified'}`
}

/** 徽标颜色：仅表示「当前决策」，灰色代表未校验，不能读成失败。 */
export function compatibleToolStatusColor(status: CompatibleToolStatus | null): string {
  if (status === 'ready') return 'green'
  if (status === 'needs_preparation') return 'orange'
  if (status === 'needs_conversion') return 'blue'
  if (status === 'invalid') return 'red'
  return 'default'
}

/** 产物自身可能携带的三列类型，统一收敛成 workflow 语义类型后去重。 */
export function artifactSemanticTypeCandidates(artifact: ArtifactTypeDescriptor): string[] {
  const sources = [artifact.standard_type, artifact.semantic_type, artifact.artifact_type]
  const candidates: string[] = []
  for (const source of sources) {
    if (typeof source !== 'string' || !source.trim()) continue
    const normalized = normalizeWorkflowSemanticType(source)
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized)
    }
  }
  return candidates
}

function normalizeServerItem(raw: Partial<CompatibleToolItem> | null | undefined): CompatibleToolItem | null {
  if (!raw) return null
  const toolSlug = typeof raw.tool_slug === 'string' ? raw.tool_slug.trim() : ''
  const toolId = typeof raw.tool_id === 'string' && raw.tool_id.trim() ? raw.tool_id.trim() : null
  const inputSlot = typeof raw.input_slot === 'string' ? raw.input_slot.trim() : ''
  if (!inputSlot || (!toolId && !toolSlug)) {
    return null
  }

  const rawStatus = typeof raw.status === 'string' ? raw.status : ''
  return {
    tool_id: toolId,
    tool_slug: toolSlug || toolId || '',
    tool_name: typeof raw.tool_name === 'string' && raw.tool_name.trim() ? raw.tool_name : toolSlug,
    input_slot: inputSlot,
    status: COMPATIBLE_STATUS_SET.has(rawStatus) ? (rawStatus as CompatibleToolStatus) : null,
    reason: typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason : null,
    suggested_tool_slug:
      typeof raw.suggested_tool_slug === 'string' && raw.suggested_tool_slug.trim()
        ? raw.suggested_tool_slug
        : null,
    selected_role:
      typeof raw.selected_role === 'string' && raw.selected_role.trim() ? raw.selected_role : null,
    artifact_version_id:
      typeof raw.artifact_version_id === 'string' && raw.artifact_version_id.trim()
        ? raw.artifact_version_id
        : null
  }
}

/**
 * 纯类型初筛：只保留契约输入槽类型与产物类型相交的工具槽位。
 *
 * 明确不产出 `ready`：这里没有任何角色/就绪校验依据，统一用 `status: null`
 * 表示「未校验」。
 */
export function matchToolsByArtifactTypes(
  tools: readonly Tool[],
  artifactTypes: readonly string[],
  artifactVersionId: string | null
): CompatibleToolItem[] {
  if (artifactTypes.length === 0) {
    return []
  }

  const seen = new Set<string>()
  const items: CompatibleToolItem[] = []
  for (const tool of tools) {
    const slots = tool.contract?.artifacts?.inputs ?? []
    for (const slot of slots) {
      if (!slot?.name || !slot.type) continue
      const slotType = normalizeWorkflowSemanticType(slot.type)
      if (!artifactTypes.includes(slotType)) continue

      const key = `${tool.id}:${slot.name}`
      if (seen.has(key)) continue
      seen.add(key)

      items.push({
        tool_id: tool.id || null,
        tool_slug: tool.slug,
        tool_name: tool.name,
        input_slot: slot.name,
        status: null,
        reason: null,
        suggested_tool_slug: null,
        selected_role: null,
        artifact_version_id: artifactVersionId
      })
    }
  }
  return items
}

async function fetchServerCompatibleTools(
  artifactId: string,
  versionId: string | null
): Promise<CompatibleToolsPayload> {
  const response = await get<CompatibleToolsPayload, { version_id?: string }>(
    `/artifacts/${encodeURIComponent(artifactId)}/compatible-tools`,
    versionId ? { version_id: versionId } : undefined,
    { silent: true }
  )
  return response.data
}

async function fetchPublishedTools(): Promise<Tool[]> {
  const pageSize = 100
  const maxPages = 20
  const items: Tool[] = []
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await getToolList({ view: 'public', page, page_size: pageSize })
    // 管理员调用公开列表时后端不会强制过滤状态，这里再兜一层，只推荐已发布工具。
    items.push(...(response.data.items ?? []).filter(tool => tool.status === 'published'))
    const totalPages = response.data.total_pages ?? 0
    if (!totalPages || page >= totalPages) break
  }
  return items
}

export interface CompatibleToolDependencies {
  fetchServer?: (artifactId: string, versionId: string | null) => Promise<CompatibleToolsPayload>
  fetchTools?: () => Promise<Tool[]>
}

/**
 * 加载推荐：后端优先，任何失败都降级为类型初筛并如实标注来源。
 * 两路都失败时向上抛错，由页面展示可重试的错误态。
 */
export async function loadCompatibleToolRecommendations(
  artifact: ArtifactTypeDescriptor & { id: string; version_id?: string | null },
  versionId: string | null,
  dependencies: CompatibleToolDependencies = {}
): Promise<CompatibleToolRecommendations> {
  const fetchServer = dependencies.fetchServer ?? fetchServerCompatibleTools
  const fetchTools = dependencies.fetchTools ?? fetchPublishedTools

  try {
    const payload = await fetchServer(artifact.id, versionId)
    const items = (payload.items ?? [])
      .map(normalizeServerItem)
      .filter((item): item is CompatibleToolItem => item !== null)
    return {
      source: 'server',
      artifactId: payload.artifact_id ?? artifact.id,
      versionId: payload.version_id ?? versionId,
      version: normalizeVersionNumber(payload.version),
      items
    }
  } catch {
    const tools = await fetchTools()
    return {
      source: 'type_only',
      artifactId: artifact.id,
      versionId,
      version: null,
      items: matchToolsByArtifactTypes(
        tools,
        artifactSemanticTypeCandidates(artifact),
        versionId
      )
    }
  }
}
