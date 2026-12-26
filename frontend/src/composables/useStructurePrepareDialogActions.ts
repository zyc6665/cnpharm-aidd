import { computed, type Ref } from 'vue'
import { message } from 'ant-design-vue'
import { useI18n } from 'vue-i18n'
import type { ProjectStructureInventory } from '@/composables/useProjectStructures'
import type { StructurePreparationController } from '@/composables/useStructurePreparation'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import {
  canSubmitPreparation,
  getPreparationBlocker,
  type StructurePreparationState
} from '@/domain/targets/preparation'

interface PrepareDialogActionOptions {
  controller: StructurePreparationController
  inventory: Ref<ProjectStructureInventory | null>
  loading: Ref<boolean>
  loadError: Ref<boolean>
  selectedStructureId: Ref<string>
  selectError: Ref<string>
  submitError: Ref<string>
}

/** 结构准备弹窗的选择态、告警文案、确认按钮与提交动作。 */
export function useStructurePrepareDialogActions(options: PrepareDialogActionOptions) {
  const { t } = useI18n()
  const { states, loadingIds, submittingIds, submit } = options.controller

  const selectedEntry = computed(() =>
    options.inventory.value?.entries.find(
      entry => entry.structure.id === options.selectedStructureId.value
    ) ?? null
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
    selectedEntry.value
      ? Boolean(loadingIds.value[selectedEntry.value.structure.id])
      : false
  )
  const hasFailures = computed(() => {
    const current = options.inventory.value
    return Boolean(
      current &&
        (current.failedTargets.length > 0 || current.failedProteins.length > 0)
    )
  })
  const trueEmptyProject = computed(() => {
    const current = options.inventory.value
    return Boolean(
      current &&
        current.complete &&
        current.importableProteins.length === 0 &&
        current.targetsWithoutProteins.length === 0
    )
  })
  const coverageText = computed(() => {
    const current = options.inventory.value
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
  const partialWarningText = computed(() => {
    const current = options.inventory.value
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
        t('targets.prepare.partialFailedProteins', {
          count: current.failedProteins.length
        })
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
    if (submitting.value || options.loading.value || options.loadError.value) {
      return { disabled: true }
    }
    if (options.inventory.value && options.inventory.value.entries.length === 0) {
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
      options.selectError.value = t('targets.prepare.selectFirst')
      return
    }
    if (selectedBlocker.value) {
      options.selectError.value = t('targets.prepare.missingFileHint')
      return
    }
    if (selectedLoading.value) {
      options.selectError.value = t('targets.prepare.status.loading')
      return
    }
    if (!canSubmitPreparation(selectedState.value, entry.structure)) {
      options.selectError.value = blockReasonText(selectedState.value)
      return
    }
    options.selectError.value = ''
    options.submitError.value = ''
    const result = await submit(entry.structure)
    if (result.ok) {
      message.success(t('targets.prepare.submitted'))
      return
    }
    if (result.reason === 'submit_failed') {
      options.submitError.value = resolveTargetErrorMessage(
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
      options.selectError.value = blockReasonText(latestState)
    } else if (result.reason === 'already_ready') {
      options.selectError.value = t('targets.prepare.hint.ready')
    } else if (result.reason === 'missing_structure_file') {
      options.selectError.value = t('targets.prepare.missingFileHint')
    }
  }

  return {
    selectedEntry,
    selectedState,
    selectedBlocker,
    submitting,
    selectedLoading,
    hasFailures,
    trueEmptyProject,
    coverageText,
    incompleteReasonText,
    partialWarningText,
    okText,
    okButtonProps,
    handleSubmit
  }
}
