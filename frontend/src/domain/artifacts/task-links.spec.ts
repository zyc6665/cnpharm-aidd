import { describe, expect, it } from 'vitest'
import {
  buildCurrentTaskListFromPath,
  buildTaskArtifactOutputs,
  buildTaskLineageLink,
  buildTaskListReturnPath,
  buildTaskResultDetailLink,
  isGlobalTaskListPath,
  isSafeTaskListPath,
  pickTaskListFilterQuery,
  summarizeTaskArtifactOutputs
} from './task-links'
import type { ResultOutputArtifact } from '@/types/compounds'

const outputs: ResultOutputArtifact[] = [
  {
    id: 'artifact-1',
    artifact_type: 'molecule_table',
    semantic_type: 'molecule_table',
    standard_type: 'molecule_table',
    standard_version: '1',
    name: '对接结果',
    version_id: 'version-1',
    version: 2,
    filename: 'docking.csv',
    size_bytes: 2048,
    sha256: 'abc'
  },
  {
    id: 'artifact-2',
    artifact_type: 'binding_pocket',
    semantic_type: 'binding_pocket',
    standard_type: 'binding_pocket',
    standard_version: '1',
    name: 'pocket.pdb',
    version_id: 'version-9',
    version: 1,
    filename: 'pocket.pdb',
    size_bytes: 1024,
    sha256: 'def'
  }
]

describe('task links', () => {
  it('构造谱系追溯深链接（含 taskId/artifactId/versionId）', () => {
    expect(
      buildTaskLineageLink({
        projectId: 'project-1',
        taskId: 'task-1',
        artifactId: 'artifact-1',
        versionId: 'version-1'
      })
    ).toBe('/projects/project-1/lineage?taskId=task-1&artifactId=artifact-1&versionId=version-1')
  })

  it('缺少 projectId 时不构造谱系链接', () => {
    expect(
      buildTaskLineageLink({ projectId: '', taskId: 'task-1', artifactId: 'artifact-1', versionId: 'version-1' })
    ).toBeNull()
  })

  it('构造结果详情深链接（带项目与版本参数）', () => {
    expect(
      buildTaskResultDetailLink({
        projectId: 'project-1',
        taskId: 'task-1',
        artifactId: 'artifact-1',
        versionId: 'version-1'
      })
    ).toBe('/projects/project-1/results/task-1?project_id=project-1&artifactId=artifact-1&versionId=version-1')
  })
})

describe('task list return path', () => {
  it('优先使用合法的 from 路径（保留原筛选）', () => {
    const path = buildTaskListReturnPath({
      query: { from: '/projects/p1/tasks?view=history&type=design&q=abc' },
      fallbackPath: '/projects/p1/tasks'
    })
    expect(path).toBe('/projects/p1/tasks?view=history&type=design&q=abc')
  })

  it('拒绝外链或非任务列表的 from，防开放重定向', () => {
    expect(isSafeTaskListPath('https://evil.example/tasks')).toBe(false)
    expect(isSafeTaskListPath('//evil.example/tasks')).toBe(false)
    expect(isSafeTaskListPath('/projects/p1/lineage')).toBe(false)
    const path = buildTaskListReturnPath({
      query: { from: 'https://evil.example/x', view: 'running', type: 'design' },
      fallbackPath: '/projects/p1/tasks'
    })
    expect(path).toBe('/projects/p1/tasks?view=running&type=design')
  })

  it('无 from 时把当前路由上的筛选参数带回任务列表，不回退为无筛选全量列表', () => {
    const path = buildTaskListReturnPath({
      query: {
        view: 'needs_attention',
        type: 'design',
        workflow_run_id: 'run-1',
        page: '2',
        unrelated: 'drop-me'
      },
      fallbackPath: '/projects/p1/tasks'
    })
    expect(path).toBe('/projects/p1/tasks?view=needs_attention&type=design&page=2&workflow_run_id=run-1')
    expect(path).not.toContain('unrelated')
  })

  it('from 为纯 query 时拼到 fallback 后', () => {
    expect(
      buildTaskListReturnPath({ query: { from: '?view=history' }, fallbackPath: '/projects/p1/tasks' })
    ).toBe('/projects/p1/tasks?view=history')
  })

  it('无 from 且无筛选时使用合法的 historyBack 任务列表路径（列表页直接跳转兜底）', () => {
    expect(
      buildTaskListReturnPath({
        query: {},
        fallbackPath: '/projects/p1/tasks',
        historyBack: '/projects/p1/tasks?view=history&q=abc'
      })
    ).toBe('/projects/p1/tasks?view=history&q=abc')
    // 非任务列表路径或外链一律忽略
    expect(
      buildTaskListReturnPath({
        query: { view: 'running' },
        fallbackPath: '/projects/p1/tasks',
        historyBack: '/projects/p1/lineage'
      })
    ).toBe('/projects/p1/tasks?view=running')
    expect(
      buildTaskListReturnPath({
        query: {},
        fallbackPath: '/tasks',
        historyBack: 'https://evil.example/tasks'
      })
    ).toBe('/tasks')
  })

  it('pickTaskListFilterQuery 只保留列表筛选与合法 from', () => {
    expect(
      pickTaskListFilterQuery({ view: 'history', q: 'abc', foo: 'bar', from: '/tasks?view=history' })
    ).toEqual({ view: 'history', q: 'abc', from: '/tasks?view=history' })
  })

  it('isGlobalTaskListPath 区分全局任务中心与项目内任务列表', () => {
    expect(isGlobalTaskListPath('/tasks')).toBe(true)
    expect(isGlobalTaskListPath('/tasks?view=running&q=vina')).toBe(true)
    expect(isGlobalTaskListPath('/projects/p1/tasks')).toBe(false)
    expect(isGlobalTaskListPath('/projects/p1/tasks?view=running')).toBe(false)
    expect(isGlobalTaskListPath('https://evil.example/tasks')).toBe(false)
  })

  it('buildCurrentTaskListFromPath 仅保留合法列表路径与筛选参数，不嵌套 from', () => {
    expect(
      buildCurrentTaskListFromPath({
        path: '/tasks',
        query: { view: 'running', q: 'vina', from: '/tasks?old=1', extra: 'drop' },
        fallbackPath: '/tasks'
      })
    ).toBe('/tasks?view=running&q=vina')
    expect(
      buildCurrentTaskListFromPath({
        path: '/projects/p1/tasks',
        query: {},
        fallbackPath: '/tasks'
      })
    ).toBe('/projects/p1/tasks')
  })
})

describe('buildTaskArtifactOutputs', () => {
  it('多输出/多版本：逐项生成下载、谱系追溯、结果详情链接', () => {
    const items = buildTaskArtifactOutputs(outputs, { projectId: 'project-1', taskId: 'task-1' })
    expect(items).toHaveLength(2)
    expect(summarizeTaskArtifactOutputs(items)).toEqual({
      total: 2,
      artifactCount: 2,
      versionCount: 2
    })

    const first = items[0]!
    expect(first.downloadUrl).toBe('/api/v1/artifacts/artifact-1/versions/version-1/download')
    expect(first.lineageLink).toBe(
      '/projects/project-1/lineage?taskId=task-1&artifactId=artifact-1&versionId=version-1'
    )
    expect(first.resultDetailLink).toBe(
      '/projects/project-1/results/task-1?project_id=project-1&artifactId=artifact-1&versionId=version-1'
    )
  })

  it('缺少 version_id 时保留展示但禁用下载', () => {
    const items = buildTaskArtifactOutputs(
      [{ ...outputs[0]!, version_id: null }],
      { projectId: 'project-1', taskId: 'task-1' }
    )
    expect(items[0]?.downloadable).toBe(false)
    expect(items[0]?.downloadUrl).toBeNull()
    expect(items[0]?.lineageLink).toContain('taskId=task-1')
  })

  it('空输出返回空数组', () => {
    expect(buildTaskArtifactOutputs(null, { projectId: 'p', taskId: 't' })).toEqual([])
    expect(buildTaskArtifactOutputs([], { projectId: 'p', taskId: 't' })).toEqual([])
  })
})
