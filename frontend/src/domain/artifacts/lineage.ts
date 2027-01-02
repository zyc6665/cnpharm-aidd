/**
 * Artifact 谱系的**分析与口径**纯函数（U20）。
 *
 * 为什么单独一层：
 * 1. 旧后端响应没有 `summary.derived_from_edges / dangling_edges / source_scope / is_latest`
 *    等增强字段，前端必须按 `nodes`/`edges` 自行推导，且不能盲信旧 `summary.tasks`
 *    （旧后端只收集 `Artifact.source_task_id`，非首建任务产出的版本会少算来源任务）。
 * 2. 「来源」只能来自显式数据：`source_scope`、版本节点 `source_task_id`、
 *    实体节点 `source_task_id`、`produced_by` 边。**严禁**按 `project_id`、时间戳、
 *    文件名相似度或任务输入文件猜测上游。
 * 3. 过期 / 不可读的判定需要统一口径，下载入口与提示共用。
 */

import type {
  ArtifactLineageGraph,
  ArtifactLineageGraphEdge,
  ArtifactLineageGraphNode,
  ArtifactLineageGraphSummary
} from '@/types/artifacts'

export type LineageProvenanceScope = 'version' | 'artifact_fallback' | 'unknown'

export interface LineageCountMismatch {
  field: string
  declared: number
  actual: number
}

export interface LineageSummaryBreakdown {
  artifacts: number
  versions: number
  sourceTasks: number
  workflowNodes: number
  derivedFromEdges: number
  producedByEdges: number
  hasVersionEdges: number
  runsTaskEdges: number
  /** 包含 `describes` 等非 `derived_from` 的 `ArtifactLineage` 关系边计数；与 `derivedFromEdges` 之和对齐后端 `lineage_edges`。 */
  otherEdges: number
  totalEdges: number
  danglingEdges: number
  danglingEdgeIds: string[]
  declaredLineageEdges: number | null
  mismatches: LineageCountMismatch[]
  hasAnomaly: boolean
}

export interface VersionDownloadState {
  canDownload: boolean
  /** 禁用下载时的 i18n 键；可下载时为 null。 */
  reasonKey: string | null
  expired: boolean
}

export interface LineageVersionOption {
  node: ArtifactLineageGraphNode
  versionNodeId: string
  artifactNode: ArtifactLineageGraphNode | null
  artifactId: string | null
  versionId: string | null
  label: string
  artifactLabel: string
  isLatest: boolean
  provenance: LineageProvenanceScope
  download: VersionDownloadState
  searchText: string
}

export interface LineageTraceLink {
  edge: ArtifactLineageGraphEdge
  node: ArtifactLineageGraphNode
  nodeId: string
}

export interface LineageTraceProvenance {
  edge: ArtifactLineageGraphEdge | null
  taskNode: ArtifactLineageGraphNode | null
  taskId: string | null
  sourceScope: LineageProvenanceScope
  dangling: boolean
}

export interface LineageTraceView {
  versions: LineageVersionOption[]
  selected: LineageVersionOption | null
  upstream: LineageTraceLink[]
  downstream: LineageTraceLink[]
  producedBy: LineageTraceProvenance[]
  workflowNodes: ArtifactLineageGraphNode[]
  derivedFromEdges: ArtifactLineageGraphEdge[]
}

export interface LineageFocusQuery {
  taskId?: string | null
  artifactId?: string | null
  versionId?: string | null
}

export type LineageSelectionMatch = 'versionId' | 'artifactId' | 'taskId' | 'default' | 'none'

export interface LineageSelectionResult {
  versionNodeId: string | null
  matchedBy: LineageSelectionMatch
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nodeIdOfVersion(node: ArtifactLineageGraphNode): string {
  return node.version_id ? `version:${node.version_id}` : node.id
}

function versionNodeMatchesId(node: ArtifactLineageGraphNode, versionId: string): boolean {
  return node.version_id === versionId || node.id === `version:${versionId}` || node.id === versionId
}

function artifactNodeMatchesId(node: ArtifactLineageGraphNode, artifactId: string): boolean {
  return node.artifact_id === artifactId || node.id === `artifact:${artifactId}`
}

function taskNodeMatchesId(node: ArtifactLineageGraphNode, taskId: string): boolean {
  return node.task_id === taskId || node.id === `task:${taskId}`
}

/** 从节点/边集合构建索引，避免模板里反复线性查找。 */
export function indexLineageGraph(graph: ArtifactLineageGraph): {
  nodes: ArtifactLineageGraphNode[]
  edges: ArtifactLineageGraphEdge[]
  nodesById: Map<string, ArtifactLineageGraphNode>
  artifactNodes: ArtifactLineageGraphNode[]
  versionNodes: ArtifactLineageGraphNode[]
  taskNodes: ArtifactLineageGraphNode[]
  workflowNodes: ArtifactLineageGraphNode[]
} {
  const nodes = graph.nodes ?? []
  const edges = graph.edges ?? []
  const nodesById = new Map<string, ArtifactLineageGraphNode>()
  for (const node of nodes) {
    nodesById.set(node.id, node)
  }
  return {
    nodes,
    edges,
    nodesById,
    artifactNodes: nodes.filter(node => node.kind === 'artifact'),
    versionNodes: nodes.filter(node => node.kind === 'version'),
    taskNodes: nodes.filter(node => node.kind === 'task'),
    workflowNodes: nodes.filter(node => node.kind === 'workflow_node')
  }
}

/**
 * 谱系摘要拆分：所有计数优先从实际 `nodes` / `edges` 推导，
 * 后端增强字段只用于「一致性比对」与补足前端看不到的悬空行（如被丢弃的 lineage 行）。
 */
export function computeLineageSummary(graph: ArtifactLineageGraph): LineageSummaryBreakdown {
  const { nodes, edges, artifactNodes, versionNodes, taskNodes, workflowNodes } = indexLineageGraph(graph)
  const summary = (graph.summary ?? {}) as Partial<ArtifactLineageGraphSummary>

  const artifactIds = new Set<string>()
  for (const node of artifactNodes) artifactIds.add(node.artifact_id ?? node.id)
  const versionIds = new Set<string>()
  for (const node of versionNodes) versionIds.add(node.version_id ?? node.id)
  const taskIds = new Set<string>()
  for (const node of taskNodes) taskIds.add(node.task_id ?? node.id)

  const artifacts = nodes.length ? artifactIds.size : asNumber(summary.artifacts)
  const versions = nodes.length ? versionIds.size : asNumber(summary.versions)
  // 实际来源任务数从 task 节点集合计算：旧 summary.tasks 只统计 Artifact.source_task_id，
  // 会漏掉「非首建任务产出的版本」对应的任务。
  const sourceTasks = nodes.length ? taskIds.size : asNumber(summary.tasks)
  const workflowNodeCount = nodes.length ? workflowNodes.length : asNumber(summary.workflow_nodes)

  let derivedFromEdges = 0
  let producedByEdges = 0
  let hasVersionEdges = 0
  let runsTaskEdges = 0
  let otherEdges = 0
  const nodeIds = new Set(nodes.map(node => node.id))
  const danglingEdgeIds: string[] = []

  for (const edge of edges) {
    if (edge.kind === 'derived_from') derivedFromEdges += 1
    else if (edge.kind === 'produced_by') producedByEdges += 1
    else if (edge.kind === 'has_version') hasVersionEdges += 1
    else if (edge.kind === 'runs_task') runsTaskEdges += 1
    else otherEdges += 1

    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      danglingEdgeIds.push(edge.id)
    }
  }

  const declaredDangling = typeof summary.dangling_edges === 'number' ? summary.dangling_edges : 0
  const danglingEdges = Math.max(danglingEdgeIds.length, declaredDangling)
  const totalEdges = edges.length

  const mismatches: LineageCountMismatch[] = []
  const compare = (field: keyof ArtifactLineageGraphSummary, actual: number): void => {
    const declared = summary[field]
    if (typeof declared === 'number' && declared !== actual) {
      mismatches.push({ field, declared, actual })
    }
  }
  // `lineage_edges` 统计全部 ArtifactLineage 关系行（包含 derived_from 与 describes 等其他关系），
  // 若存在因端点缺失被丢弃的行，两者仍会不一致，需要显式暴露。
  compare('lineage_edges', derivedFromEdges + otherEdges)
  compare('derived_from_edges', derivedFromEdges)
  compare('produced_by_edges', producedByEdges)
  compare('has_version_edges', hasVersionEdges)
  compare('runs_task_edges', runsTaskEdges)
  compare('total_edges', totalEdges)

  return {
    artifacts,
    versions,
    sourceTasks,
    workflowNodes: workflowNodeCount,
    derivedFromEdges,
    producedByEdges,
    hasVersionEdges,
    runsTaskEdges,
    otherEdges,
    totalEdges,
    danglingEdges,
    danglingEdgeIds,
    declaredLineageEdges:
      typeof summary.lineage_edges === 'number' ? summary.lineage_edges : null,
    mismatches,
    hasAnomaly: danglingEdges > 0 || mismatches.length > 0
  }
}

/** 版本是否是最新版本：优先用后端 `is_latest`，缺失时按实体节点 `latest_version_id` 判定。 */
export function isVersionNodeLatest(
  versionNode: ArtifactLineageGraphNode,
  artifactNode: ArtifactLineageGraphNode | null | undefined
): boolean {
  if (typeof versionNode.is_latest === 'boolean') return versionNode.is_latest
  const latestId = artifactNode?.latest_version_id
  if (!latestId) return false
  return versionNode.version_id === latestId || versionNode.id === `version:${latestId}`
}

function findArtifactNodeForVersion(
  versionNode: ArtifactLineageGraphNode,
  graph: ArtifactLineageGraph,
  artifactNodes?: ArtifactLineageGraphNode[]
): ArtifactLineageGraphNode | null {
  const artifacts = artifactNodes ?? indexLineageGraph(graph).artifactNodes
  if (versionNode.artifact_id) {
    const matched = artifacts.find(node => artifactNodeMatchesId(node, versionNode.artifact_id as string))
    if (matched) return matched
  }
  // 回退：沿 has_version 边从版本节点反查实体节点（不猜，只走图里的显式边）。
  for (const edge of graph.edges ?? []) {
    if (edge.kind !== 'has_version' || edge.target !== versionNode.id) continue
    const artifact = artifacts.find(node => node.id === edge.source)
    if (artifact) return artifact
  }
  return null
}

function producedByEdgeForVersion(
  versionNode: ArtifactLineageGraphNode,
  graph: ArtifactLineageGraph
): ArtifactLineageGraphEdge | null {
  for (const edge of graph.edges ?? []) {
    if (edge.kind === 'produced_by' && edge.target === versionNode.id) return edge
  }
  return null
}

/**
 * 版本来源口径：
 * - 后端显式 `source_scope` 优先；
 * - `produced_by` 边上的 `source_scope` 次之；
 * - 旧响应按「版本自身 source_task_id → 实体 source_task_id → unknown」推导。
 * 不会从 project_id / 时间 / 文件名推断。
 */
export function resolveVersionProvenance(
  versionNode: ArtifactLineageGraphNode,
  graph: ArtifactLineageGraph,
  artifactNode?: ArtifactLineageGraphNode | null
): LineageProvenanceScope {
  const explicit = normalizeScope(versionNode.source_scope)
  if (explicit) return explicit

  const edgeScope = normalizeScope(producedByEdgeForVersion(versionNode, graph)?.source_scope)
  if (edgeScope) return edgeScope

  if (versionNode.source_task_id) return 'version'
  const artifact = artifactNode ?? findArtifactNodeForVersion(versionNode, graph)
  if (artifact?.source_task_id) return 'artifact_fallback'
  return 'unknown'
}

function normalizeScope(value: unknown): LineageProvenanceScope | null {
  if (value === 'version' || value === 'artifact_fallback' || value === 'unknown') return value
  return null
}

export function isVersionExpired(expiresAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!expiresAt) return false
  const timestamp = Date.parse(expiresAt)
  if (Number.isNaN(timestamp)) return false
  return timestamp <= now
}

/**
 * 下载可用性：
 * - 缺少 artifact_id / version_id：不可下载；
 * - `file_status` 非 `available`（missing / expired / unavailable）：不可下载并说明原因；
 * - `expires_at` 已过期：不可下载（即使旧后端没给 file_status）；
 * - `status` 非 `available`：视为不可用。
 */
export function resolveVersionDownloadState(
  node: ArtifactLineageGraphNode,
  now: number = Date.now()
): VersionDownloadState {
  const expiredByTime = isVersionExpired(node.expires_at, now)
  if (!node.artifact_id || !node.version_id) {
    return {
      canDownload: false,
      reasonKey: 'artifacts.lineage.downloadBlocked.missing',
      expired: expiredByTime
    }
  }

  const fileStatus = node.file_status
  if (fileStatus && fileStatus !== 'available') {
    return {
      canDownload: false,
      reasonKey: `artifacts.lineage.downloadBlocked.${fileStatus}`,
      expired: fileStatus === 'expired' || expiredByTime
    }
  }
  if (expiredByTime) {
    return {
      canDownload: false,
      reasonKey: 'artifacts.lineage.downloadBlocked.expired',
      expired: true
    }
  }
  if (typeof node.status === 'string' && node.status && node.status !== 'available') {
    return {
      canDownload: false,
      reasonKey: 'artifacts.lineage.downloadBlocked.unavailable',
      expired: false
    }
  }
  return { canDownload: true, reasonKey: null, expired: false }
}

function versionNumber(node: ArtifactLineageGraphNode): number {
  return typeof node.version === 'number' && Number.isFinite(node.version) ? node.version : -1
}

function buildVersionOptions(
  graph: ArtifactLineageGraph,
  now: number
): LineageVersionOption[] {
  const { versionNodes, artifactNodes } = indexLineageGraph(graph)
  const artifactOrder = new Map<string, number>()
  artifactNodes.forEach((node, index) => artifactOrder.set(node.id, index))

  const options = versionNodes.map(node => {
    const artifactNode = findArtifactNodeForVersion(node, graph, artifactNodes)
    const artifactLabel = artifactNode?.label || artifactNode?.name || node.artifact_id || ''
    const label = node.label || node.filename || node.version_id || node.id
    const provenance = resolveVersionProvenance(node, graph, artifactNode)
    const isLatest = isVersionNodeLatest(node, artifactNode)
    const download = resolveVersionDownloadState(node, now)
    const searchText = [
      label,
      node.filename,
      artifactLabel,
      node.artifact_id,
      node.version_id,
      node.version,
      node.source_task_id,
      node.standard_type
    ]
      .filter(value => value !== null && value !== undefined && value !== '')
      .join(' ')
      .toLowerCase()
    return {
      node,
      versionNodeId: node.id,
      artifactNode,
      artifactId: node.artifact_id ?? artifactNode?.artifact_id ?? null,
      versionId: node.version_id ?? null,
      label,
      artifactLabel,
      isLatest,
      provenance,
      download,
      searchText,
      sortArtifact: artifactOrder.get(artifactNode?.id ?? '') ?? Number.MAX_SAFE_INTEGER
    }
  })

  options.sort((left, right) => {
    if (left.sortArtifact !== right.sortArtifact) return left.sortArtifact - right.sortArtifact
    if (left.isLatest !== right.isLatest) return left.isLatest ? -1 : 1
    return versionNumber(right.node) - versionNumber(left.node)
  })

  return options.map(({ sortArtifact: _sortArtifact, ...option }) => option)
}

export function filterVersionOptions(
  options: LineageVersionOption[],
  keyword: string
): LineageVersionOption[] {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return options
  return options.filter(option => option.searchText.includes(needle))
}

/**
 * 按深链接 query 定位版本：
 * - `versionId` 精确命中；
 * - `artifactId` 定位到该产物的最新版本（无 is_latest 时取版本号最大）；
 * - `taskId` 定位到该任务产出的版本（优先 `produced_by` 边与版本级 `source_task_id`，
 *   仅在显式实体级回退且边存在时命中；不按时间/文件名猜测）；
 * - 都没有时默认选中最新版本。
 */
export function resolveLineageSelection(
  graph: ArtifactLineageGraph,
  focus: LineageFocusQuery
): LineageSelectionResult {
  const options = buildVersionOptions(graph, Date.now())
  if (!options.length) return { versionNodeId: null, matchedBy: 'none' }

  const versionId = focus.versionId?.trim()
  if (versionId) {
    const matched = options.find(option => option.versionId === versionId || option.versionNodeId === versionId)
    if (matched) return { versionNodeId: matched.versionNodeId, matchedBy: 'versionId' }
  }

  const artifactId = focus.artifactId?.trim()
  if (artifactId) {
    const candidates = options.filter(
      option => option.artifactId === artifactId || option.artifactNode?.id === `artifact:${artifactId}`
    )
    if (candidates.length) {
      const latest = candidates.find(option => option.isLatest) ?? candidates[0]
      if (latest) return { versionNodeId: latest.versionNodeId, matchedBy: 'artifactId' }
    }
  }

  const taskId = focus.taskId?.trim()
  if (taskId) {
    const producedVersionIds = new Set<string>()
    for (const edge of graph.edges ?? []) {
      if (edge.kind !== 'produced_by') continue
      if (edge.source === `task:${taskId}` || edge.source === taskId) {
        producedVersionIds.add(edge.target)
      }
    }
    const candidates = options.filter(
      option =>
        producedVersionIds.has(option.versionNodeId) ||
        option.node.source_task_id === taskId
    )
    if (candidates.length) {
      const latest = candidates.find(option => option.isLatest) ?? candidates[0]
      if (latest) return { versionNodeId: latest.versionNodeId, matchedBy: 'taskId' }
    }
  }

  const derivedNodeIds = new Set<string>()
  for (const edge of graph.edges ?? []) {
    if (edge.kind === 'derived_from') {
      derivedNodeIds.add(edge.source)
      derivedNodeIds.add(edge.target)
    }
  }
  const latestWithLineage = options.find(
    option => option.isLatest && derivedNodeIds.has(option.versionNodeId)
  )
  const anyWithLineage = options.find(option => derivedNodeIds.has(option.versionNodeId))
  const fallback =
    latestWithLineage ?? anyWithLineage ?? options.find(option => option.isLatest) ?? options[0]
  if (!fallback) return { versionNodeId: null, matchedBy: 'none' }
  return { versionNodeId: fallback.versionNodeId, matchedBy: 'default' }
}

export function buildLineageTraceView(
  graph: ArtifactLineageGraph,
  selectedVersionNodeId: string | null,
  now: number = Date.now()
): LineageTraceView {
  const { edges, nodesById, versionNodes, taskNodes, workflowNodes } = indexLineageGraph(graph)
  const versions = buildVersionOptions(graph, now)
  const selected = versions.find(option => option.versionNodeId === selectedVersionNodeId) ?? null
  const derivedFromEdges = edges.filter(edge => edge.kind === 'derived_from')

  if (!selected) {
    return {
      versions,
      selected: null,
      upstream: [],
      downstream: [],
      producedBy: [],
      workflowNodes: [],
      derivedFromEdges
    }
  }

  const selectedNode = selected.node
  const upstream: LineageTraceLink[] = []
  const downstream: LineageTraceLink[] = []
  for (const edge of derivedFromEdges) {
    if (edge.target === selectedNode.id) {
      const node = nodesById.get(edge.source)
      if (node) upstream.push({ edge, node, nodeId: edge.source })
    }
    if (edge.source === selectedNode.id) {
      const node = nodesById.get(edge.target)
      if (node) downstream.push({ edge, node, nodeId: edge.target })
    }
  }

  const producedBy: LineageTraceProvenance[] = []
  const producerTaskIds = new Set<string>()
  for (const edge of edges) {
    if (edge.kind !== 'produced_by' || edge.target !== selectedNode.id) continue
    const taskNode = nodesById.get(edge.source) ?? null
    const taskId = taskNode?.task_id ?? edge.source.replace(/^task:/, '')
    if (taskId) producerTaskIds.add(taskId)
    producedBy.push({
      edge,
      taskNode,
      taskId,
      sourceScope: resolveVersionProvenance(selectedNode, graph, selected.artifactNode),
      dangling: !taskNode
    })
  }

  // 版本节点自带显式 source_task_id 但缺少 produced_by 边（例如旧响应或边被丢弃）：
  // 只展示「来源任务缺失/悬空」提示，不把它伪装成完整来源。
  if (!producedBy.length) {
    const scope = selected.provenance
    const explicitTaskId =
      scope === 'version'
        ? selectedNode.source_task_id
        : scope === 'artifact_fallback'
          ? selected.artifactNode?.source_task_id ?? null
          : null
    if (explicitTaskId) {
      const taskNode = taskNodes.find(node => taskNodeMatchesId(node, explicitTaskId)) ?? null
      producerTaskIds.add(explicitTaskId)
      producedBy.push({
        edge: null,
        taskNode,
        taskId: explicitTaskId,
        sourceScope: scope,
        dangling: !taskNode
      })
    }
  }

  const workflowNodeMap = new Map<string, ArtifactLineageGraphNode>()
  for (const edge of edges) {
    if (edge.kind !== 'runs_task') continue
    if (!producerTaskIds.has(edge.target.replace(/^task:/, ''))) continue
    const node = nodesById.get(edge.source)
    if (node) workflowNodeMap.set(node.id, node)
  }
  for (const node of workflowNodes) {
    if (node.task_id && producerTaskIds.has(node.task_id)) {
      workflowNodeMap.set(node.id, node)
    }
  }

  return {
    versions,
    selected,
    upstream,
    downstream,
    producedBy,
    workflowNodes: [...workflowNodeMap.values()],
    derivedFromEdges
  }
}

/**
 * 版本节点 id 集合（供测试或外部定位使用）。
 */
export function listLineageVersionNodeIds(graph: ArtifactLineageGraph): string[] {
  return indexLineageGraph(graph).versionNodes.map(nodeIdOfVersion)
}

export { versionNodeMatchesId }
