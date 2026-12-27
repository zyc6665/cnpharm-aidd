<template>
  <main class="structure-detail-page" data-testid="structure-detail-page">
    <AppBackLink
      :fallback="backLink"
      :parent-label="t('targets.structure.backToTarget')"
    />
    <ResourceProjectBanner
      :project-id="projectId"
      :mismatch="mismatch"
      :ownership-unknown="ownershipUnknown && !contextError"
      :ownership-unknown-reason="ownershipUnknownReason"
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader :title="t('targets.structure.title')" :subtitle="t('targets.structure.subtitle')">
      <template #actions>
        <a-button
          :loading="loading"
          :disabled="preparationSubmitting"
          data-testid="structure-refresh-button"
          @click="load"
        >
          {{ t('targets.refresh') }}
        </a-button>
        <a-button
          :loading="preparationSubmitting"
          :disabled="!canPrepareFromDetail"
          data-testid="prepare-structure-button"
          @click="handlePrepare"
        >
          {{ prepareButtonText }}
        </a-button>
        <a-button
          type="primary"
          :loading="pocketSubmitting"
          data-testid="predict-pockets-button"
          @click="handlePredictPockets"
        >
          {{ t('targets.structure.predictPockets') }}
        </a-button>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="structure-detail-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="loadErrorDetail || t('targets.loadFailedHint')"
      :action-text="t('targets.structure.backToTarget')"
      :to="backLink"
    />

    <SkeletonDetail v-else-if="loading && !structure" />

    <template v-else-if="structure">
      <a-alert
        v-if="contextError"
        class="context-alert"
        type="warning"
        show-icon
        data-testid="structure-context-error"
        :message="t('targets.project.contextError')"
        :description="contextErrorDescription"
      >
        <template #action>
          <router-link to="/workspace" data-testid="structure-context-verify-link">
            {{ t('targets.project.verify') }}
          </router-link>
        </template>
      </a-alert>
      <div class="structure-layout">
        <StructurePreviewPanel
          ref="previewPanelRef"
          :structure="structure"
          :files="structureFiles"
          :files-error="structureFilesError"
          :files-loading="structureFilesLoading"
          :ready="preparationState?.status === 'ready'"
          @retry-files="handleRetryPreviewFiles"
        />

        <aside class="info-column">
          <a-descriptions
            class="structure-info"
            data-testid="structure-info"
            :title="t('targets.structure.info')"
            :column="1"
            size="small"
            bordered
          >
            <a-descriptions-item :label="t('targets.structure.protein')">
              <router-link
                v-if="backTargetId"
                :to="buildTargetDetailPath(backTargetId, projectId)"
                data-testid="structure-target-link"
                :title="structure.protein_id"
              >
                {{ backProteinName || structure.protein_id }}
              </router-link>
              <span v-else class="mono">{{ structure.protein_id }}</span>
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.sourceType')">
              {{ formatSourceType(structure.source_type, key => t(key)) }}
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.plddt')">
              <span data-testid="structure-plddt">
                {{ formatPlddtMean(structure.plddt_mean) }}
                <span v-if="plddtBand(structure.plddt_mean)" class="plddt-band" data-testid="structure-plddt-band">
                  {{ t(`targets.structure.plddtBand.${plddtBand(structure.plddt_mean)}`) }}
                </span>
              </span>
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.model')">
              {{ formatToolRef(structure.model) }}
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.tool')">
              {{ formatToolRef(structure.tool) }}
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.sha256')">
              <span class="mono sha">{{ formatOptionalText(structure.sha256) }}</span>
            </a-descriptions-item>
            <a-descriptions-item :label="t('targets.structure.taskId')">
              <span class="mono">{{ formatOptionalText(structure.task_id) }}</span>
            </a-descriptions-item>
          </a-descriptions>

          <StructurePreparationPanel
            :state="preparationState"
            :loading="preparationLoading"
            :project-id="projectId"
            :structure-id="structure.id"
            :missing-source-file="missingSourceFile"
            @recheck="handleRecheckPreparation"
            @view-result="viewPreparationResult"
          />

          <StructurePocketsSection
            :structure-id="structure.id"
            :project-id="projectId"
            :pockets-input="structure.pockets ?? []"
          />
        </aside>
      </div>
    </template>
  </main>
  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import StructurePreparationPanel from '@/components/targets/StructurePreparationPanel.vue'
  import StructurePreviewPanel from '@/components/targets/StructurePreviewPanel.vue'
  import StructurePocketsSection from '@/components/targets/StructurePocketsSection.vue'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'
  import { useStructureDetailData } from '@/composables/useStructureDetailData'
  import { buildTargetDetailPath } from '@/domain/targets/project-attribution'
  import {
    formatOptionalText,
    formatPlddtMean,
    formatSourceType,
    formatToolRef,
    plddtBand
  } from '@/domain/targets/display'

  const route = useRoute()
  const { t } = useI18n()
  const structureId = computed(() => String(route.params.structureId || ''))
  const previewPanelRef = ref<InstanceType<typeof StructurePreviewPanel> | null>(null)

  const {
    structure,
    structureFiles,
    structureFilesError,
    structureFilesLoading,
    loading,
    loadError,
    loadErrorDetail,
    contextError,
    contextErrorDescription,
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    preparationState,
    preparationLoading,
    preparationSubmitting,
    missingSourceFile,
    canPrepareFromDetail,
    prepareButtonText,
    pocketSubmitting,
    backTargetId,
    backProteinName,
    backLink,
    load,
    handlePredictPockets,
    handleRecheckPreparation,
    handleRetryPreviewFiles,
    handlePrepare
  } = useStructureDetailData(structureId)

  function viewPreparationResult(): void {
    previewPanelRef.value?.showPreparedResult()
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .structure-detail-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .context-alert {
    margin-bottom: @spacing-md;
  }

  .structure-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr);
    gap: @spacing-lg;

    @media (max-width: @screen-md) {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .mono {
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .sha {
    word-break: break-all;
  }
</style>
