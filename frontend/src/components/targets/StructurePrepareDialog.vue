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

      <div v-if="inventory.entries.length === 0" class="prepare-empty" data-testid="prepare-empty">
        <p class="prepare-empty__title">{{ t('targets.prepare.empty') }}</p>
        <p class="field-hint">{{ t('targets.prepare.emptyHint') }}</p>
        <div v-if="inventory.importableProteins.length > 0" class="prepare-empty__links">
          <router-link
            v-for="protein in inventory.importableProteins"
            :key="protein.proteinId"
            :to="buildTargetImportPath(protein.targetId, protein.proteinId, projectId)"
            data-testid="prepare-empty-import-link"
            @click="emit('update:open', false)"
          >
            <a-button size="small">
              {{ t('targets.prepare.goImport') }} · {{ protein.targetName }} / {{ protein.proteinName }}
            </a-button>
          </router-link>
        </div>
        <a-button
          v-else
          type="primary"
          data-testid="prepare-empty-create-target"
          @click="handleCreateTarget"
        >
          {{ t('targets.prepare.goCreateTarget') }}
        </a-button>
      </div>

      <template v-else>
        <p class="prepare-select-label">{{ t('targets.prepare.selectStructure') }}</p>
        <ul class="prepare-options" data-testid="prepare-structure-list">
          <li
            v-for="entry in inventory.entries"
            :key="entry.structure.id"
            class="prepare-option"
            :class="{ 'is-selected': selectedStructureId === entry.structure.id }"
            data-testid="prepare-structure-option"
            :data-structure-id="entry.structure.id"
          >
            <label class="prepare-option__main">
              <input
                type="radio"
                name="prepare-structure"
                :checked="selectedStructureId === entry.structure.id"
                @change="selectStructure(entry.structure.id)"
              />
              <span class="prepare-option__name" data-testid="prepare-option-name">
                {{ entry.targetName }} / {{ entry.proteinName }} · {{ entry.structure.id.slice(0, 8) }}
              </span>
            </label>
            <div class="prepare-option__meta">
              <span data-testid="prepare-option-source">
                {{ t('targets.prepare.source') }}：{{ formatSourceType(entry.structure.source_type) }}
              </span>
              <span data-testid="prepare-option-version">
                {{ t('targets.prepare.version') }}：{{ formatStructureVersion(entry.structure) }}
              </span>
              <span>
                {{ t('targets.prepare.createdAt') }}：{{ formatTargetDateTime(entry.structure.created_at) }}
              </span>
              <span class="prepare-option__id">
                {{ t('targets.prepare.structureId') }}：<code>{{ entry.structure.id }}</code>
              </span>
            </div>
            <StructurePreparationStatus
              :state="states[entry.structure.id]"
              :loading="Boolean(loadingIds[entry.structure.id])"
              :project-id="projectId"
              :structure-id="entry.structure.id"
              @recheck="handleRecheck(entry.structure)"
            />
          </li>
        </ul>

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
  import StructurePreparationStatus from '@/components/targets/StructurePreparationStatus.vue'
  import { getStructure } from '@/api/targets'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import {
    structurePreparationInjectionKey,
    useStructurePreparation
  } from '@/composables/useStructurePreparation'
  import { loadProjectStructureInventory } from '@/composables/useProjectStructures'
  import {
    formatSourceType,
    formatStructureVersion,
    formatTargetDateTime,
    resolveTargetErrorMessage
  } from '@/domain/targets/display'
  import {
    canSubmitPreparation,
    getPreparationBlocker,
    type StructurePreparationState
  } from '@/domain/targets/preparation'
  import { buildTargetImportPath } from '@/domain/targets/project-attribution'
  import type { ProjectStructureInventory } from '@/composables/useProjectStructures'
  import type { ProteinStructureDetail } from '@/types/targets'

  const props = defineProps<{ open: boolean; projectId: string }>()
  const emit = defineEmits<{
    (e: 'update:open', value: boolean): void
    (e: 'create-target'): void
  }>()

  const { t } = useI18n()
  const requests = useRequestSequence()
  const projectIdRef = toRef(props, 'projectId')
  const injectedPreparation = inject(structurePreparationInjectionKey, null)
  // 由列表页提供时共享同一份状态与提交令牌；独立挂载（测试/其它入口）时自建控制器。
  const ownedPreparation = injectedPreparation
    ? null
    : useStructurePreparation(projectIdRef)
  const activePreparation = injectedPreparation ?? ownedPreparation!
  const {
    states,
    loadingIds,
    submittingIds,
    resolve,
    resolveMany,
    submit
  } = activePreparation

  const inventory = ref<ProjectStructureInventory | null>(null)
  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const selectedStructureId = ref('')
  const selectError = ref('')
  const submitError = ref('')
  const recheckRequests = useRequestSequence()

  const selectedEntry = computed(() =>
    inventory.value?.entries.find(
      entry => entry.structure.id === selectedStructureId.value
    ) ?? null
  )
  const selectedState = computed<StructurePreparationState | undefined>(() =>
    selectedEntry.value ? states.value[selectedEntry.value.structure.id] : undefined
  )
  const selectedBlocker = computed(() => {
    const entry = selectedEntry.value
    return entry ? getPreparationBlocker(entry.structure) : null
  })
  const submitting = computed(() =>
    Object.values(submittingIds.value).some(Boolean)
  )

  const selectedLoading = computed(() =>
    selectedEntry.value
      ? Boolean(loadingIds.value[selectedEntry.value.structure.id])
      : false
  )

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
    const canSubmit = canSubmitPreparation(selectedState.value, selectedEntry.value.structure)
    return { disabled: !canSubmit }
  })

  const partialWarningText = computed(() => {
    const current = inventory.value
    if (!current) {
      return ''
    }
    const parts: string[] = []
    if (current.failedTargets.length > 0) {
      parts.push(
        t('targets.prepare.partialFailedTargets', {
          names: current.failedTargets.map(target => target.name).join('、')
        })
      )
    }
    if (current.failedProteinIds.length > 0) {
      parts.push(
        t('targets.prepare.partialFailedProteins', {
          count: current.failedProteinIds.length
        })
      )
    }
    if (parts.length === 0) {
      return ''
    }
    return `${t('targets.prepare.partialLoadWarning')} ${parts.join('；')}`
  })

  async function loadInventory(): Promise<void> {
    if (!props.projectId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    selectError.value = ''
    submitError.value = ''
    try {
      const result = await loadProjectStructureInventory(props.projectId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      inventory.value = result
      selectedStructureId.value =
        result.entries.length === 1 ? result.entries[0]!.structure.id : ''
      // 不重置共享控制器：清空会丢掉列表侧在途提交的状态与令牌，反而放过重复提交。
      void resolveMany(result.entries.map(entry => entry.structure))
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      inventory.value = null
      loadError.value = true
      loadErrorDetail.value = resolveTargetErrorMessage(cause, t('targets.prepare.loadFailed'))
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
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
    if (result.reason === 'busy' || result.reason === 'stale') {
      return
    }
    if (result.reason === 'submit_uncertain') {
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

  .prepare-select-label {
    margin: @spacing-md 0 @spacing-xs;
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .prepare-options {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 50vh;
    overflow-y: auto;
  }

  .prepare-option {
    padding: @spacing-sm;
    margin-bottom: @spacing-xs;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    transition: border-color @transition-fast;

    &.is-selected {
      border-color: @primary-color;
      background: @accent-color-light;
    }
  }

  .prepare-option__main {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    cursor: pointer;
  }

  .prepare-option__name {
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .prepare-option__meta {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs @spacing-md;
    margin: @spacing-xs 0;
    color: @text-tertiary;
    font-size: @font-size-xs;

    code {
      font-family: @font-family-mono;
      word-break: break-all;
    }
  }

  .prepare-blocker {
    margin: @spacing-sm 0 0;
    color: @warning-color;
    font-size: @font-size-sm;
  }
</style>
