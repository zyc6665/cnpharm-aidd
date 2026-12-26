import { formatDateTimeMinutes } from '@/utils/datetime'
import type { TypedArtifact } from '@/types/artifacts'
import type { ProjectOverview, ProjectOverviewCounts } from '@/types/projects'
import {
  buildProjectResultsPath,
  buildProjectTargetsPath,
  buildProjectTaskDetailPath,
  buildProjectTaskPath,
  buildProjectWorkflowPath
} from './navigation'

export interface ProjectOverviewStatCard {
  label: string
  value: number
}

export interface ProjectArtifactFilterPreset {
  key: 'recent' | 'protein_structure' | 'molecule_table' | 'molp_pc'
  label: string
  params?: {
    standard_type?: string
    metadata_model_name?: string
  }
}

export const PROJECT_ARTIFACT_FILTER_PRESETS: readonly ProjectArtifactFilterPreset[] = [
  { key: 'recent', label: '最近' },
  { key: 'protein_structure', label: '蛋白结构', params: { standard_type: 'protein_structure' } },
  { key: 'molecule_table', label: '分子表格', params: { standard_type: 'molecule_table' } },
  { key: 'molp_pc', label: 'MolP-PC', params: { metadata_model_name: 'MolP-PC' } }
]

export function resolveProjectArtifactFilterPreset(key: unknown): ProjectArtifactFilterPreset {
  if (typeof key !== 'string') return PROJECT_ARTIFACT_FILTER_PRESETS[0]!
  return PROJECT_ARTIFACT_FILTER_PRESETS.find(preset => preset.key === key)
    ?? PROJECT_ARTIFACT_FILTER_PRESETS[0]!
}

export function getProjectOverviewStatCards(
  counts: ProjectOverviewCounts | undefined
): ProjectOverviewStatCard[] {
  return [
    { label: '靶点', value: counts?.targets ?? 0 },
    { label: '结构', value: counts?.structures ?? 0 },
    { label: '口袋', value: counts?.pockets ?? 0 },
    { label: '候选物', value: counts?.candidates ?? 0 },
    { label: '候选集', value: counts?.candidate_sets ?? 0 },
    { label: 'Artifact', value: counts?.artifacts ?? 0 },
    { label: '任务', value: counts?.tasks ?? 0 },
    { label: '工作流', value: counts?.workflows ?? 0 }
  ]
}

export function getProjectArtifactTypeLabel(
  artifact: Pick<
    TypedArtifact,
    'artifact_type' | 'semantic_type' | 'standard_type' | 'standard_version'
  >
): string {
  return artifact.standard_type
    ? `${artifact.standard_type}@${artifact.standard_version ?? 1}`
    : artifact.semantic_type || artifact.artifact_type
}

export function formatProjectResourceTime(value: string): string {
  return formatDateTimeMinutes(value)
}

export { formatBytes as formatProjectResourceSize } from '@/domain/common/format'

const PROJECT_ACTIVITY_STATUSES = new Set([
  'draft',
  'active',
  'paused',
  'completed',
  'archived',
  'frozen',
  'pending',
  'queued',
  'running',
  'success',
  'failure',
  'failed',
  'canceled',
  'cancelled',
  'timeout'
])

/**
 * 项目 / 任务 / 工作流状态统一走 i18n 键，不再把 `success`、`active` 这类原始值直接展示给用户。
 * 兼容大小写（任务枚举为大写、项目枚举为小写），未知值明确落到「状态未知」。
 */
export function getProjectStatusLabelKey(status: string | null | undefined): string {
  const normalized = (status ?? '').trim().toLowerCase()
  return PROJECT_ACTIVITY_STATUSES.has(normalized)
    ? `projectWorkspace.status.${normalized}`
    : 'projectWorkspace.status.unknown'
}

/** 没有任何靶点、任务、工作流与产出物的项目视为空项目：首屏突出直接选工具与可选靶点录入。 */
export function isProjectEmpty(
  overview: Pick<ProjectOverview, 'counts' | 'tasks' | 'workflows' | 'artifacts'>
): boolean {
  const counts = (overview.counts ?? {}) as Partial<ProjectOverviewCounts>
  const counters = [
    counts.targets,
    counts.structures,
    counts.pockets,
    counts.candidates,
    counts.candidate_sets,
    counts.artifacts,
    counts.tasks,
    counts.workflows
  ]
  return (
    counters.every(value => (value ?? 0) === 0) &&
    (overview.tasks?.length ?? 0) === 0 &&
    (overview.workflows?.length ?? 0) === 0 &&
    (overview.artifacts?.length ?? 0) === 0
  )
}

export type ProjectContinueKind = 'task' | 'artifacts' | 'tasks' | 'workflow' | 'targets'

export interface ProjectContinueEntry {
  kind: ProjectContinueKind
  to: string
  titleKey: string
  hintKey: string
  params?: Record<string, unknown>
}

/**
 * 已有项目优先提供「继续入口」：有最近任务就继续最近任务，其次是历史结果/任务，
 * 再其次是工作流与靶点；真正空项目返回 null。
 */
export function resolveProjectContinueEntry(overview: ProjectOverview): ProjectContinueEntry | null {
  const projectId = overview.project?.id ?? ''
  if (!projectId) return null
  const counts = (overview.counts ?? {}) as Partial<ProjectOverviewCounts>
  const tasks = overview.tasks ?? []
  const workflows = overview.workflows ?? []
  const artifacts = overview.artifacts ?? []

  const latestTask = tasks[0]
  if (latestTask) {
    return {
      kind: 'task',
      to: buildProjectTaskDetailPath(projectId, latestTask.id),
      titleKey: 'projectWorkspace.overview.continueTask',
      hintKey: 'projectWorkspace.overview.continueTaskHint',
      params: { name: latestTask.name || latestTask.tool_name || latestTask.id }
    }
  }

  const artifactCount = Math.max(artifacts.length, counts.artifacts ?? 0)
  if (artifactCount > 0) {
    return {
      kind: 'artifacts',
      to: buildProjectResultsPath(projectId),
      titleKey: 'projectWorkspace.overview.continueArtifacts',
      hintKey: 'projectWorkspace.overview.continueArtifactsHint',
      params: { count: artifactCount }
    }
  }

  if ((counts.tasks ?? 0) > 0) {
    return {
      kind: 'tasks',
      to: buildProjectTaskPath(projectId),
      titleKey: 'projectWorkspace.overview.continueTasks',
      hintKey: 'projectWorkspace.overview.continueTasksHint'
    }
  }

  if (workflows.length > 0 || (counts.workflows ?? 0) > 0) {
    return {
      kind: 'workflow',
      to: buildProjectWorkflowPath(projectId),
      titleKey: 'projectWorkspace.overview.continueWorkflow',
      hintKey: 'projectWorkspace.overview.continueWorkflowHint'
    }
  }

  if ((counts.targets ?? 0) > 0) {
    return {
      kind: 'targets',
      to: buildProjectTargetsPath(projectId),
      titleKey: 'projectWorkspace.overview.continueTargets',
      hintKey: 'projectWorkspace.overview.continueTargetsHint'
    }
  }

  return null
}
