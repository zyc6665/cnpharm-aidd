import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import ArtifactLineageGraph from './ArtifactLineageGraph.vue'
import i18n from '@/locales'
import type {
  ArtifactLineageGraph as ArtifactLineageGraphData,
  ArtifactLineageGraphEdge,
  ArtifactLineageGraphNode
} from '@/types/artifacts'
import { triggerProtectedFileDownload } from '@/utils/protected-file-access'

vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: vi.fn()
}))

function artifactNode(
  id: string,
  overrides: Partial<ArtifactLineageGraphNode> = {}
): ArtifactLineageGraphNode {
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
    label: `Task ${id}`,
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

const legacyGraph: ArtifactLineageGraphData = {
  project_id: 'project-1',
  summary: {
    artifacts: 1,
    versions: 1,
    tasks: 1,
    workflow_nodes: 1,
    lineage_edges: 0
  },
  nodes: [
    {
      id: 'artifact:artifact-1',
      kind: 'artifact',
      label: 'binding pocket',
      artifact_id: 'artifact-1',
      artifact_type: 'binding_pocket',
      standard_type: 'binding_pocket',
      standard_version: 1
    },
    {
      id: 'version:version-1',
      kind: 'version',
      label: 'pocket.pdb',
      artifact_id: 'artifact-1',
      version_id: 'version-1',
      version: 1,
      filename: 'pocket.pdb',
      status: 'available'
    },
    {
      id: 'task:task-1234567890',
      kind: 'task',
      label: 'LVpocket',
      task_id: 'task-1234567890',
      tool_slug: 'lvpocket',
      status: 'SUCCESS'
    },
    {
      id: 'workflow-node:run-1:pocket_prediction',
      kind: 'workflow_node',
      label: 'pocket_prediction',
      workflow_run_id: 'run-1',
      workflow_node_id: 'pocket_prediction',
      task_id: 'task-1234567890'
    }
  ],
  edges: [
    {
      id: 'edge-1',
      kind: 'produced_by',
      source: 'task:task-1234567890',
      target: 'version:version-1'
    }
  ]
}

function makeTraceGraph(): ArtifactLineageGraphData {
  const nodes: ArtifactLineageGraphNode[] = [
    artifactNode('a1', { label: '对接结果', latest_version_id: 'v2', source_task_id: 't2' }),
    versionNode('v1', 'a1', { version: 1, filename: 'v1.csv', source_task_id: 't0' }),
    versionNode('v2', 'a1', { version: 2, filename: 'v2.csv', source_task_id: 't1' }),
    versionNode('v3', 'a1', { version: 3, filename: 'v3.csv', source_task_id: null }),
    taskNode('t0', { label: 'Task zero' }),
    taskNode('t1', { label: 'Task one', tool_slug: 'docking' }),
    taskNode('t2', { label: 'Task two' }),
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
    summary: {
      artifacts: 1,
      versions: 3,
      tasks: 1,
      workflow_nodes: 1,
      lineage_edges: 2
    },
    nodes,
    edges
  }
}

const stubs = {
  AEmpty: true,
  ATag: { template: '<span><slot /></span>' },
  RouterLink: {
    props: ['to'],
    template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
  }
}

function mountGraph(
  graph: ArtifactLineageGraphData,
  focus?: { taskId?: string; artifactId?: string; versionId?: string }
) {
  return mount(ArtifactLineageGraph, {
    props: { graph, focus },
    global: { plugins: [i18n], stubs }
  })
}

describe('ArtifactLineageGraph（U20 首屏追溯）', () => {
  it('旧响应兼容：提供版本下载、来源任务和 workflow run 追溯入口', async () => {
    const wrapper = mountGraph(legacyGraph)

    expect(wrapper.get('[data-testid="artifact-version-download"]').attributes('href')).toBe(
      '/api/v1/artifacts/artifact-1/versions/version-1/download'
    )
    expect(wrapper.get('[data-testid="lineage-task-link"]').attributes('href')).toBe(
      '/tasks/task-1234567890'
    )
    expect(wrapper.get('[data-testid="lineage-workflow-run-link"]').attributes('href')).toBe(
      '/workflow/runs/run-1'
    )
    // 旧响应没有 source_scope/source_task_id：来源未知，绝不猜测
    expect(wrapper.find('[data-testid="lineage-provenance-unknown"]').exists()).toBe(true)

    await wrapper.get('[data-testid="artifact-version-download"]').trigger('click')

    expect(triggerProtectedFileDownload).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/artifact-1/versions/version-1/download',
      filename: 'pocket.pdb'
    })
  })

  it('摘要严格拆分直接派生关系与全部关系边，来源任务数按 task 节点集合计算', () => {
    const wrapper = mountGraph(makeTraceGraph())

    const metric = (name: string) =>
      wrapper.get(`[data-testid="lineage-summary-card"][data-metric="${name}"]`).text()

    expect(metric('artifacts')).toContain('1')
    expect(metric('versions')).toContain('3')
    // 旧 summary.tasks=1，但实际 task 节点有 t0/t1/t2 三个
    expect(metric('sourceTasks')).toContain('3')
    expect(metric('derivedFromEdges')).toContain('2')
    expect(metric('totalEdges')).toContain('9')
    // 2 derived_from 与 9 全部关系边（含 has_version/produced_by/runs_task）分开统计
    expect(metric('derivedFromEdges')).not.toContain('9')
    expect(wrapper.find('[data-testid="lineage-anomaly-badge"]').exists()).toBe(false)
  })

  it('存在悬空边或 summary.lineage_edges 不一致时显示异常徽标', () => {
    const graph = makeTraceGraph()
    graph.summary.lineage_edges = 5
    graph.edges.push(edge('derived_from', 'version:ghost', 'version:v2'))

    const wrapper = mountGraph(graph)

    const badge = wrapper.find('[data-testid="lineage-anomaly-badge"]')
    expect(badge.exists()).toBe(true)
    expect(wrapper.get('[data-testid="lineage-dangling-count"]').text()).toContain('1')
    expect(wrapper.get('[data-testid="lineage-mismatch-count"]').text()).toContain('1')
  })

  it('首屏直接展示选中版本、直接上游与直接下游，且只使用 derived_from', () => {
    const wrapper = mountGraph(makeTraceGraph(), { versionId: 'v2' })

    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v2')
    const upstream = wrapper.findAll('[data-testid="lineage-upstream-item"]')
    const downstream = wrapper.findAll('[data-testid="lineage-downstream-item"]')
    expect(upstream).toHaveLength(1)
    expect(upstream[0]?.attributes('data-node-id')).toBe('version:v1')
    expect(downstream).toHaveLength(1)
    expect(downstream[0]?.attributes('data-node-id')).toBe('version:v3')
    // has_version / produced_by 不得混入上下游
    expect(wrapper.get('[data-testid="lineage-upstream"]').text()).not.toContain('artifact:a1')
    expect(wrapper.find('[data-testid="lineage-input-note"]').exists()).toBe(true)
  })

  it('按 taskId 深链接自动定位该任务产出的版本', () => {
    const wrapper = mountGraph(makeTraceGraph(), { taskId: 't0' })

    const selected = wrapper.get('[data-testid="lineage-selected-version"]')
    expect(selected.text()).toContain('file-v1')
  })

  it('按 artifactId 深链接自动定位该产物最新版本（旧响应按 latest_version_id 判定）', () => {
    const wrapper = mountGraph(makeTraceGraph(), { artifactId: 'a1' })

    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v2')
  })

  it('版本切换时清空旧分支展开态，不残留', async () => {
    const graph = makeTraceGraph()
    // 给 v2 增加 7 条上游派生边，触发「展开全部」
    for (let i = 0; i < 7; i += 1) {
      const id = `up-${i}`
      graph.nodes.push(versionNode(id, 'a1', { version: 10 + i, filename: `${id}.csv` }))
      graph.edges.push(edge('derived_from', `version:${id}`, 'version:v2'))
    }

    const wrapper = mountGraph(graph, { versionId: 'v2' })
    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(5)

    await wrapper.get('[data-testid="lineage-expand-upstream"]').trigger('click')
    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(8)

    // 切换到 v1：上游为空，展开态不残留（按钮消失/列表不处于展开态）
    await wrapper
      .findAll('[data-testid="lineage-version-option"]')
      .find(option => option.attributes('data-version-id') === 'v1')!
      .trigger('click')

    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v1')
    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(0)

    // 再切回 v2：回到折叠态（5 条）
    await wrapper
      .findAll('[data-testid="lineage-version-option"]')
      .find(option => option.attributes('data-version-id') === 'v2')!
      .trigger('click')
    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(5)
  })

  it('版本搜索过滤列表，选中项保持', async () => {
    const wrapper = mountGraph(makeTraceGraph())
    const search = wrapper.get('[data-testid="lineage-version-search"]')

    await search.setValue('v3.csv')
    expect(wrapper.findAll('[data-testid="lineage-version-option"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="lineage-version-option"]').attributes('data-version-id')).toBe('v3')
  })

  it('实体级来源回退 / 来源未知有明确标注，不伪装为版本级来源', () => {
    const fallbackWrapper = mountGraph(makeTraceGraph(), { versionId: 'v3' })
    expect(fallbackWrapper.find('[data-testid="lineage-provenance-fallback"]').exists()).toBe(true)
    expect(fallbackWrapper.find('[data-testid="lineage-provenance-version"]').exists()).toBe(false)

    const unknownWrapper = mountGraph(legacyGraph)
    expect(unknownWrapper.find('[data-testid="lineage-provenance-unknown"]').exists()).toBe(true)
  })

  it('已过期或文件不可读时禁用下载并说明原因', () => {
    const graph = makeTraceGraph()
    const v2 = graph.nodes.find(node => node.id === 'version:v2')!
    v2.expires_at = '2020-01-01T00:00:00Z'
    v2.file_status = 'expired'

    const wrapper = mountGraph(graph, { versionId: 'v2' })

    expect(wrapper.find('[data-testid="artifact-version-download"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="artifact-version-download-disabled"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="lineage-download-blocked"]').text()).toBe('版本已过期，无法下载')
  })

  it('完整原始图与全部关系边默认折叠，可展开查看', async () => {
    const wrapper = mountGraph(makeTraceGraph())
    expect(wrapper.find('[data-testid="lineage-full-graph"]').exists()).toBe(false)

    await wrapper.get('[data-testid="lineage-toggle-full"]').trigger('click')

    const full = wrapper.find('[data-testid="lineage-full-graph"]')
    expect(full.exists()).toBe(true)
    const rows = wrapper.findAll('[data-testid="lineage-edge-row"]')
    expect(rows).toHaveLength(9)
    const kinds = rows.map(row => row.attributes('data-edge-kind'))
    expect(kinds).toContain('produced_by')
    expect(kinds).toContain('has_version')
    expect(kinds).toContain('runs_task')
    expect(kinds).toContain('derived_from')
  })

  it('无派生边时不按文件名/项目/时间猜测上游', () => {
    const graph: ArtifactLineageGraphData = {
      project_id: 'project-1',
      summary: { artifacts: 1, versions: 2, tasks: 0, workflow_nodes: 0, lineage_edges: 0 },
      nodes: [
        artifactNode('a1', { label: 'same.csv' }),
        versionNode('v1', 'a1', { filename: 'same.csv', created_at: '2026-01-01T00:00:00Z' }),
        versionNode('v2', 'a1', { filename: 'same.csv', created_at: '2026-01-02T00:00:00Z' })
      ],
      edges: []
    }

    const wrapper = mountGraph(graph, { versionId: 'v2' })

    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="lineage-upstream-empty"]').exists()).toBe(true)
  })
})
