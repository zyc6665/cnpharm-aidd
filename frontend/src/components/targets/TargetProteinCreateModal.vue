<template>
  <a-modal
    :open="open"
    :title="t('targets.detail.addProteinTitle')"
    :confirm-loading="saving"
    :ok-text="t('common.save')"
    :cancel-text="t('common.cancel')"
    @ok="handleSubmit"
    @cancel="handleCancel"
  >
    <a-alert
      v-if="draftError"
      class="form-alert"
      type="error"
      show-icon
      data-testid="protein-submit-error"
      :message="draftError"
    />
    <ProteinFormFields
      v-model:name="draftName"
      v-model:sequence-text="draftSequence"
      :file-list="draftFiles"
      :name-error="draftNameError"
      :sequence-error="draftSequenceError"
      :disabled="saving"
      @update:file-list="handleFiles"
    />
  </a-modal>
</template>

<script setup lang="ts">
  import { ref, watch } from 'vue'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import ProteinFormFields from '@/components/targets/ProteinFormFields.vue'
  import { useProteinFormDraft } from '@/composables/useProteinFormDraft'
  import type { ProteinDetail } from '@/types/targets'

  const props = defineProps<{ open: boolean; targetId: string }>()
  const emit = defineEmits<{
    (e: 'update:open', value: boolean): void
    (e: 'saved', protein: ProteinDetail): void
  }>()

  const { t } = useI18n()
  const saving = ref(false)
  const {
    name: draftName,
    sequenceText: draftSequence,
    uploadList: draftFiles,
    nameError: draftNameError,
    sequenceError: draftSequenceError,
    submitError: draftError,
    reset: resetDraft,
    handleFileList: handleFiles,
    validate: validateDraft,
    captureSnapshot,
    createProteinForTarget
  } = useProteinFormDraft()

  watch(
    () => props.open,
    open => {
      if (open) {
        saving.value = false
        resetDraft()
      }
    },
    { immediate: true }
  )

  function handleCancel(): void {
    if (saving.value) {
      return
    }
    emit('update:open', false)
  }

  async function handleSubmit(): Promise<void> {
    if (saving.value) {
      return
    }
    if (!validateDraft()) {
      return
    }
    const snapshot = captureSnapshot()
    saving.value = true
    draftError.value = ''
    try {
      const result = await createProteinForTarget(props.targetId, {
        snapshot,
        uploadFallback: t('targets.detail.uploadFailed'),
        createFallback: t('targets.detail.addFailed')
      })
      if (!result.ok) {
        draftError.value = result.message
        return
      }
      message.success(t('targets.detail.addSuccess'))
      emit('saved', result.protein)
      emit('update:open', false)
    } finally {
      saving.value = false
    }
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .form-alert {
    margin-bottom: @spacing-sm;
  }
</style>
