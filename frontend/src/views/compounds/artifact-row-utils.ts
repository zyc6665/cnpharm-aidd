import type { ArtifactVersion, TypedArtifact } from '@/types/artifacts'

export interface ArtifactDisplayRow {
  rowKey: string
  artifact: TypedArtifact
  version: ArtifactVersion
  name: string
  artifact_type: string
  created_at: string
  historyVersions: ArtifactVersion[]
}

const KB = 1024
const MB = KB * 1024
const GB = MB * 1024

export function isEmptyVersion(version?: ArtifactVersion | null): boolean {
  if (version?.summary_json?.empty_file === true) return true
  return typeof version?.size_bytes === 'number' && version.size_bytes === 0
}

export function formatByteSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes === 0) return '0 B'
  if (bytes < KB) return `${bytes} B`
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`
  if (bytes < GB) return `${(bytes / MB).toFixed(2)} MB`
  return `${(bytes / GB).toFixed(2)} GB`
}
