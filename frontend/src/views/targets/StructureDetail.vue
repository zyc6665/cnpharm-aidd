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
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader :title="t('targets.structure.title')" :subtitle="t('targets.structure.subtitle')">
      <template #actions>
        <a-button :loading="loading" data-testid="structure-refresh-button" @click="load">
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
      :description="t('targets.loadFailedHint')"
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
        :description="t('targets.project.contextErrorHint')"
      >
        <template #action>
          <router-link to="/workspace" data-testid="structure-context-verify-link">
            {{ t('targets.project.verify') }}
          </router-link>
        </template>
      </a-alert>
      <div class="structure-layout">
        <section class="preview-column" data-testid="structure-preview">
          <h2 class="section-title">{{ t('targets.structure.preview') }}</h2>
          <StructureArtifactPreview
            v-if="previewArtifact"
            :artifact="previewArtifact"
            role="receptor"
            mode="protein"
            :preferred-file-roles="previewFileRoles"
          />
          <AppEmptyState
            v-else
            :title="t('targets.structure.previewEmpty')"
            description="结构预览读取该结构对应的 PDB 产物；如果刚提交预测，请等任务完成后再回到本页。"
            size="compact"
          />
        </section>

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
              {{ formatSourceType(structure.source_type) }}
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

          <section class="preparation-section" data-testid="structure-preparation-section">
            <h2 class="section-title">{{ t('targets.prepare.statusLabel') }}</h2>
            <p
              v-if="missingSourceFile"
              class="preparation-blocker"
              data-testid="structure-detail-missing-file"
            >
              {{ t('targets.prepare.missingFileHint') }}
            </p>
            <StructurePreparationStatus
              :state="preparationState"
              :loading="preparationLoading"
              :project-id="projectId"
              :structure-id="structure.id"
              :show-result-link="false"
              @recheck="handleRecheckPreparation"
            />
            <a
              v-if="preparationState?.status === 'ready'"
              href="#structure-preview"
              class="preparation-result-link"
              data-testid="structure-ready-view-result"
              @click.prevent="viewPreparationResult"
            >
              {{ t('targets.prepare.viewResult') }}
            </a>
          </section>

          <section class="pocket-section" data-testid="structure-pockets">
            <div class="pocket-head">
              <h2 class="section-title">
                {{ t('targets.structure.pockets', { count: pockets.length }) }}
              </h2>
              <router-link
                v-if="pockets.length > 0"
                :to="buildStructurePocketsPath(structure.id, projectId)"
                data-testid="view-all-pockets"
              >
                {{ t('targets.structure.viewAllPockets') }}
              </router-link>
            </div>

            <AppEmptyState
              v-if="pockets.length === 0"
              :title="t('targets.structure.pocketsEmpty')"
              description="口袋由口袋预测任务产出，按评分降序排列；选定一个口袋后才能发起分子生成或对接。"
              size="compact"
            />
            <ul v-else class="pocket-list">
              <li v-for="pocket in pockets" :key="pocket.id" class="pocket-item">
                <router-link
                  :to="buildPocketResiduesPath(pocket.id, projectId)"
                  data-testid="pocket-residues-link"
                >
                  <span class="pocket-rank">#{{ pocket.rank ?? '-' }}</span>
                  <span class="pocket-score" :class="`tone-${pocketScoreTone(pocket.score)}`">
                    {{ formatPocketScore(pocket.score) }}
                  </span>
                  <span class="pocket-meta">
                    {{ pocket.residue_count ?? '-' }} {{ t('targets.pockets.residueCount') }}
                  </span>
                </router-link>
                <a-tag v-if="pocket.selected" color="green" class="pocket-selected">
                  {{ t('targets.pockets.selectedBadge') }}
                </a-tag>
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </template>
  </main>
  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import StructureArtifactPreview from '@/components/artifacts/StructureArtifactPreview.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import StructurePreparationStatus from '@/components/targets/StructurePreparationStatus.vue'
  import {
    getProtein,
    getStructure,
    getStructurePdbManifest,
    getTarget
  } from '@/api/targets'
  import { usePocketPrediction } from '@/composables/usePocketPrediction'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
  import { useStructurePreparation } from '@/composables/useStructurePreparation'
  import {
    buildPocketResiduesPath,
    buildStructurePocketsPath,
    buildTargetDetailPath
  } from '@/domain/targets/project-attribution'
  import {
    canSubmitPreparation,
    getPreparationBlocker,
    type StructurePreparationState
  } from '@/domain/targets/preparation'
  import { formatPocketScore, pocketScoreTone, sortPocketsByScore } from '@/domain/targets'
  import { STRUCTURE_PREVIEW_FILE_ROLES, buildStructurePreviewArtifact, formatOptionalText, formatPlddtMean, formatSourceType, formatToolRef, plddtBand, resolveTargetErrorMessage } from '@/domain/targets/display'
  import type {
    PocketSummary,
    ProteinStructureDetail,
    StructureFileLink
  } from '@/types/targets'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'

  const route = useRoute()
  const { t } = useI18n()

  const structureId = computed(() => String(route.params.structureId || ''))
  const structure = ref<ProteinStructureDetail | null>(null)
  const structureFiles = ref<StructureFileLink[]>([])
  const loading = ref(false)
  const loadError = ref(false)
  const contextError = ref(false)
  const requests = useRequestSequence()
  const {
    projectId,
    mismatch,
    ownershipUnknown,
    applyProject,
    markUnknown,
    reset: resetProject
  } = useResourceProjectSync()
  const {
    states: preparationStates,
    loadingIds: preparationLoadingIds,
    submittingIds: preparationSubmittingIds,
    resolve: resolvePreparation,
    submit: submitPreparation
  } = useStructurePreparation(projectId)

  const preparationState = computed<StructurePreparationState | undefined>(() =>
    structure.value ? preparationStates.value[structure.value.id] : undefined
  )
  const preparationLoading = computed(() =>
    structure.value ? Boolean(preparationLoadingIds.value[structure.value.id]) : false
  )
  const preparationSubmitting = computed(() =>
    structure.value ? Boolean(preparationSubmittingIds.value[structure.value.id]) : false
  )
  const missingSourceFile = computed(
    () => getPreparationBlocker(structure.value) === 'missing_structure_file'
  )
  const canPrepareFromDetail = computed(() =>
    canSubmitPreparation(preparationState.value, structure.value)
  )
  const prepareButtonText = computed(() =>
    preparationState.value?.status === 'failed'
      ? t('targets.prepare.retrySubmit')
      : t('targets.structure.prepare')
  )

  // 与「上游接力条」共用同一套口袋预测提交逻辑。
  const { predicting: pocketSubmitting, predict: predictPocketsTask } = usePocketPrediction()

  const pockets = computed<PocketSummary[]>(() =>
    sortPocketsByScore(structure.value?.pockets ?? [])
  )

  const previewArtifact = computed(() => {
    if (!structure.value) {
      return null
    }
    return buildStructurePreviewArtifact(structure.value, structureFiles.value)
  })

  const backTargetId = ref('')
  // 蛋白名单独留一份：详情里显示 UUID 对使用者没有意义，链接文字用名字、悬停看 id。
  const backProteinName = ref('')

  const previewFileRoles = [...STRUCTURE_PREVIEW_FILE_ROLES]

  async function loadFiles(id: string, requestSeq: number) {
    try {
      const response = await getStructurePdbManifest(id)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structureFiles.value = response.data.files
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structureFiles.value = []
    }
  }

  async function loadTargetContext(proteinId: string, requestSeq: number): Promise<void> {
    try {
      const proteinResponse = await getProtein(proteinId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const protein = proteinResponse.data
      if (!protein.target_id) {
        throw new Error('protein target missing')
      }
      const targetResponse = await getTarget(protein.target_id)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      backTargetId.value = targetResponse.data.id || protein.target_id
      backProteinName.value = protein.name
      // 通过蛋白 → 靶点 → 项目恢复归属；直接链接带了别的项目时按实际归属纠正。
      applyProject(targetResponse.data.project_id)
      contextError.value = false
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      backTargetId.value = ''
      backProteinName.value = ''
      contextError.value = true
      markUnknown()
    }
  }

  async function load() {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    contextError.value = false
    structure.value = null
    structureFiles.value = []
    backTargetId.value = ''
    backProteinName.value = ''
    resetProject()
    try {
      const response = await getStructure(requestedStructureId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structure.value = response.data
      await Promise.all([
        loadFiles(response.data.id, requestSeq),
        loadTargetContext(response.data.protein_id, requestSeq)
      ])
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      // 刷新时重新查任务记录推导准备状态，不使用旧内存状态或本地缓存冒充真值。
      if (structure.value) {
        void resolvePreparation(structure.value)
      }
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      loadError.value = true
      structure.value = null
      structureFiles.value = []
      backTargetId.value = ''
      backProteinName.value = ''
      markUnknown()
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  async function handlePredictPockets() {
    if (!structure.value) {
      return
    }
    const taskId = await predictPocketsTask(structure.value.id)
    if (!taskId) {
      message.error(t('targets.structure.pocketsFailed'))
      return
    }
    message.success(`${t('targets.structure.pocketsSubmitted')} (${taskId})`)
  }

  function handleRecheckPreparation(): void {
    if (!structure.value) {
      return
    }
    void resolvePreparation(structure.value)
  }

  async function handlePrepare() {
    const currentStructure = structure.value
    if (!currentStructure || preparationSubmitting.value) {
      return
    }
    if (!canPrepareFromDetail.value) {
      const state = preparationState.value
      if (state?.status === 'preparing') {
        message.warning(t('targets.prepare.hint.preparing'))
      } else if (state?.status === 'unknown') {
        message.warning(t('targets.prepare.hint.unknown'))
      } else if (state?.status === 'ready') {
        message.warning(t('targets.prepare.hint.ready'))
      } else if (missingSourceFile.value) {
        message.warning(t('targets.prepare.missingFileHint'))
      }
      return
    }

    const result = await submitPreparation(currentStructure)
    if (result.ok) {
      message.success(`${t('targets.structure.prepareSuccess')} (${result.taskId})`)
      return
    }
    if (result.reason === 'stale' || result.reason === 'busy') {
      return
    }
    if (result.reason === 'submit_failed') {
      message.error(
        resolveTargetErrorMessage(result.error, t('targets.structure.prepareFailed'))
      )
      return
    }
    if (result.reason === 'missing_structure_file') {
      message.warning(t('targets.prepare.missingFileHint'))
    } else if (result.reason === 'in_progress') {
      message.warning(t('targets.prepare.hint.preparing'))
    } else if (result.reason === 'unknown') {
      message.warning(t('targets.prepare.hint.unknown'))
    } else if (result.reason === 'already_ready') {
      message.warning(t('targets.prepare.hint.ready'))
    }
  }

  function viewPreparationResult(): void {
    const preview = document.querySelector('[data-testid="structure-preview"]') as HTMLElement | null
    if (preview && typeof preview.scrollIntoView === 'function') {
      preview.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const backLink = computed(() =>
    backTargetId.value ? buildTargetDetailPath(backTargetId.value, projectId.value) : '/workspace'
  )

  watch(
    structureId,
    () => {
      void load()
    },
    { immediate: true }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .structure-detail-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;

    &:hover {
      color: @accent-color;
    }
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

  .section-title {
    margin: 0 0 @spacing-sm;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .preparation-section {
    margin-top: @spacing-lg;

    .preparation-blocker {
      margin: 0 0 @spacing-xs;
      color: @warning-color;
      font-size: @font-size-xs;
    }

    .preparation-result-link {
      display: inline-block;
      margin-top: @spacing-xs;
      color: @accent-color;
      font-size: @font-size-xs;
    }
  }

  .pocket-section {
    margin-top: @spacing-lg;
  }

  .pocket-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .pocket-list {
    margin: 0;
    padding: 0;
    list-style: none;

    li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: @spacing-sm;
      padding: @spacing-xs 0;
      border-bottom: 1px dashed @border-color;
    }

    a {
      display: flex;
      align-items: center;
      gap: @spacing-sm;
      color: @text-secondary;
    }
  }

  .pocket-rank {
    color: @text-tertiary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .pocket-score {
    font-family: @font-family-mono;
    font-weight: @font-weight-semibold;

    &.tone-strong {
      color: @success-color;
    }

    &.tone-medium {
      color: @warning-color;
    }

    &.tone-weak {
      color: @text-tertiary;
    }
  }

  .pocket-meta {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .mono {
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .sha {
    word-break: break-all;
  }
</style>
