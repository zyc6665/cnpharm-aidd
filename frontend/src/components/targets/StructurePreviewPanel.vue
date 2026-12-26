<template>
  <section class="preview-column" data-testid="structure-preview">
    <div class="preview-head">
      <h2 class="section-title">{{ t('targets.structure.preview') }}</h2>
      <div class="preview-actions">
        <a-button
          size="small"
          :type="mode === 'source' ? 'primary' : 'default'"
          data-testid="structure-view-source-preview"
          @click="showSourcePreview"
        >
          {{ t('targets.structure.viewSourcePreview') }}
        </a-button>
        <a-button
          v-if="ready"
          size="small"
          :type="mode === 'prepared' ? 'primary' : 'default'"
          data-testid="structure-view-prepared-preview"
          @click="showPreparedResult"
        >
          {{ t('targets.structure.viewPreparedPreview') }}
        </a-button>
      </div>
    </div>

    <div
      v-if="mode === 'prepared' && !preparedArtifact"
      class="prepared-result-missing"
      data-testid="structure-prepared-result-missing"
    >
      <p data-testid="structure-prepared-result-missing-reason">{{ missingReasonText }}</p>
      <a-button
        size="small"
        :loading="filesLoading"
        data-testid="structure-prepared-result-retry"
        @click="emit('retry-files')"
      >
        {{ t('common.retry') }}
      </a-button>
    </div>

    <StructureArtifactPreview
      v-else-if="activeArtifact"
      :key="mode"
      :artifact="activeArtifact"
      role="receptor"
      mode="protein"
      :preferred-file-roles="activeRoles"
    />

    <AppEmptyState
      v-else
      :title="t('targets.structure.previewEmpty')"
      description="结构预览读取该结构对应的 PDB 产物；如果刚提交预测，请等任务完成后再回到本页。"
      size="compact"
    />
  </section>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import StructureArtifactPreview from '@/components/artifacts/StructureArtifactPreview.vue'
  import {
    STRUCTURE_PREVIEW_FILE_ROLES,
    buildStructurePreviewArtifact,
    type StructurePreviewBuildOptions
  } from '@/domain/targets/display'
  import type { ProteinStructureDetail, StructureFileLink } from '@/types/targets'

  const props = withDefaults(
    defineProps<{
      structure: ProteinStructureDetail
      files: StructureFileLink[]
      filesError?: string
      filesLoading?: boolean
      ready?: boolean
    }>(),
    { filesError: '', filesLoading: false, ready: false }
  )

  const emit = defineEmits<{ (e: 'retry-files'): void }>()

  const { t } = useI18n()
  const mode = ref<'source' | 'prepared'>('source')

  const sourceOptions: StructurePreviewBuildOptions = {
    roles: STRUCTURE_PREVIEW_FILE_ROLES
  }
  const preparedOptions: StructurePreviewBuildOptions = {
    roles: ['prepared'],
    strict: true
  }

  const sourceArtifact = computed(() =>
    buildStructurePreviewArtifact(props.structure, props.files, sourceOptions)
  )
  const preparedArtifact = computed(() =>
    buildStructurePreviewArtifact(props.structure, props.files, preparedOptions)
  )
  const activeArtifact = computed(() =>
    mode.value === 'prepared' ? preparedArtifact.value : sourceArtifact.value
  )
  const activeRoles = computed(() =>
    mode.value === 'prepared' ? ['prepared'] : [...STRUCTURE_PREVIEW_FILE_ROLES]
  )
  const missingReasonText = computed(() => {
    if (props.filesLoading) {
      return t('targets.structure.preparedResultLoading')
    }
    if (props.filesError) {
      return `${t('targets.structure.preparedResultManifestFailed')} ${props.filesError}`.trim()
    }
    return t('targets.structure.preparedResultMissing')
  })

  watch(
    () => props.structure.id,
    () => {
      mode.value = 'source'
    }
  )

  function showSourcePreview(): void {
    mode.value = 'source'
  }

  function showPreparedResult(): void {
    mode.value = 'prepared'
    const root = document.querySelector('[data-testid="structure-preview"]') as HTMLElement | null
    if (root && typeof root.scrollIntoView === 'function') {
      root.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  defineExpose({ showSourcePreview, showPreparedResult, mode })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .preview-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-sm;
  }

  .section-title {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .preview-actions {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
  }

  .prepared-result-missing {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: @spacing-sm;
    padding: @spacing-md;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
    background: @bg-surface;
    color: @text-secondary;
    font-size: @font-size-sm;

    p {
      margin: 0;
    }
  }
</style>
