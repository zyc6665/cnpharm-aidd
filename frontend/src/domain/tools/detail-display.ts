import type { TypedArtifact } from '@/types/artifacts'
import { parseServerDate } from '@/utils/datetime'

export function formatToolDate(dateStr: string): string {
  return parseServerDate(dateStr)?.toLocaleDateString() ?? '-'
}

export function getToolStatusColor(status: string): string {
  const colors: Record<string, string> = {
    draft: 'default',
    published: 'success',
    disabled: 'warning',
    deprecated: 'error',
  }
  return colors[status] || 'default'
}

export function formatStandardArtifactLabel(artifact: TypedArtifact): string {
  const filename = artifact.latest_version.filename || artifact.name
  return `${artifact.name || filename} · v${artifact.latest_version.version}`
}

export interface ProjectArtifactDisplayLabels {
  receptorPdbqt?: string
  preparedPdb?: string
  uploaded?: string
  taskPrefix?: (shortId: string) => string
}

export interface ProjectArtifactDisplay {
  primary: string
  meta: string
  searchLabel: string
}

const GENERIC_ARTIFACT_NAMES = new Set([
  'ligands',
  'molecules',
  'pocket',
  'report',
  'properties',
  'affinity',
  'docked_poses',
  'docking_results',
  'predicted_structure',
  'prepared structure',
  'trajectory',
  'rdkit molecular properties',
  'rdkit properties report',
])

export function formatProjectArtifactDisplay(
  artifact: TypedArtifact,
  options: {
    taskNameById?: Readonly<Record<string, string | undefined>>
    labels?: ProjectArtifactDisplayLabels
  } = {},
): ProjectArtifactDisplay {
  const version = artifact.latest_version
  const filename = version.filename || artifact.name
  const rawName = (artifact.name || filename || '').trim()
  const taskId = version.source_task_id ?? undefined
  const taskName = taskId ? options.taskNameById?.[taskId]?.trim() : undefined

  const isGenericName = GENERIC_ARTIFACT_NAMES.has(rawName.toLowerCase())
  const primary = taskName
    ? isGenericName
      ? `${taskName} · ${rawName}`
      : `${rawName}（${taskName}）`
    : rawName || filename

  const metaParts: string[] = []
  if (filename && filename !== rawName) {
    metaParts.push(filename)
  }
  metaParts.push(`v${version.version}`)

  const roles = new Set((version.files ?? []).map(file => file.role).filter(Boolean))
  if (roles.has('receptor_pdbqt')) {
    metaParts.push(options.labels?.receptorPdbqt ?? 'receptor_pdbqt')
  } else if (roles.has('prepared_pdb')) {
    metaParts.push(options.labels?.preparedPdb ?? 'prepared_pdb')
  } else if (!taskId) {
    metaParts.push(options.labels?.uploaded ?? 'uploaded')
  }

  if (taskId && !taskName) {
    const shortId = taskId.slice(0, 8)
    metaParts.push(options.labels?.taskPrefix ? options.labels.taskPrefix(shortId) : `#${shortId}`)
  }

  const dateStr = (artifact.updated_at || version.created_at || '').slice(0, 10)
  if (dateStr) {
    metaParts.push(dateStr)
  }

  const meta = metaParts.join(' · ')
  return {
    primary,
    meta,
    searchLabel: `${primary} · ${meta}`,
  }
}
