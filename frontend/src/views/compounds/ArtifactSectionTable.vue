<template>
  <a-table
    :scroll="{ x: 1020 }"
    :columns="columns"
    :data-source="items"
    :pagination="false"
    :row-class-name="resolveRowClassName"
    row-key="rowKey"
    size="small"
    data-testid="assets-artifact-table"
  >
    <template #bodyCell="{ column, record }">
      <template v-if="column.key === 'artifact_type'">
        <a-tag color="blue">{{ artifactTypeLabel(record.artifact_type) }}</a-tag>
      </template>
      <template v-else-if="column.key === 'filename'">
        <span
          class="mono artifact-filename-cell"
          :title="record.version?.filename || '-'"
        >
          {{ record.version?.filename || '-' }}
        </span>
      </template>
      <template v-else-if="column.key === 'version'">
        <a-space v-if="showHistoryToggle" size="small">
          <span>v{{ record.version?.version ?? 1 }}</span>
          <a-button
            v-if="record.historyVersions.length > 0"
            type="link"
            size="small"
            :data-testid="`assets-history-toggle-${record.artifact.id}`"
            @click="emit('toggle-history', record.artifact.id)"
          >
            {{
              expandedHistoryArtifactIds[record.artifact.id]
                ? t('compounds.dataSpaceHideHistoryVersions')
                : t('compounds.dataSpaceHistoryVersions', { count: record.historyVersions.length })
            }}
          </a-button>
        </a-space>
        <span v-else>v{{ record.version?.version ?? 1 }}</span>
      </template>
      <template v-else-if="column.key === 'molecule_count'">
        <a-tag
          v-if="isEmptyVersion(record.version)"
          color="warning"
          data-testid="assets-empty-file-tag"
        >
          {{ t('compounds.dataSpaceEmptyFile') }}
        </a-tag>
        <a-space v-else size="small" wrap>
          <a-tag v-if="rowMoleculeCount(record)" color="blue">
            {{ t('compounds.dataSpaceMoleculeCount', { count: rowMoleculeCount(record) }) }}
          </a-tag>
          <a-tag v-if="(record.version?.files?.length ?? 0) > 1">
            {{ t('compounds.dataSpaceFileCount', { count: record.version.files.length }) }}
          </a-tag>
          <span
            v-if="!rowMoleculeCount(record) && formatByteSize(record.version?.size_bytes)"
            class="artifact-folder-time"
          >
            {{ formatByteSize(record.version?.size_bytes) }}
          </span>
          <span
            v-else-if="!rowMoleculeCount(record) && (record.version?.files?.length ?? 0) <= 1"
          >
            -
          </span>
        </a-space>
      </template>
      <template v-else-if="column.key === 'created_at'">
        {{ formatDateTimeOrDash(record.created_at) }}
      </template>
      <template v-else-if="column.key === 'actions'">
        <a-space size="small">
          <a-button
            v-if="record.version?.id"
            type="link"
            size="small"
            :disabled="isEmptyVersion(record.version)"
            @click="emit('download-version', record.artifact, record.version)"
          >
            {{ t('common.download') }}
          </a-button>
          <router-link
            v-if="
              projectId &&
              record.version?.id &&
              !isEmptyVersion(record.version) &&
              isStructurePreviewable(record.version?.filename)
            "
            :to="buildViewerLocation(record)"
            class="artifact-viewer-link"
            data-testid="assets-open-viewer-link"
          >
            {{ t('compounds.dataSpaceOpenInViewer') }}
          </router-link>
          <a-button
            v-if="(record.version?.files?.length ?? 0) > 1"
            type="link"
            size="small"
            :aria-expanded="Boolean(expandedFilesRowKeys[record.rowKey])"
            :data-testid="`assets-files-toggle-${record.rowKey}`"
            @click="emit('toggle-files', record.rowKey)"
          >
            {{
              expandedFilesRowKeys[record.rowKey]
                ? t('compounds.dataSpaceHideFiles')
                : t('compounds.dataSpaceAllFiles', { count: record.version.files.length })
            }}
          </a-button>
          <a-button
            v-if="canWrite"
            type="link"
            size="small"
            data-testid="assets-rename-artifact-btn"
            @click="emit('rename-artifact', record.artifact)"
          >
            {{ t('compounds.dataSpaceRename') }}
          </a-button>
        </a-space>
      </template>
    </template>
  </a-table>

  <template v-for="row in items" :key="`files-${row.rowKey}`">
    <div
      v-if="(row.version.files?.length ?? 0) > 1 && expandedFilesRowKeys[row.rowKey]"
      class="artifact-history-list"
      :data-testid="`assets-files-list-${row.rowKey}`"
    >
      <div class="artifact-history-title">
        {{ row.name }} · {{ t('compounds.dataSpaceFileCount', { count: row.version.files?.length ?? 0 }) }}
      </div>
      <div
        v-for="fileItem in row.version.files"
        :key="fileItem.id"
        class="artifact-history-item"
      >
        <a-tag>{{ fileItem.role }}</a-tag>
        <span class="mono">{{ fileItem.filename || fileItem.role }}</span>
        <span v-if="formatByteSize(fileItem.size_bytes)" class="artifact-folder-time">
          {{ formatByteSize(fileItem.size_bytes) }}
        </span>
        <a-button
          type="link"
          size="small"
          :disabled="fileItem.size_bytes === 0"
          :data-testid="`assets-file-download-${row.rowKey}-${fileItem.role}`"
          @click="emit('download-role-file', fileItem)"
        >
          {{ t('common.download') }}
        </a-button>
      </div>
    </div>
  </template>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import type { ArtifactVersion, ArtifactVersionFile, TypedArtifact } from '@/types/artifacts'
  import { formatByteSize, isEmptyVersion, type ArtifactDisplayRow } from './artifact-row-utils'

  const props = withDefaults(
    defineProps<{
      items: ArtifactDisplayRow[]
      columns: Array<Record<string, unknown>>
      canWrite: boolean
      projectId?: string
      showHistoryToggle?: boolean
      highlightedArtifactId?: string
      highlightedVersionId?: string
      expandedFilesRowKeys: Record<string, boolean>
      expandedHistoryArtifactIds?: Record<string, boolean>
      artifactTypeLabel: (type: string) => string
      rowMoleculeCount: (row: ArtifactDisplayRow) => number
    }>(),
    {
      projectId: '',
      showHistoryToggle: false,
      highlightedArtifactId: '',
      highlightedVersionId: '',
      expandedHistoryArtifactIds: () => ({}),
    }
  )

  function resolveRowClassName(record: ArtifactDisplayRow): string {
    if (!props.highlightedArtifactId || record.artifact?.id !== props.highlightedArtifactId) {
      return ''
    }
    if (props.highlightedVersionId && record.version?.id !== props.highlightedVersionId) {
      const hasHistoryMatch = record.historyVersions.some(
        ver => ver.id === props.highlightedVersionId
      )
      if (!hasHistoryMatch) return ''
    }
    return 'artifact-row--highlighted'
  }

  const STRUCTURE_EXT_PATTERN = /\.(?:pdb|ent|cif|mmcif|sdf|sd|mol2)$/i

  function isStructurePreviewable(filename?: string | null): boolean {
    return Boolean(filename && STRUCTURE_EXT_PATTERN.test(filename.trim()))
  }

  function buildViewerLocation(record: ArtifactDisplayRow): string {
    const params = new URLSearchParams()
    if (props.projectId) params.set('project_id', props.projectId)
    if (record.artifact?.id) params.set('artifact_id', record.artifact.id)
    if (record.version?.id) params.set('version_id', record.version.id)
    return `/viewer?${params.toString()}`
  }

  const emit = defineEmits<{
    (e: 'download-version', artifact: TypedArtifact, version: ArtifactVersion): void
    (e: 'download-role-file', fileItem: ArtifactVersionFile): void
    (e: 'toggle-files', rowKey: string): void
    (e: 'toggle-history', artifactId: string): void
    (e: 'rename-artifact', artifact: TypedArtifact): void
  }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .artifact-folder-time {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .artifact-viewer-link {
    display: inline-flex;
    align-items: center;
    padding: 0 4px;
    white-space: nowrap;
  }

  .artifact-filename-cell {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: bottom;
  }

  :deep(.artifact-row--highlighted) > td {
    background: var(--color-primary-bg, rgba(22, 119, 255, 0.08)) !important;
  }

  .artifact-history-list {
    margin-top: @spacing-xs;
    padding: @spacing-sm @spacing-md;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .artifact-history-title {
    margin-bottom: @spacing-xs;
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
    color: @text-secondary;
  }

  .artifact-history-item {
    display: flex;
    align-items: center;
    gap: @spacing-md;
    flex-wrap: wrap;
    font-size: @font-size-xs;
    line-height: 1.8;
  }
</style>
