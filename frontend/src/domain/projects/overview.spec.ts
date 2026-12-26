import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { TypedArtifact } from '@/types/artifacts'
import {
  PROJECT_ARTIFACT_FILTER_PRESETS,
  formatProjectResourceSize,
  formatProjectResourceTime,
  getProjectArtifactTypeLabel,
  getProjectOverviewStatCards,
  getProjectStatusLabelKey,
  getProjectTaskStatusLabelKey,
  getProjectWorkflowStatusLabelKey,
  isProjectEmpty,
  resolveProjectArtifactFilterPreset,
  resolveProjectArtifactsEntry,
  resolveProjectContinueEntry
} from './overview'

function artifact(overrides: Partial<TypedArtifact> = {}): TypedArtifact {
  return {
    id: 'artifact-1',
    project_id: 'project-1',
    artifact_type: 'binding_pocket',
    semantic_type: 'pocket_semantic',
    name: 'Pocket',
    latest_version: {
      id: 'version-1',
      version: 1,
      filename: 'pocket.pdb',
      size_bytes: 2048,
      sha256: 'a'.repeat(64),
      status: 'available',
      created_at: '2026-08-05T00:00:00Z'
    },
    created_at: '2026-08-05T00:00:00Z',
    updated_at: '2026-08-05T00:00:00Z',
    ...overrides
  }
}

test('项目总览统计卡片按固定标签输出', () => {
  assert.deepEqual(
    getProjectOverviewStatCards({
      artifacts: 2,
      tasks: 3,
      workflows: 4,
      targets: 5,
      structures: 6,
      pockets: 7,
      candidates: 8,
      candidate_sets: 9
    }),
    [
      { label: '靶点', value: 5 },
      { label: '结构', value: 6 },
      { label: '口袋', value: 7 },
      { label: '候选物', value: 8 },
      { label: '候选集', value: 9 },
      { label: 'Artifact', value: 2 },
      { label: '任务', value: 3 },
      { label: '工作流', value: 4 }
    ]
  )
  assert.deepEqual(
    getProjectOverviewStatCards(undefined).map(item => item.value),
    [0, 0, 0, 0, 0, 0, 0, 0]
  )
})

test('Artifact 类型标签优先使用标准类型和版本', () => {
  assert.equal(
    getProjectArtifactTypeLabel(
      artifact({ standard_type: 'binding_pocket', standard_version: 2 })
    ),
    'binding_pocket@2'
  )
  assert.equal(
    getProjectArtifactTypeLabel(artifact({ standard_type: 'binding_pocket', standard_version: null })),
    'binding_pocket@1'
  )
  assert.equal(
    getProjectArtifactTypeLabel(artifact({ standard_type: null, semantic_type: 'semantic-pocket' })),
    'semantic-pocket'
  )
})

test('项目资源大小和时间格式保持 Overview 页面约定', () => {
  assert.equal(formatProjectResourceSize(1), '1 B')
  assert.equal(formatProjectResourceSize(2048), '2 KB')
  assert.equal(formatProjectResourceSize(1024 * 1024), '1 MB')
  assert.equal(formatProjectResourceTime('2026-07-31T08:00:00Z'), '2026-07-31 08:00')
})

test('项目 Artifact 常用筛选预设映射到后端检索参数', () => {
  assert.deepEqual(
    PROJECT_ARTIFACT_FILTER_PRESETS.map(item => [item.key, item.label, item.params]),
    [
      ['recent', '最近', undefined],
      ['protein_structure', '蛋白结构', { standard_type: 'protein_structure' }],
      ['molecule_table', '分子表格', { standard_type: 'molecule_table' }],
      ['molp_pc', 'MolP-PC', { metadata_model_name: 'MolP-PC' }]
    ]
  )
})

test('项目 Artifact 筛选预设可从 URL key 恢复', () => {
  assert.equal(resolveProjectArtifactFilterPreset('molp_pc').params?.metadata_model_name, 'MolP-PC')
  assert.equal(resolveProjectArtifactFilterPreset('missing').key, 'recent')
})

test('standards#4 任务八态复用任务域既有 i18n 键，工作流状态单独映射', () => {
  const taskKeys = {
    pending: 'tasks.statusPending',
    rejected: 'tasks.statusRejected',
    queued: 'tasks.statusQueued',
    running: 'tasks.statusRunning',
    success: 'tasks.statusSuccess',
    failure: 'tasks.statusFailure',
    timeout: 'tasks.statusTimeout',
    canceled: 'tasks.statusCanceled'
  } as const
  for (const [status, key] of Object.entries(taskKeys)) {
    assert.equal(getProjectTaskStatusLabelKey(status), key)
    assert.equal(getProjectTaskStatusLabelKey(status.toUpperCase()), key)
  }
  assert.equal(getProjectTaskStatusLabelKey('rejected'), 'tasks.statusRejected')
  assert.equal(getProjectWorkflowStatusLabelKey('ACTIVE'), 'projectWorkspace.status.active')
  assert.equal(getProjectWorkflowStatusLabelKey(' Running '), 'projectWorkspace.status.running')
  assert.equal(getProjectWorkflowStatusLabelKey('weird'), 'projectWorkspace.status.unknown')
  assert.equal(getProjectWorkflowStatusLabelKey(null), 'projectWorkspace.status.unknown')
  // 兼容旧导出：默认按工作流/项目条目状态映射。
  assert.equal(getProjectStatusLabelKey('active'), 'projectWorkspace.status.active')
})

test('U09 空项目判定与继续入口优先级', () => {
  const baseCounts = {
    artifacts: 0,
    tasks: 0,
    workflows: 0,
    targets: 0,
    structures: 0,
    pockets: 0,
    candidates: 0,
    candidate_sets: 0
  }
  const project = {
    id: 'project-1',
    organization_id: 'organization-1',
    created_by: 'user-1',
    name: 'Empty',
    status: 'active' as const,
    model_policy: {},
    data_policy: {},
    role: 'owner' as const,
    membership: { id: 'm-1', role: 'owner' as const },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }

  const emptyOverview = {
    project,
    counts: baseCounts,
    artifacts: [],
    tasks: [],
    workflows: []
  }
  assert.equal(isProjectEmpty(emptyOverview), true)
  assert.equal(resolveProjectContinueEntry(emptyOverview), null)

  const withTask = {
    ...emptyOverview,
    counts: { ...baseCounts, tasks: 1 },
    tasks: [
      {
        id: 'task-1',
        name: '口袋识别',
        status: 'running' as const,
        progress: 10,
        tool_id: 'tool-1',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z'
      }
    ]
  }
  assert.equal(isProjectEmpty(withTask), false)
  const taskEntry = resolveProjectContinueEntry(withTask)
  assert.equal(taskEntry?.kind, 'task')
  assert.equal(taskEntry?.to, '/projects/project-1/tasks/task-1')
  assert.equal(taskEntry?.params?.name, '口袋识别')

  const withArtifacts = {
    ...emptyOverview,
    counts: { ...baseCounts, artifacts: 2 },
    artifacts: [artifact(), artifact({ id: 'artifact-2' })]
  }
  const artifactEntry = resolveProjectContinueEntry(withArtifacts)
  assert.equal(artifactEntry?.kind, 'artifacts')
  assert.equal(
    artifactEntry?.to,
    '/projects/project-1?artifact_filter=recent#project-artifacts'
  )
  assert.equal(artifactEntry?.params?.count, 2)
  // 有最近任务时也保留独立产出物入口，且入口回到总览实际产出物清单。
  const taskAndArtifacts = {
    ...withTask,
    counts: { ...withTask.counts, artifacts: 2 },
    artifacts: [artifact(), artifact({ id: 'artifact-2' })]
  }
  assert.equal(resolveProjectArtifactsEntry(taskAndArtifacts)?.to, artifactEntry?.to)
  assert.equal(resolveProjectArtifactsEntry(emptyOverview), null)

  const withWorkflow = {
    ...emptyOverview,
    counts: { ...baseCounts, workflows: 1 },
    workflows: [
      {
        id: 'wf-1',
        name: '流程',
        status: 'draft',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z'
      }
    ]
  }
  assert.equal(resolveProjectContinueEntry(withWorkflow)?.kind, 'workflow')

  const withTargets = { ...emptyOverview, counts: { ...baseCounts, targets: 1 } }
  assert.equal(resolveProjectContinueEntry(withTargets)?.kind, 'targets')
})
