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

      <StructurePrepareEmptyState
        v-if="inventory.entries.length === 0"
        :inventory="inventory"
        :project-id="projectId"
        :true-empty-project="trueEmptyProject"
        :has-failures="hasFailures"
        :incomplete-reason-text="incompleteReasonText"
        :loading="loading"
        :loading-more="loadingMore"
        @load-more="handleLoadMore"
        @retry="loadInventory"
        @create-target="handleCreateTarget"
        @navigate="handleNavigate"
      />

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
  import { inject, ref, toRef, watch } from 'vue'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import StructurePrepareEmptyState from '@/components/targets/StructurePrepareEmptyState.vue'
  import StructurePrepareImportLinks from '@/components/targets/StructurePrepareImportLinks.vue'
  import StructurePrepareOptionList from '@/components/targets/StructurePrepareOptionList.vue'
  import { getStructure } from '@/api/targets'
  import { useProjectStructureInventory } from '@/composables/useProjectStructureInventory'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useStructurePrepareDialogActions } from '@/composables/useStructurePrepareDialogActions'
  import {
    structurePreparationInjectionKey,
    useStructurePreparation
  } from '@/composables/useStructurePreparation'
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
  const { states, loadingIds, resolve, resolveMany } = activePreparation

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

  const {
    selectedBlocker,
    submitting,
    hasFailures,
    trueEmptyProject,
    coverageText,
    incompleteReasonText,
    partialWarningText,
    okText,
    okButtonProps,
    handleSubmit
  } = useStructurePrepareDialogActions({
    controller: activePreparation,
    inventory,
    loading,
    loadError,
    selectedStructureId,
    selectError,
    submitError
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
