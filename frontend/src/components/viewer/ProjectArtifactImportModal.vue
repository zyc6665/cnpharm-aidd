<template>
  <a-modal
    :open="open"
    :title="t('viewer.importModal.title')"
    :width="720"
    :ok-text="t('viewer.importModal.confirm', { count: selectedIds.length })"
    :ok-button-props="{ disabled: selectedIds.length === 0, loading: importing }"
    :cancel-text="t('common.cancel')"
    destroy-on-close
    @cancel="emit('update:open', false)"
    @ok="handleConfirm"
  >
    <div class="import-toolbar">
      <a-select
        v-model:value="selectedProjectId"
        class="import-project-select"
        :options="projectOptions"
        :loading="loadingProjects"
        :placeholder="t('viewer.importModal.selectProject')"
        show-search
        option-filter-prop="label"
      />
      <a-input-search
        v-model:value="keyword"
        class="import-search"
        :placeholder="t('viewer.importModal.searchPlaceholder')"
        allow-clear
      />
    </div>

    <a-spin :spinning="loadingArtifacts">
      <a-empty
        v-if="!loadingArtifacts && filteredRows.length === 0"
        :description="t('viewer.importModal.empty')"
      />
      <div v-else class="import-list">
        <label
          v-for="row in filteredRows"
          :key="row.versionId"
          class="import-item"
          :class="{ 'is-selected': selectedIds.includes(row.versionId) }"
        >
          <a-checkbox
            :checked="selectedIds.includes(row.versionId)"
            @change="toggleRow(row.versionId)"
          />
          <div class="import-item__body">
            <div class="import-item__title">
              <strong>{{ row.name }}</strong>
              <a-tag color="blue">{{ row.artifactTypeLabel }}</a-tag>
              <a-tag>{{ row.format.toUpperCase() }}</a-tag>
              <span class="import-item__version">v{{ row.versionNumber }}</span>
            </div>
            <div class="import-item__meta mono">{{ row.filename }}</div>
          </div>
        </label>
      </div>
    </a-spin>
  </a-modal>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import { buildArtifactVersionDownloadUrl, getAllProjectArtifacts } from '@/api/artifacts'
  import { listProjects } from '@/api/projects'
  import type { TypedArtifact } from '@/types/artifacts'
  import { fetchProtectedFileText } from '@/utils/protected-file-access'
  import {
    detectStructureFormat,
    isComparisonArtifactType,
    isSupportedComparisonFile,
    type ComparisonStructureFormat,
  } from '@/domain/viewer/structure-export'

  export interface ImportedProjectStructure {
    name: string
    filename: string
    rawText: string
    format: ComparisonStructureFormat
    sourceLabel: string
    artifactId: string
    versionId: string
    projectId: string
  }

  interface CandidateRow {
    artifactId: string
    versionId: string
    versionNumber: number
    name: string
    filename: string
    artifactTypeLabel: string
    format: ComparisonStructureFormat
    downloadUrl: string
  }

  const props = defineProps<{
    open: boolean
    defaultProjectId?: string
  }>()

  const emit = defineEmits<{
    (event: 'update:open', value: boolean): void
    (event: 'import', items: ImportedProjectStructure[]): void
  }>()

  const { t } = useI18n()
  const loadingProjects = ref(false)
  const loadingArtifacts = ref(false)
  const importing = ref(false)
  const projects = ref<Array<{ id: string; name: string }>>([])
  const selectedProjectId = ref<string | undefined>(props.defaultProjectId)
  const rawArtifacts = ref<TypedArtifact[]>([])
  const keyword = ref('')
  const selectedIds = ref<string[]>([])

  const projectOptions = computed(() =>
    projects.value.map(project => ({ value: project.id, label: project.name }))
  )

  const TYPE_LABELS = computed<Record<string, string>>(() => ({
    protein_structure: t('viewer.types.protein'),
    binding_pocket: t('viewer.types.pocket'),
    ligand_structure: t('viewer.types.ligand'),
    md_trajectory: t('artifacts.type.mdTrajectory'),
  }))

  const candidateRows = computed<CandidateRow[]>(() => {
    const rows: CandidateRow[] = []
    for (const artifact of rawArtifacts.value) {
      const latest = artifact.latest_version
      if (!latest?.id || latest.status !== 'available' || latest.size_bytes === 0) continue
      const filename = latest.filename || artifact.name
      if (!isComparisonArtifactType(artifact.artifact_type) && !isSupportedComparisonFile(filename)) {
        continue
      }
      const format = detectStructureFormat(filename)
      if (format === 'other') continue
      const baseType = String(artifact.artifact_type || '').split('@')[0] ?? ''
      rows.push({
        artifactId: artifact.id,
        versionId: latest.id,
        versionNumber: latest.version ?? 1,
        name: artifact.name || filename,
        filename,
        artifactTypeLabel: TYPE_LABELS.value[baseType] ?? baseType,
        format,
        downloadUrl: buildArtifactVersionDownloadUrl(artifact.id, latest.id),
      })
    }
    return rows
  })

  const filteredRows = computed(() => {
    const q = keyword.value.trim().toLowerCase()
    if (!q) return candidateRows.value
    return candidateRows.value.filter(row =>
      row.name.toLowerCase().includes(q) || row.filename.toLowerCase().includes(q)
    )
  })

  function toggleRow(versionId: string): void {
    if (selectedIds.value.includes(versionId)) {
      selectedIds.value = selectedIds.value.filter(id => id !== versionId)
    } else {
      selectedIds.value = [...selectedIds.value, versionId]
    }
  }

  async function loadProjects(): Promise<void> {
    loadingProjects.value = true
    try {
      const res = await listProjects()
      const items = res.data?.items ?? []
      projects.value = items.map(item => ({ id: item.id, name: item.name }))
      if (!selectedProjectId.value) {
        selectedProjectId.value = props.defaultProjectId || projects.value[0]?.id
      }
    } catch {
      projects.value = []
    } finally {
      loadingProjects.value = false
    }
  }

  async function loadArtifacts(projectId?: string): Promise<void> {
    if (!projectId) {
      rawArtifacts.value = []
      return
    }
    loadingArtifacts.value = true
    selectedIds.value = []
    try {
      const res = await getAllProjectArtifacts(projectId)
      rawArtifacts.value = res.data?.items ?? []
    } catch {
      rawArtifacts.value = []
    } finally {
      loadingArtifacts.value = false
    }
  }

  async function handleConfirm(): Promise<void> {
    if (!selectedProjectId.value || selectedIds.value.length === 0) return
    const projectName = projects.value.find(p => p.id === selectedProjectId.value)?.name ?? ''
    const chosen = candidateRows.value.filter(row => selectedIds.value.includes(row.versionId))
    importing.value = true
    try {
      const results: ImportedProjectStructure[] = []
      for (const row of chosen) {
        const rawText = await fetchProtectedFileText(row.downloadUrl)
        if (!rawText.trim()) {
          message.warning(t('viewer.importModal.emptyFileSkipped', { name: row.filename }))
          continue
        }
        results.push({
          name: row.name,
          filename: row.filename,
          rawText,
          format: row.format,
          sourceLabel: projectName ? `${projectName} · v${row.versionNumber}` : `v${row.versionNumber}`,
          artifactId: row.artifactId,
          versionId: row.versionId,
          projectId: selectedProjectId.value,
        })
      }
      if (results.length > 0) {
        emit('import', results)
        emit('update:open', false)
      }
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      importing.value = false
    }
  }

  watch(
    () => props.open,
    async (isOpen) => {
      if (!isOpen) return
      keyword.value = ''
      selectedIds.value = []
      if (props.defaultProjectId && !selectedProjectId.value) {
        selectedProjectId.value = props.defaultProjectId
      }
      await loadProjects()
      await loadArtifacts(selectedProjectId.value)
    },
  )

  watch(selectedProjectId, (nextProjectId) => {
    if (props.open && nextProjectId) {
      void loadArtifacts(nextProjectId)
    }
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .import-toolbar {
    display: flex;
    gap: @spacing-sm;
    margin-bottom: @spacing-md;
  }

  .import-project-select {
    width: 240px;
    flex-shrink: 0;
  }

  .import-search {
    flex: 1;
  }

  .import-list {
    display: grid;
    gap: @spacing-xs;
    max-height: 400px;
    overflow-y: auto;
  }

  .import-item {
    display: flex;
    align-items: flex-start;
    gap: @spacing-sm;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    cursor: pointer;
    transition: border-color @transition-fast, background @transition-fast;

    &:hover,
    &.is-selected {
      border-color: @primary-color;
      background: @accent-color-light;
    }
  }

  .import-item__body {
    min-width: 0;
    flex: 1;
  }

  .import-item__title {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .import-item__version {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .import-item__meta {
    margin-top: 2px;
    color: @text-secondary;
    font-size: @font-size-xs;
    word-break: break-all;
  }
</style>
