<template>
  <a-modal
    :open="open"
    :title="t('targets.prepare.dialogTitle')"
    :confirm-loading="submitting"
    :ok-text="okText"
    :ok-button-props="okButtonProps"
    :cancel-text="t('common.cancel')"
    :mask-closable="false"
    @ok="handleSubmit"
    @cancel="handleCancel"
  >
    <p class="field-hint">{{ t('targets.prepare.toolEntryHint') }}</p>

    <div v-if="loading" class="prepare-loading" data-testid="prepare-dialog-loading">
      {{ t('targets.prepare.loading') }}
    </div>

    <div v-else-if="loadError" class="prepare-error" data-testid="prepare-dialog-load-error">
      <span>{{ loadErrorDetail || t('targets.prepare.loadFailed') }}</span>
      <a-button size="small" @click="loadInventory">{{ t('targets.prepare.retry') }}</a-button>
    </div>

    <template v-else-if="inventory">
      <a-alert
        v-if="partialWarningText"
        class="prepare-alert"
        type="warning"
        show-icon
        data-testid="prepare-partial-warning"
        :message="partialWarningText"
      />
      <a-alert
        v-if="loadMoreError"
        class="prepare-alert"
        type="error"
        show-icon
        data-testid="prepare-load-more-error"
        :message="`${t('targets.prepare.loadMoreFailed')} ${loadMoreError}`.trim()"
      />

      <template v-if="inventory.entries.length === 0">
        <div v-if="inventory.complete" class="prepare-empty" data-testid="prepare-empty">
          <p class="prepare-empty__title">{{ t('targets.prepare.empty') }}</p>
          <p class="field-hint">{{ t('targets.prepare.emptyHint') }}</p>
          <div v-if="inventory.importableProteins.length > 0" class="prepare-empty__links">
            <router-link
              v-for="protein in inventory.importableProteins"
              :key="protein.proteinId"
              :to="buildTargetImportPath(protein.targetId, protein.proteinId, projectId)"
              data-testid="prepare-empty-import-link"
              @click="handleNavigate"
            >
              <a-button size="small">
                {{ t('targets.prepare.goImport') }} · {{ protein.targetName }} / {{ protein.proteinName }}
              </a-button>
            </router-link>
          </div>
          <div v-if="inventory.targetsWithoutProteins.length > 0" class="prepare-empty__links">
            <router-link
              v-for="target in inventory.targetsWithoutProteins"
              :key="target.targetId"
              :to="buildTargetAddProteinPath(target.targetId, projectId)"
              data-testid="prepare-empty-add-protein-link"
              @click="handleNavigate"
            >
              <a-button size="small">
                {{ t('targets.prepare.goAddProtein') }} · {{ target.targetName }}
              </a-button>
            </router-link>
          </div>
          <a-button
            v-if="trueEmptyProject"
            type="primary"
            data-testid="prepare-empty-create-target"
            @click="handleCreateTarget"
          >
            {{ t('targets.prepare.goCreateTarget') }}
          </a-button>
        </div>

        <div v-else class="prepare-empty" data-testid="prepare-incomplete">
          <p class="prepare-empty__title">{{ t('targets.prepare.incompleteTitle') }}</p>
          <p class="field-hint" data-testid="prepare-incomplete-hint">
            {{ incompleteReasonText }}
          </p>
          <div class="prepare-incomplete__actions">
            <a-button
              v-if="inventory.hasMoreTargets"
              size="small"
              :loading="loadingMore"
              data-testid="prepare-load-more"
              @click="handleLoadMore"
            >
              {{ t('targets.prepare.loadMore') }}
            </a-button>
            <a-button
              v-if="hasFailures"
              size="small"
              :loading="loading"
              data-testid="prepare-retry-load"
              @click="loadInventory"
            >
              {{ t('targets.prepare.retry') }}
            </a-button>
          </div>
          <StructurePrepareImportLinks
            :project-id="projectId"
            :importable-proteins="inventory.importableProteins"
            :targets-without-proteins="inventory.targetsWithoutProteins"
            @navigate="handleNavigate"
          />
        </div>
      </template>

      <template v-else>
        <StructurePrepareOptionList
          :inventory="inventory"
          :states="states"
          :loading-ids="loadingIds"
          :project-id="projectId"
          :selected-structure-id="selectedStructureId"
          @select="selectStructure"
          @recheck="handleRecheck"
        />

        <div
          v-if="inventory.hasMoreTargets || coverageText"
          class="prepare-coverage"
          data-testid="prepare-coverage"
        >
          <span data-testid="prepare-coverage-text">{{ coverageText }}</span>
          <a-button
            v-if="inventory.hasMoreTargets"
            size="small"
            :loading="loadingMore"
            data-testid="prepare-load-more"
            @click="handleLoadMore"
          >
            {{ t('targets.prepare.loadMore') }}
          </a-button>
        </div>

        <StructurePrepareImportLinks
          :project-id="projectId"
          :importable-proteins="inventory.importableProteins"
          :targets-without-proteins="inventory.targetsWithoutProteins"
          @navigate="handleNavigate"
        />

        <p
          v-if="selectedStructureId && selectedBlocker === 'missing_structure_file'"
          class="prepare-blocker"
          data-testid="prepare-missing-file"
        >
          {{ t('targets.prepare.missingFileHint') }}
        </p>
        <a-alert
          v-if="selectError"
          class="prepare-alert"
          type="error"
          show-icon
          data-testid="prepare-select-error"
          :message="selectError"
        />
        <a-alert
          v-if="submitError"
          class="prepare-alert"
          type="error"
          show-icon
          data-testid="prepare-submit-error"
          :message="submitError"
        />
      </template>
    </template>
  </a-modal>
</template>

<script setup lang="ts">
  import { computed, inject, ref, toRef, watch } from 'vue'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import StructurePrepareImportLinks from '@/components/targets/StructurePrepareImportLinks.vue'
  import StructurePrepareOptionList from '@/components/targets/StructurePrepareOptionList.vue'
  import { getStructure } from '@/api/targets'
  import { useProjectStructureInventory } from '@/composables/useProjectStructureInventory'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import {
    structurePreparationInjectionKey,
    useStructurePreparation
  } from '@/composables/useStructurePreparation'
  import {
    buildTargetAddProteinPath,
    buildTargetImportPath
  } from '@/domain/targets/project-attribution'
  import {
    canSubmitPreparation,
    getPreparationBlocker,
    type StructurePreparationState
  } from '@/domain/targets/preparation'
  import { resolveTargetErrorMessage } from '@/domain/targets/display'
  import type { ProteinStructureDetail } from '@/types/targets'

  const props = defineProps<{ open: boolean; projectId: string }>()
  const emit = defineEmits<{
    (e: 'update:open', value: boolean): void
    (e: 'create-target'): void
  }>()

  const { t } = useI18n()
  const projectIdRef = toRef(props, 'projectId')
  const injectedPreparation = inject(structurePreparationInjectionKey, null)
  // 由列表页提供时共享同一份状态与提交令牌；独立挂载（测试/其它入口）时自建控制器。
  const ownedPreparation = injectedPreparation
    ? null
    : useStructurePreparation(projectIdRef)
  const activePreparation = injectedPreparation ?? ownedPreparation!
  const { states, loadingIds, submittingIds, resolve, resolveMany, submit } = activePreparation

  const selectedStructureId = ref('')
  const selectError = ref('')
  const submitError = ref('')
  const recheckRequests = useRequestSequence()
  const {
    inventory,
    loading,
    loadingMore,
    loadError,
    loadErrorDetail,
    loadMoreError,
    loadFirst,
    loadMore
  } = useProjectStructureInventory(projectIdRef, structures => {
    void resolveMany(structures)
  })

  const selectedEntry = computed(() =>
    inventory.value?.entries.find(entry => entry.structure.id === selectedStructureId.value) ?? null
  )
  const selectedState = computed<StructurePreparationState | undefined>(() =>
    selectedEntry.value ? states.value[selectedEntry.value.structure.id] : undefined
  )
  const selectedBlocker = computed(() => {
    const entry = selectedEntry.value
    return entry ? getPreparationBlocker(entry.structure) : null
  })
  const submitting = computed(() => Object.values(submittingIds.value).some(Boolean))
  const selectedLoading = computed(() =>
    selectedEntry.value ? Boolean(loadingIds.value[selectedEntry.value.structure.id]) : false
  )
  const hasFailures = computed(
    () =>
      Boolean(inventory.value) &&
      ((inventory.value?.failedTargets.length ?? 0) > 0 ||
        (inventory.value?.failedProteins.length ?? 0) > 0)
  )
  const trueEmptyProject = computed(
    () =>
      Boolean(inventory.value) &&
      inventory.value!.complete &&
      inventory.value!.importableProteins.length === 0 &&
      inventory.value!.targetsWithoutProteins.length === 0
  )
  const coverageText = computed(() => {
    const current = inventory.value
    if (!current || current.totalTargets <= current.targetCount) {
      return ''
    }
    return t('targets.prepare.coverage', {
      loaded: current.targetCount,
      total: current.totalTargets
    })
  })
  const incompleteReasonText = computed(() => {
    const parts = [t('targets.prepare.incompleteHint')]
    if (coverageText.value) {
      parts.push(coverageText.value)
    }
    return parts.join(' ')
  })

  const okText = computed(() => {
    if (submitting.value) {
      return t('targets.prepare.submitting')
    }
    if (selectedState.value?.status === 'failed') {
      return t('targets.prepare.retrySubmit')
    }
    return t('targets.prepare.submit')
  })

  const okButtonProps = computed(() => {
    if (submitting.value || loading.value || loadError.value) {
      return { disabled: true }
    }
    if (inventory.value && inventory.value.entries.length === 0) {
      return { disabled: true }
    }
    if (!selectedEntry.value) {
      return { disabled: false }
    }
    if (selectedLoading.value) {
      return { disabled: true }
    }
    return { disabled: !canSubmitPreparation(selectedState.value, selectedEntry.value.structure) }
  })

  const partialWarningText = computed(() => {
    const current = inventory.value
    if (!current) {
      return ''
    }
    const parts: string[] = []
    if (current.failedTargets.length > 0) {
      const names = current.failedTargets
        .map(target => (target.reason ? `${target.name}（${target.reason}）` : target.name))
        .join('、')
      parts.push(t('targets.prepare.partialFailedTargets', { names }))
    }
    if (current.failedProteins.length > 0) {
      parts.push(
        t('targets.prepare.partialFailedProteins', { count: current.failedProteins.length })
      )
      const names = current.failedProteins
        .map(protein =>
          protein.reason
            ? `${protein.targetName}/${protein.proteinName}（${protein.reason}）`
            : `${protein.targetName}/${protein.proteinName}`
        )
        .join('、')
      parts.push(t('targets.prepare.partialFailedProteinsDetail', { names }))
    }
    if (parts.length === 0) {
      return ''
    }
    return `${t('targets.prepare.partialLoadWarning')} ${parts.join('；')}`
  })

  async function loadInventory(): Promise<void> {
    selectError.value = ''
    submitError.value = ''
    const result = await loadFirst()
    if (!result) {
      return
    }
    selectedStructureId.value =
      result.entries.length === 1 ? result.entries[0]!.structure.id : ''
  }

  async function handleLoadMore(): Promise<void> {
    const merged = await loadMore()
    if (!merged) {
      return
    }
    if (!selectedStructureId.value && merged.entries.length === 1) {
      selectedStructureId.value = merged.entries[0]!.structure.id
    }
  }

  watch(
    () => [props.open, props.projectId] as const,
    ([open]) => {
      if (open) {
        void loadInventory()
      }
    },
    { immediate: true }
  )

  function selectStructure(structureId: string): void {
    selectedStructureId.value = structureId
    selectError.value = ''
    submitError.value = ''
  }

  async function handleRecheck(structure: ProteinStructureDetail): Promise<void> {
    if (submitting.value) {
      return
    }
    selectError.value = ''
    submitError.value = ''
    const requestSeq = recheckRequests.next()
    try {
      const response = await getStructure(structure.id)
      if (!recheckRequests.isCurrent(requestSeq)) {
        return
      }
      const fresh = response.data
      if (inventory.value) {
        inventory.value = {
          ...inventory.value,
          entries: inventory.value.entries.map(entry =>
            entry.structure.id === fresh.id ? { ...entry, structure: fresh } : entry
          )
        }
      }
      await resolve(fresh, { forceTaskLookup: true })
    } catch (cause) {
      if (recheckRequests.isCurrent(requestSeq)) {
        message.error(resolveTargetErrorMessage(cause, t('targets.loadFailed')))
      }
    }
  }

  function handleNavigate(): void {
    emit('update:open', false)
  }

  function handleCancel(): void {
    if (submitting.value) {
      return
    }
    emit('update:open', false)
  }

  function handleCreateTarget(): void {
    emit('create-target')
    emit('update:open', false)
  }

  function blockReasonText(state: StructurePreparationState | undefined): string {
    if (!state) {
      return t('targets.prepare.status.loading')
    }
    if (state.status === 'ready') {
      return t('targets.prepare.hint.ready')
    }
    if (state.status === 'preparing') {
      return t('targets.prepare.hint.preparing')
    }
    if (state.status === 'unknown') {
      return t('targets.prepare.hint.unknown')
    }
    return ''
  }

  async function handleSubmit(): Promise<void> {
    if (submitting.value) {
      return
    }
    const entry = selectedEntry.value
    if (!entry) {
      selectError.value = t('targets.prepare.selectFirst')
      return
    }
    if (selectedBlocker.value) {
      selectError.value = t('targets.prepare.missingFileHint')
      return
    }
    if (selectedLoading.value) {
      selectError.value = t('targets.prepare.status.loading')
      return
    }
    if (!canSubmitPreparation(selectedState.value, entry.structure)) {
      selectError.value = blockReasonText(selectedState.value)
      return
    }
    selectError.value = ''
    submitError.value = ''
    const result = await submit(entry.structure)
    if (result.ok) {
      message.success(t('targets.prepare.submitted'))
      return
    }
    if (result.reason === 'submit_failed') {
      submitError.value = resolveTargetErrorMessage(
        result.error,
        t('targets.structure.prepareFailed')
      )
      return
    }
    if (
      result.reason === 'busy' ||
      result.reason === 'stale' ||
      result.reason === 'submit_uncertain'
    ) {
      return
    }
    const latestState = states.value[entry.structure.id]
    if (result.reason === 'in_progress' || result.reason === 'unknown') {
      selectError.value = blockReasonText(latestState)
    } else if (result.reason === 'already_ready') {
      selectError.value = t('targets.prepare.hint.ready')
    } else if (result.reason === 'missing_structure_file') {
      selectError.value = t('targets.prepare.missingFileHint')
    }
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .field-hint {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .prepare-loading,
  .prepare-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    margin-top: @spacing-md;
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .prepare-alert {
    margin: @spacing-sm 0;
  }

  .prepare-empty {
    margin-top: @spacing-md;

    &__title {
      margin: 0 0 @spacing-xs;
      color: @text-primary;
      font-weight: @font-weight-medium;
    }

    &__links {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: @spacing-xs;
      margin-top: @spacing-sm;
    }
  }

  .prepare-incomplete__actions {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
    margin-top: @spacing-sm;
  }

  .prepare-coverage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-xs;
    margin-top: @spacing-xs;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .prepare-blocker {
    margin: @spacing-sm 0 0;
    color: @warning-color;
    font-size: @font-size-sm;
  }
</style>
