<template>
  <main class="target-detail-page" data-testid="target-detail-page">
    <AppBackLink
      :fallback="projectId ? buildProjectOverviewPath(projectId) : '/workspace'"
      :parent-label="t('targets.backToProject')"
    />
    <ResourceProjectBanner
      :project-id="projectId"
      :mismatch="mismatch"
      :ownership-unknown="ownershipUnknown"
      :ownership-unknown-reason="ownershipUnknownReason"
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader
      :title="target ? target.name : t('targets.detail.title')"
      :subtitle="t('targets.detail.subtitle')"
    >
      <template #actions>
        <a-button :loading="loading" @click="load">{{ t('targets.refresh') }}</a-button>
        <a-button type="primary" data-testid="add-protein-button" @click="openProteinModal">
          {{ t('targets.detail.addProtein') }}
        </a-button>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="target-detail-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="loadErrorDetail || t('targets.loadFailedHint')"
      :action-text="t('targets.backToProject')"
      :to="projectId ? buildProjectOverviewPath(projectId) : '/workspace'"
    />

    <template v-else>
      <SkeletonDetail v-if="loading && !target" />

      <template v-else-if="target">
        <section class="target-info" data-testid="target-info">
          <h3 class="section-title">{{ t('targets.detail.info') }}</h3>
          <AppDescriptionList :sections="infoSections" :columns="2" />
        </section>

        <section class="protein-section" data-testid="protein-section">
          <h2 class="section-title">
            {{ t('targets.detail.proteins', { count: proteins.length }) }}
          </h2>

          <AppEmptyState
            v-if="proteins.length === 0"
            class="protein-empty"
            data-testid="protein-empty"
            :title="t('targets.detail.empty')"
            description="一条蛋白记录对应一个靶点的氨基酸序列；有了序列才能发起结构预测或导入实测结构。"
          >
            <a-button type="primary" @click="openProteinModal">
              {{ t('targets.detail.addProtein') }}
            </a-button>
          </AppEmptyState>

          <a-spin v-else :spinning="structuresLoading">
            <div class="protein-list">
              <article
                v-for="protein in proteins"
                :key="protein.id"
                class="protein-card"
                data-testid="protein-card"
              >
                <header class="protein-card-head">
                  <div class="protein-title">
                    <h3>{{ protein.name }}</h3>
                    <span class="protein-meta">
                      {{ t('targets.detail.seqLength') }}:
                      {{ protein.seq_length ?? '-' }}
                      · {{ t('targets.detail.currentVersion') }}:
                      {{ protein.current_version ?? '-' }}
                    </span>
                  </div>
                  <div class="protein-actions">
                    <router-link :to="buildProteinPredictPath(protein.id, projectId)">
                      <a-button size="small" data-testid="protein-predict-entry">
                        {{ t('targets.detail.predict') }}
                      </a-button>
                    </router-link>
                    <a-button
                      size="small"
                      data-testid="protein-import-entry"
                      @click="openImportModal(protein)"
                    >
                      {{ t('targets.detail.importStructure') }}
                    </a-button>
                  </div>
                </header>

                <p v-if="protein.sequence" class="protein-sequence">
                  {{ truncateSequence(protein.sequence) }}
                </p>

                <div class="structure-block">
                  <span class="structure-label">
                    {{ t('targets.detail.structures', { count: structuresOf(protein.id).length }) }}
                  </span>
                  <p v-if="structuresOf(protein.id).length === 0" class="structure-empty">
                    {{ t('targets.detail.structuresEmpty') }}
                  </p>
                  <ul v-else class="structure-list">
                    <li v-for="structure in structuresOf(protein.id)" :key="structure.id">
                      <router-link
                        :to="buildStructureDetailPath(structure.id, projectId)"
                        data-testid="structure-link"
                      >
                        {{ formatStructureSource(structure.source_type) }}
                        · {{ formatTargetDateTime(structure.created_at) }}
                        · pLDDT {{ formatPlddtMean(structure.plddt_mean) }}<span v-if="plddtBand(structure.plddt_mean)">（{{ t(`targets.structure.plddtBand.${plddtBand(structure.plddt_mean)}`) }}）</span>
                      </router-link>
                    </li>
                  </ul>
                </div>
              </article>
            </div>
          </a-spin>
        </section>
      </template>
    </template>

    <a-modal
      v-model:open="proteinModalOpen"
      :title="t('targets.detail.addProteinTitle')"
      :confirm-loading="savingProtein"
      :ok-text="t('common.save')"
      :cancel-text="t('common.cancel')"
      @ok="handleCreateProtein"
    >
      <a-alert
        v-if="proteinSubmitError"
        class="form-alert"
        type="error"
        show-icon
        data-testid="protein-submit-error"
        :message="proteinSubmitError"
      />
      <ProteinFormFields
        v-model:name="proteinForm.name"
        v-model:sequence-text="proteinForm.sequence"
        :file-list="proteinForm.uploadList"
        :name-error="proteinNameError"
        :sequence-error="proteinSequenceError"
        :disabled="savingProtein"
        @update:file-list="handleSequenceFiles"
      />
    </a-modal>

    <StructureImportModal
      v-model:open="importModalOpen"
      :protein-id="importTargetProtein?.id || ''"
      :project-id="projectId"
      @imported="handleStructureImported"
      @completed="handleImportCompleted"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
  import { message } from 'ant-design-vue'
  import type { UploadFile } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppDescriptionList from '@/components/common/AppDescriptionList.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ProteinFormFields from '@/components/targets/ProteinFormFields.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import StructureImportModal from '@/components/targets/StructureImportModal.vue'
  import {
    createProtein,
    getTarget,
    listStructures
  } from '@/api/targets'
  import { uploadFile } from '@/api/files'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
  import {
    buildProjectOverviewPath,
    buildProteinPredictPath,
    buildStructureDetailPath,
    normalizeQueryText,
    withProjectQuery
  } from '@/domain/targets/project-attribution'
  import {
    buildProteinCreatePayload,
    validateProteinForm
  } from '@/domain/targets/target-form'
  import {
    formatOptionalText,
    formatPlddtMean,
    formatSourceType,
    formatTargetDateTime,
    formatTargetType,
    plddtBand,
    resolveTargetErrorMessage
  } from '@/domain/targets/display'
  import type { DescriptionSection } from '@/components/common/AppDescriptionList.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'
  import type {
    ProteinDetail,
    ProteinStructureDetail,
    TargetSummary
  } from '@/types/targets'

  const SEQUENCE_PREVIEW_LENGTH = 120

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const targetId = computed(() => String(route.params.targetId || ''))
  const requests = useRequestSequence()
  const {
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    applyProject,
    markUnknown,
    reset: resetProject
  } = useResourceProjectSync()

  const target = ref<TargetSummary | null>(null)
  const structures = ref<Record<string, ProteinStructureDetail[]>>({})
  const loading = ref(false)
  const structuresLoading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')

  function formatStructureSource(value: string | null | undefined): string {
    // 复用靶点域来源格式化，并把目标页的 i18n 词条传进去保证中英双语。
    return formatSourceType(value, (key: string) => t(key))
  }

  const proteinModalOpen = ref(false)
  const savingProtein = ref(false)
  const importModalOpen = ref(false)
  const importDirty = ref(false)
  const importTargetProtein = ref<ProteinDetail | null>(null)

  const proteinForm = reactive({
    name: '',
    sequence: '',
    uploadList: [] as UploadFile[],
    uploadedFileId: ''
  })
  const proteinFieldErrors = reactive<{
    proteinName: '' | 'required'
    sequence: '' | 'required' | 'exclusive'
  }>({ proteinName: '', sequence: '' })
  const proteinSubmitError = ref('')
  const proteinSequenceConflict = computed(
    () => proteinForm.sequence.trim().length > 0 && proteinForm.uploadList.length > 0
  )
  const proteinNameError = computed(() =>
    proteinFieldErrors.proteinName === 'required' ? t('targets.detail.nameRequired') : ''
  )
  const proteinSequenceError = computed(() => {
    if (proteinFieldErrors.sequence === 'exclusive' || proteinSequenceConflict.value) {
      return t('targets.detail.sequenceExclusive')
    }
    if (proteinFieldErrors.sequence === 'required') {
      return t('targets.detail.sequenceRequired')
    }
    return ''
  })
  const proteins = computed<ProteinDetail[]>(() => target.value?.proteins ?? [])

  watch(
    () => proteinForm.name,
    value => {
      if (value.trim() && proteinFieldErrors.proteinName) {
        proteinFieldErrors.proteinName = ''
      }
    }
  )
  watch(
    [() => proteinForm.sequence, proteinSequenceConflict],
    () => {
      if (proteinFieldErrors.sequence === 'exclusive' && !proteinSequenceConflict.value) {
        proteinFieldErrors.sequence = ''
      }
      if (
        proteinFieldErrors.sequence === 'required' &&
        (proteinForm.sequence.trim().length > 0 || proteinForm.uploadList.length > 0)
      ) {
        proteinFieldErrors.sequence = ''
      }
    }
  )

  function structuresOf(proteinId: string): ProteinStructureDetail[] {
    return structures.value[proteinId] ?? []
  }

  function truncateSequence(sequence: string): string {
    if (sequence.length <= SEQUENCE_PREVIEW_LENGTH) {
      return sequence
    }
    return `${sequence.slice(0, SEQUENCE_PREVIEW_LENGTH)}…`
  }

  async function loadStructures(proteinList: ProteinDetail[], requestSeq: number) {
    if (proteinList.length === 0) {
      structures.value = {}
      return
    }
    structuresLoading.value = true
    try {
      const entries = await Promise.all(
        proteinList.map(async (protein) => {
          const response = await listStructures(protein.id)
          return [protein.id, response.data.items] as const
        })
      )
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structures.value = Object.fromEntries(entries)
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structures.value = {}
    } finally {
      if (requests.isCurrent(requestSeq)) {
        structuresLoading.value = false
      }
    }
  }

  async function load() {
    const requestedTargetId = targetId.value
    if (!requestedTargetId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    target.value = null
    structures.value = {}
    resetProject()
    try {
      const response = await getTarget(requestedTargetId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      target.value = response.data
      // 以资源实际归属恢复项目；查询串里不一致的项目会被纠正并提示。
      const resolvedProjectId = applyProject(response.data.project_id)
      if (!resolvedProjectId) {
        markUnknown(t('targets.project.ownerChainIncomplete'))
      }
      // 归属已验证且非 mismatch 时才消费深链动作；mismatch/未确认不继承来源参数。
      if (resolvedProjectId && !mismatch.value) {
        consumeDeepLinkAction(response.data.proteins ?? [])
      }
      await loadStructures(response.data.proteins ?? [], requestSeq)
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const detail = resolveTargetErrorMessage(cause, t('targets.loadFailed'))
      loadError.value = true
      loadErrorDetail.value = detail
      target.value = null
      markUnknown(detail)
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  function openProteinModal() {
    proteinForm.name = ''
    proteinForm.sequence = ''
    proteinForm.uploadList = []
    proteinForm.uploadedFileId = ''
    proteinFieldErrors.proteinName = ''
    proteinFieldErrors.sequence = ''
    proteinSubmitError.value = ''
    proteinModalOpen.value = true
  }

  function handleSequenceFiles(files: UploadFile[]) {
    proteinForm.uploadList = files
    proteinForm.uploadedFileId = ''
  }

  async function uploadSequenceFile(): Promise<string | null> {
    if (proteinForm.uploadedFileId) {
      return proteinForm.uploadedFileId
    }
    const file = proteinForm.uploadList[0]?.originFileObj
    if (!file) {
      return null
    }
    try {
      const response = await uploadFile(file as File)
      // 上传成功后缓存 file_id：后续创建蛋白失败重试时不再重复上传同一文件。
      proteinForm.uploadedFileId = response.data.id
      return response.data.id
    } catch (cause) {
      proteinSubmitError.value = resolveTargetErrorMessage(cause, t('targets.detail.uploadFailed'))
      return null
    }
  }

  async function handleCreateProtein() {
    if (savingProtein.value) {
      return
    }
    const validation = validateProteinForm({
      name: proteinForm.name,
      sequenceText: proteinForm.sequence,
      hasSequenceFile: proteinForm.uploadList.length > 0
    })
    proteinFieldErrors.proteinName = validation.name ?? ''
    proteinFieldErrors.sequence = validation.sequence ?? ''
    if (validation.name || validation.sequence) {
      return
    }

    savingProtein.value = true
    proteinSubmitError.value = ''
    try {
      let fileId: string | undefined
      if (!proteinForm.sequence.trim()) {
        const uploaded = await uploadSequenceFile()
        if (!uploaded) {
          return
        }
        fileId = uploaded
      }

      const payload = buildProteinCreatePayload({
        name: proteinForm.name,
        sequenceText: proteinForm.sequence,
        fileId
      })
      await createProtein(targetId.value, payload)
      proteinModalOpen.value = false
      message.success(t('targets.detail.addSuccess'))
      await load()
    } catch (cause) {
      proteinSubmitError.value = resolveTargetErrorMessage(
        cause,
        t('targets.detail.addFailed')
      )
    } finally {
      savingProtein.value = false
    }
  }

  function openImportModal(protein: ProteinDetail) {
    importTargetProtein.value = protein
    importDirty.value = false
    importModalOpen.value = true
  }

  /** 导入一成功就标记需要刷新：即使随后准备失败或用户取消，结构也已落库。 */
  function handleStructureImported() {
    importDirty.value = true
  }

  async function handleImportCompleted() {
    importDirty.value = false
    await load()
  }

  watch(importModalOpen, open => {
    if (!open && importDirty.value) {
      importDirty.value = false
      void load()
    }
  })

  let consumedDeepLinkKey = ''

  /**
   * 结构准备弹窗/展开行深链：`?import=<proteinId>` 直接打开导入弹窗，
   * `?addProtein=1` 直接打开新增蛋白弹窗；消费后从网址移除参数。
   */
  function consumeDeepLinkAction(proteins: ProteinDetail[]): void {
    const importProteinId = normalizeQueryText(route.query?.import)
    const addProtein = normalizeQueryText(route.query?.addProtein) === '1'
    if (!importProteinId && !addProtein) {
      return
    }
    const actionKey = `${targetId.value}:${importProteinId}:${addProtein ? '1' : '0'}`
    if (consumedDeepLinkKey === actionKey) {
      return
    }
    consumedDeepLinkKey = actionKey
    const nextQuery = withProjectQuery(route.query, projectId.value)
    delete nextQuery.import
    delete nextQuery.addProtein
    void router.replace({
      path: route.path || `/targets/${targetId.value}`,
      query: nextQuery as LocationQueryRaw
    })
    if (importProteinId) {
      const protein = proteins.find(item => item.id === importProteinId)
      if (protein) {
        openImportModal(protein)
      }
      return
    }
    openProteinModal()
  }

  watch(
    targetId,
    () => {
      void load()
    },
    { immediate: true }
  )


  const infoSections = computed<DescriptionSection[]>(() => {
    const item = target.value
    if (!item) {
      return []
    }
    return [
      {
        key: 'target',
        fields: [
          { key: 'type', label: t('targets.list.type'), value: formatTargetType(item.target_type) },
          { key: 'uniprot', label: t('targets.list.uniprot'), value: formatOptionalText(item.uniprot_id), mono: true },
          { key: 'gene', label: t('targets.list.gene'), value: formatOptionalText(item.gene_name) },
          { key: 'createdAt', label: t('targets.createdAt'), value: formatTargetDateTime(item.created_at) },
          { key: 'description', label: t('targets.list.description'), value: formatOptionalText(item.description), span: 2 },
        ],
      },
    ]
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .target-detail-page {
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

  .target-info {
    margin-bottom: @spacing-xl;
  }

  .section-title {
    margin: 0 0 @spacing-md;
    color: @text-primary;
    font-size: @font-size-lg;
    font-weight: @font-weight-semibold;
  }

  .protein-empty {
    padding: @spacing-xl 0;
  }

  .protein-list {
    display: flex;
    flex-direction: column;
    gap: @spacing-md;
  }

  .protein-card {
    padding: @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-surface;
  }

  .protein-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .protein-title h3 {
    margin: 0 0 2px;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .protein-meta {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .protein-actions {
    display: flex;
    gap: @spacing-xs;
  }

  .protein-sequence {
    margin: @spacing-sm 0;
    color: @text-secondary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
    word-break: break-all;
  }

  .structure-block {
    margin-top: @spacing-sm;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color;
  }

  .structure-label {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .structure-empty {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .structure-list {
    margin: @spacing-xs 0 0;
    padding-left: @spacing-md;

    li {
      color: @text-secondary;
      font-size: @font-size-sm;
      line-height: @line-height-loose;
    }

    a {
      color: @accent-color;
    }
  }

  .field-hint {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .form-alert {
    margin-bottom: @spacing-sm;
  }
</style>
