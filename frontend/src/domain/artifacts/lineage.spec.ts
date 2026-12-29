import { describe, expect, it } from 'vitest'
import {
  buildLineageTraceView,
  computeLineageSummary,
  filterVersionOptions,
  isVersionExpired,
  resolveLineageSelection,
  resolveVersionDownloadState,
  resolveVersionProvenance
} from './lineage'
import type {
  ArtifactLineageGraph,
  ArtifactLineageGraphEdge,
  ArtifactLineageGraphNode
} from '@/types/artifacts'

function artifactNode(id: string, overrides: Partial<ArtifactLineageGraphNode> = {}): ArtifactLineageGraphNode {
  return {
    id: `artifact:${id}`,
    kind: 'artifact',
    label: `artifact-${id}`,
    artifact_id: id,
    latest_version_id: null,
    source_task_id: null,
    ...overrides
  }
}

function versionNode(
  id: string,
  artifactId: string,
  overrides: Partial<ArtifactLineageGraphNode> = {}
): ArtifactLineageGraphNode {
  return {
    id: `version:${id}`,
    kind: 'version',
    label: `file-${id}`,
    artifact_id: artifactId,
    version_id: id,
    version: 1,
    filename: `${id}.csv`,
    status: 'available',
    source_task_id: null,
    ...overrides
  }
}

function taskNode(id: string, overrides: Partial<ArtifactLineageGraphNode> = {}): ArtifactLineageGraphNode {
  return {
    id: `task:${id}`,
    kind: 'task',
    label: `task-${id}`,
    task_id: id,
    ...overrides
  }
}

function edge(
  kind: string,
  source: string,
  target: string,
  overrides: Partial<ArtifactLineageGraphEdge> = {}
): ArtifactLineageGraphEdge {
  return {
    id: `${source}->${target}:${kind}`,
    kind,
    source,
    target,
    ...overrides
  }
}

function makeGraph(overrides: Partial<ArtifactLineageGraph> = {}): ArtifactLineageGraph {
  const nodes: ArtifactLineageGraphNode[] = [
    artifactNode('a1', { latest_version_id: 'v2', source_task_id: 't1' }),
    versionNode('v1', 'a1', { version: 1, source_task_id: 't0' }),
    versionNode('v2', 'a1', { version: 2, source_task_id: 't1' }),
    versionNode('v3', 'a1', { version: 3, source_task_id: null }),
    taskNode('t0'),
    taskNode('t1'),
    taskNode('t2', { tool_slug: 'lvpocket' }),
    {
      id: 'workflow-node:run-1:node-a',
      kind: 'workflow_node',
      label: 'node-a',
      workflow_run_id: 'run-1',
      workflow_node_id: 'node-a',
      task_id: 't1'
    }
  ]
  const edges: ArtifactLineageGraphEdge[] = [
    edge('has_version', 'artifact:a1', 'version:v1'),
    edge('has_version', 'artifact:a1', 'version:v2'),
    edge('has_version', 'artifact:a1', 'version:v3'),
    edge('produced_by', 'task:t0', 'version:v1', { source_scope: 'version' }),
    edge('produced_by', 'task:t1', 'version:v2', { source_scope: 'version' }),
    edge('produced_by', 'task:t2', 'version:v3', { source_scope: 'artifact_fallback' }),
    edge('runs_task', 'workflow-node:run-1:node-a', 'task:t1'),
    edge('derived_from', 'version:v1', 'version:v2'),
    edge('derived_from', 'version:v2', 'version:v3')
  ]
  return {
    project_id: 'project-1',
    nodes,
    edges,
    summary: {
      artifacts: 1,
      versions: 3,
      tasks: 2,
      workflow_nodes: 1,
      lineage_edges: 2
    },
    ...overrides
  }
}

describe('computeLineageSummary', () => {
  it('按 edges 拆分 derived_from 与全部关系边，并从 task 节点集合计算实际来源任务数', () => {
    const graph = makeGraph({
      summary: {
        artifacts: 1,
        versions: 3,
        // 旧后端少算：实际 task 节点有 t0/t1/t2 三个
        tasks: 1,
        workflow_nodes: 1,
        lineage_edges: 2
      }
    })

    const summary = computeLineageSummary(graph)

    expect(summary.artifacts).toBe(1)
    expect(summary.versions).toBe(3)
    expect(summary.sourceTasks).toBe(3)
    expect(summary.workflowNodes).toBe(1)
    expect(summary.derivedFromEdges).toBe(2)
    expect(summary.producedByEdges).toBe(3)
    expect(summary.hasVersionEdges).toBe(3)
    expect(summary.runsTaskEdges).toBe(1)
    expect(summary.totalEdges).toBe(9)
    expect(summary.danglingEdges).toBe(0)
    expect(summary.mismatches).toEqual([])
    expect(summary.hasAnomaly).toBe(false)
  })

  it('旧响应 summary.lineage_edges 与实际 derived_from 不一致时显式报异常', () => {
    const graph = makeGraph({
      summary: {
        artifacts: 1,
        versions: 3,
        tasks: 3,
        workflow_nodes: 1,
        // 旧后端按 lineage 行数统计：有一条端点缺失被丢弃的行
        lineage_edges: 3
      }
    })

    const summary = computeLineageSummary(graph)

    expect(summary.derivedFromEdges).toBe(2)
    expect(summary.mismatches).toEqual([
      { field: 'lineage_edges', declared: 3, actual: 2 }
    ])
    expect(summary.hasAnomaly).toBe(true)
  })

  it('检测悬空边：端点不在 nodes 中的边计入 dangling 并带出 id', () => {
    const graph = makeGraph()
    graph.edges.push(edge('derived_from', 'version:missing', 'version:v2'))

    const summary = computeLineageSummary(graph)

    expect(summary.danglingEdges).toBe(1)
    expect(summary.danglingEdgeIds).toEqual(['version:missing->version:v2:derived_from'])
    expect(summary.hasAnomaly).toBe(true)
  })

  it('新后端 summary 字段存在时做一致性比对，并尊重后端补报的 dangling_edges', () => {
    const graph = makeGraph({
      summary: {
        artifacts: 1,
        versions: 3,
        tasks: 3,
        workflow_nodes: 1,
        lineage_edges: 2,
        derived_from_edges: 2,
        produced_by_edges: 3,
        has_version_edges: 3,
        runs_task_edges: 1,
        total_edges: 9,
        dangling_edges: 1
      }
    })

    const summary = computeLineageSummary(graph)

    expect(summary.mismatches).toEqual([])
    expect(summary.danglingEdges).toBe(1)
    expect(summary.hasAnomaly).toBe(true)
  })

  it('lineage_edges 包含 describes 等非 derived_from 关系边时不应误报 mismatch', () => {
    const base = makeGraph()
    const versionIds = base.nodes.filter(n => n.kind === 'version').map(n => n.id)
    const graph = makeGraph({
      edges: [
        ...base.edges,
        { id: 'e-desc-1', source: versionIds[0]!, target: versionIds[1]!, kind: 'describes' },
      ],
      summary: {
        artifacts: 1,
        versions: 3,
        tasks: 3,
        workflow_nodes: 1,
        lineage_edges: 3,
        derived_from_edges: 2,
        produced_by_edges: 3,
        has_version_edges: 3,
        runs_task_edges: 1,
        total_edges: 10,
        dangling_edges: 0,
      },
    })

    const summary = computeLineageSummary(graph)

    expect(summary.derivedFromEdges).toBe(2)
    expect(summary.otherEdges).toBe(1)
    expect(summary.mismatches).toEqual([])
    expect(summary.hasAnomaly).toBe(false)
  })
})

describe('resolveVersionProvenance', () => {
  it('优先使用后端显式 source_scope', () => {
    const graph = makeGraph()
    const v = versionNode('v9', 'a1', { source_scope: 'artifact_fallback', source_task_id: 't1' })
    graph.nodes.push(v)
    expect(resolveVersionProvenance(v, graph)).toBe('artifact_fallback')
  })

  it('旧响应：版本自身有 source_task_id 判为 version 级来源', () => {
    const graph = makeGraph()
    const v = versionNode('v1', 'a1', { source_task_id: 't0' })
    expect(resolveVersionProvenance(v, graph)).toBe('version')
  })

  it('旧响应：版本无来源但实体有 source_task_id 判为实体级回退', () => {
    const graph = makeGraph()
    const v = versionNode('v3', 'a1', { source_task_id: null })
    expect(resolveVersionProvenance(v, graph)).toBe('artifact_fallback')
  })

  it('两者都没有时判为来源未知，不按文件名/时间/项目猜测', () => {
    const graph = makeGraph({
      nodes: [
        artifactNode('a1', { latest_version_id: 'v1', source_task_id: null }),
        versionNode('v1', 'a1', { filename: 'same-name-as-other.csv', created_at: '2026-01-01T00:00:00Z' }),
        // 另一个同名产物有来源，不能借用
        artifactNode('a2', { source_task_id: 't9' }),
        versionNode('v2', 'a2', { filename: 'same-name-as-other.csv' })
      ],
      edges: []
    })
    const v1 = graph.nodes[1]!
    expect(resolveVersionProvenance(v1, graph)).toBe('unknown')
  })
})

describe('resolveVersionDownloadState / isVersionExpired', () => {
  const now = Date.parse('2026-06-01T00:00:00Z')

  it('正常可用版本允许下载', () => {
    const node = versionNode('v1', 'a1', { status: 'available' })
    expect(resolveVersionDownloadState(node, now)).toEqual({
      canDownload: true,
      reasonKey: null,
      expired: false
    })
  })

  it('expires_at 已过期时禁用下载并说明原因（旧响应没有 file_status）', () => {
    const node = versionNode('v1', 'a1', { expires_at: '2026-05-01T00:00:00Z' })
    expect(isVersionExpired(node.expires_at, now)).toBe(true)
    expect(resolveVersionDownloadState(node, now)).toEqual({
      canDownload: false,
      reasonKey: 'artifacts.lineage.downloadBlocked.expired',
      expired: true
    })
  })

  it('file_status 非 available 时禁用下载并给出对应原因', () => {
    for (const [status, key] of [
      ['missing', 'artifacts.lineage.downloadBlocked.missing'],
      ['expired', 'artifacts.lineage.downloadBlocked.expired'],
      ['unavailable', 'artifacts.lineage.downloadBlocked.unavailable']
    ] as const) {
      const node = versionNode('v1', 'a1', { file_status: status })
      const state = resolveVersionDownloadState(node, now)
      expect(state.canDownload).toBe(false)
      expect(state.reasonKey).toBe(key)
    }
  })

  it('status 非 available 时视为不可用；缺少 version_id 时禁用', () => {
    expect(
      resolveVersionDownloadState(versionNode('v1', 'a1', { status: 'deleted' }), now).reasonKey
    ).toBe('artifacts.lineage.downloadBlocked.unavailable')
    const noVersion = versionNode('v1', 'a1', { version_id: null })
    expect(resolveVersionDownloadState(noVersion, now).canDownload).toBe(false)
  })
})

describe('resolveLineageSelection', () => {
  const graph = makeGraph()

  it('versionId 精确命中', () => {
    expect(resolveLineageSelection(graph, { versionId: 'v2' })).toEqual({
      versionNodeId: 'version:v2',
      matchedBy: 'versionId'
    })
  })

  it('artifactId 定位到该产物的最新版本（旧响应按 artifact.latest_version_id 判定）', () => {
    expect(resolveLineageSelection(graph, { artifactId: 'a1' })).toEqual({
      versionNodeId: 'version:v2',
      matchedBy: 'artifactId'
    })
  })

  it('taskId 定位到该任务产出的版本（produced_by 边 / 版本级 source_task_id）', () => {
    expect(resolveLineageSelection(graph, { taskId: 't0' })).toEqual({
      versionNodeId: 'version:v1',
      matchedBy: 'taskId'
    })
  })

  it('taskId 没有产出任何版本时退回默认最新，不按文件名/时间猜测', () => {
    const result = resolveLineageSelection(graph, { taskId: 'unknown-task' })
    expect(result.matchedBy).toBe('default')
    expect(result.versionNodeId).toBe('version:v2')
  })

  it('无版本节点时返回 none', () => {
    expect(resolveLineageSelection({ ...graph, nodes: [], edges: [] }, { taskId: 't1' })).toEqual({
      versionNodeId: null,
      matchedBy: 'none'
    })
  })
})

describe('buildLineageTraceView', () => {
  it('只把 derived_from 作为直接上下游，不混入 has_version/produced_by', () => {
    const view = buildLineageTraceView(makeGraph(), 'version:v2')

    expect(view.upstream.map(link => link.nodeId)).toEqual(['version:v1'])
    expect(view.downstream.map(link => link.nodeId)).toEqual(['version:v3'])
    expect(view.derivedFromEdges).toHaveLength(2)
  })

  it('来源任务与工作流归属来自 produced_by / runs_task 边', () => {
    const view = buildLineageTraceView(makeGraph(), 'version:v2')

    expect(view.producedBy).toHaveLength(1)
    expect(view.producedBy[0]?.taskId).toBe('t1')
    expect(view.producedBy[0]?.dangling).toBe(false)
    expect(view.workflowNodes.map(node => node.id)).toEqual(['workflow-node:run-1:node-a'])
  })

  it('来源任务节点缺失时标记悬空，不伪造任务节点', () => {
    const graph = makeGraph()
    graph.nodes = graph.nodes.filter(node => node.id !== 'task:t1')
    const view = buildLineageTraceView(graph, 'version:v2')
    expect(view.producedBy[0]?.dangling).toBe(true)
    expect(view.producedBy[0]?.taskNode).toBeNull()
  })

  it('版本列表按产物顺序、最新优先、版本号降序排列', () => {
    const view = buildLineageTraceView(makeGraph(), 'version:v2')
    expect(view.versions.map(option => option.versionId)).toEqual(['v2', 'v3', 'v1'])
    expect(view.versions.find(option => option.versionId === 'v2')?.isLatest).toBe(true)
  })
})

describe('filterVersionOptions', () => {
  it('按产物名/文件名/版本 id 搜索，不改变来源判定', () => {
    const view = buildLineageTraceView(makeGraph(), 'version:v2')
    const byFilename = filterVersionOptions(view.versions, 'v3.csv')
    expect(byFilename.map(option => option.versionId)).toEqual(['v3'])
    expect(filterVersionOptions(view.versions, 'v2')).toHaveLength(1)
    expect(filterVersionOptions(view.versions, '')).toHaveLength(3)
  })
})
