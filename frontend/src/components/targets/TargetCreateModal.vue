<template>
  <a-modal
    :open="open"
    :title="modalTitle"
    :confirm-loading="submitting"
    :ok-text="okText"
    :cancel-text="t('common.cancel')"
    :mask-closable="false"
    :style="{ top: '24px' }"
    :body-style="modalBodyStyle"
    wrap-class-name="target-create-modal"
    @ok="handleSubmit"
    @cancel="handleCancel"
  >
    <a-alert
      v-if="createdTarget"
      class="target-created-notice"
      type="info"
      show-icon
      data-testid="target-created-notice"
      :message="t('targets.list.targetCreatedNotice', { name: createdTarget.name })"
    />
    <a-alert
      v-if="submitError"
      class="target-submit-error"
      type="error"
      show-icon
      data-testid="target-create-error"
      :message="submitError"
    />

    <a-form layout="vertical" class="target-create-form" @submit.prevent="handleSubmit">
      <a-form-item
        :label="t('targets.list.name')"
        required
        :validate-status="targetNameError ? 'error' : undefined"
        :help="targetNameError || undefined"
        data-testid="target-name-item"
      >
        <a-input
          v-model:value="targetName"
          :placeholder="t('targets.list.namePlaceholder')"
          :disabled="Boolean(createdTarget)"
          data-testid="target-name-input"
          allow-clear
        />
      </a-form-item>

      <p class="fixed-type" data-testid="target-type-fixed">{{ t('targets.list.targetTypeFixed') }}</p>

      <div class="optional-toggle-row">
        <a-button type="link" size="small" data-testid="toggle-optional-fields" @click="optionalOpen = !optionalOpen">
          {{ optionalOpen ? t('targets.list.hideOptionalFields') : t('targets.list.showOptionalFields') }}
        </a-button>
      </div>

      <template v-if="optionalOpen">
        <a-form-item :label="t('targets.list.uniprot')">
          <a-input
            v-model:value="uniprotId"
            placeholder="P00533"
            :disabled="Boolean(createdTarget)"
            data-testid="target-uniprot-input"
            allow-clear
          />
        </a-form-item>
        <a-form-item :label="t('targets.list.gene')">
          <a-input
            v-model:value="geneName"
            placeholder="EGFR"
            :disabled="Boolean(createdTarget)"
            data-testid="target-gene-input"
            allow-clear
          />
        </a-form-item>
        <a-form-item :label="t('targets.list.description')">
          <a-textarea
            v-model:value="description"
            :placeholder="t('targets.list.descriptionPlaceholder')"
            :rows="3"
            :disabled="Boolean(createdTarget)"
            data-testid="target-description-input"
          />
        </a-form-item>
      </template>

      <a-form-item>
        <a-checkbox
          :checked="includeProtein"
          :disabled="Boolean(createdTarget)"
          data-testid="include-first-protein"
          @update:checked="handleIncludeProteinChange"
        >
          {{ t('targets.list.includeFirstProtein') }}
        </a-checkbox>
      </a-form-item>

      <section v-if="includeProtein" class="first-protein-section" data-testid="first-protein-section">
        <h4 class="first-protein-title">{{ t('targets.detail.addProtein') }}</h4>
        <ProteinFormFields
          v-model:name="proteinName"
          v-model:sequence-text="sequenceText"
          :file-list="sequenceFiles"
          :name-error="proteinNameError"
          :sequence-error="sequenceError"
          :disabled="submitting"
          @update:file-list="handleSequenceFiles"
        />
      </section>
    </a-form>
  </a-modal>
</template>

<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import type { UploadFile } from 'ant-design-vue'
  import ProteinFormFields from '@/components/targets/ProteinFormFields.vue'
  import { createProtein, createTarget } from '@/api/targets'
  import { uploadFile } from '@/api/files'
  import { resolveTargetErrorMessage } from '@/domain/targets/display'
  import {
    buildProteinCreatePayload,
    buildTargetCreatePayload,
    hasTargetCreateErrors,
    validateTargetCreateForm
  } from '@/domain/targets/target-form'
  import type { ProteinDetail, TargetSummary } from '@/types/targets'

  const props = withDefaults(
    defineProps<{
      open: boolean
      projectId: string
      /** 从 `?create=with-protein` 或「创建并添加靶点」入口进入：直接展开首条蛋白。 */
      prefillProtein?: boolean
    }>(),
    { prefillProtein: false }
  )

  const emit = defineEmits<{
    (e: 'update:open', value: boolean): void
    (e: 'target-created', target: TargetSummary): void
    (e: 'created', target: TargetSummary, protein?: ProteinDetail): void
  }>()

  const { t } = useI18n()

  const targetName = ref('')
  const uniprotId = ref('')
  const geneName = ref('')
  const description = ref('')
  const optionalOpen = ref(false)
  const includeProtein = ref(false)
  const proteinName = ref('')
  const sequenceText = ref('')
  const sequenceFiles = ref<UploadFile[]>([])
  const uploadedFileId = ref('')
  const createdTarget = ref<TargetSummary | null>(null)
  const submitting = ref(false)
  const submitError = ref('')
  const fieldErrors = reactive<{
    targetName: '' | 'required'
    proteinName: '' | 'required'
    sequence: '' | 'required' | 'exclusive'
  }>({ targetName: '', proteinName: '', sequence: '' })

  const modalTitle = computed(() =>
    includeProtein.value
      ? t('targets.list.createAndAddProteinTitle')
      : t('targets.list.createTitle')
  )

  /** 固定弹窗顶部并让正文在视口内滚动，保证失败提示与底部重试/取消按钮始终可见。 */
  const modalBodyStyle = {
    maxHeight: 'calc(100vh - 190px)',
    overflowY: 'auto' as const,
    overscrollBehavior: 'contain' as const
  }

  const okText = computed(() => {
    if (createdTarget.value && includeProtein.value) {
      return t('targets.detail.retrySaveProtein')
    }
    if (includeProtein.value) {
      return t('targets.list.createAndAddProtein')
    }
    return t('targets.list.createTargetOnly')
  })

  const hasSequenceFile = computed(() => sequenceFiles.value.length > 0)

  const sequenceConflict = computed(
    () =>
      includeProtein.value &&
      sequenceText.value.trim().length > 0 &&
      hasSequenceFile.value
  )

  const targetNameError = computed(() =>
    fieldErrors.targetName === 'required' ? t('targets.list.nameRequired') : ''
  )
  const proteinNameError = computed(() =>
    fieldErrors.proteinName === 'required' ? t('targets.detail.nameRequired') : ''
  )
  const sequenceError = computed(() => {
    if (!includeProtein.value) {
      return ''
    }
    if (fieldErrors.sequence === 'exclusive' || sequenceConflict.value) {
      return t('targets.detail.sequenceExclusive')
    }
    if (fieldErrors.sequence === 'required') {
      return t('targets.detail.sequenceRequired')
    }
    return ''
  })

  watch(
    () => props.open,
    open => {
      if (!open) {
        return
      }
      targetName.value = ''
      uniprotId.value = ''
      geneName.value = ''
      description.value = ''
      optionalOpen.value = false
      includeProtein.value = props.prefillProtein
      proteinName.value = ''
      sequenceText.value = ''
      sequenceFiles.value = []
      uploadedFileId.value = ''
      createdTarget.value = null
      submitting.value = false
      submitError.value = ''
      fieldErrors.targetName = ''
      fieldErrors.proteinName = ''
      fieldErrors.sequence = ''
    },
    { immediate: true }
  )

  watch(targetName, value => {
    if (value.trim() && fieldErrors.targetName) {
      fieldErrors.targetName = ''
    }
  })

  watch(proteinName, value => {
    if (value.trim() && fieldErrors.proteinName) {
      fieldErrors.proteinName = ''
    }
  })

  watch([sequenceText, sequenceConflict], () => {
    if (fieldErrors.sequence === 'exclusive' && !sequenceConflict.value) {
      fieldErrors.sequence = ''
    }
    if (
      fieldErrors.sequence === 'required' &&
      (sequenceText.value.trim().length > 0 || hasSequenceFile.value)
    ) {
      fieldErrors.sequence = ''
    }
  })

  function handleIncludeProteinChange(value: boolean): void {
    if (createdTarget.value) {
      return
    }
    includeProtein.value = Boolean(value)
    if (!includeProtein.value) {
      fieldErrors.proteinName = ''
      fieldErrors.sequence = ''
    }
  }

  function handleSequenceFiles(files: UploadFile[]): void {
    sequenceFiles.value = files
    // 换了文件就必须重新上传；旧的 file_id 不能复用。
    uploadedFileId.value = ''
  }

  function handleCancel(): void {
    if (submitting.value) {
      return
    }
    emit('update:open', false)
  }

  async function createProteinForTarget(targetId: string): Promise<ProteinDetail> {
    let fileId = uploadedFileId.value || undefined
    if (!sequenceText.value.trim() && !fileId) {
      const originFile = sequenceFiles.value[0]?.originFileObj
      if (!originFile) {
        throw new Error(t('targets.detail.sequenceRequired'))
      }
      try {
        const uploaded = await uploadFile(originFile as File)
        fileId = uploaded.data.id
        // 上传成功后缓存 file_id：后续 createProtein 失败重试不再重复上传。
        uploadedFileId.value = fileId
      } catch (cause) {
        throw new Error(resolveTargetErrorMessage(cause, t('targets.detail.uploadFailed')))
      }
    }

    const payload = buildProteinCreatePayload({
      name: proteinName.value,
      sequenceText: sequenceText.value,
      fileId
    })
    const response = await createProtein(targetId, payload)
    return response.data
  }

  function finish(target: TargetSummary, protein?: ProteinDetail): void {
    emit('created', target, protein)
    emit('update:open', false)
  }

  async function handleSubmit(): Promise<void> {
    if (submitting.value) {
      return
    }

    const validation = validateTargetCreateForm({
      targetName: targetName.value,
      includeProtein: includeProtein.value,
      proteinName: proteinName.value,
      sequenceText: sequenceText.value,
      hasSequenceFile: hasSequenceFile.value
    })
    fieldErrors.targetName = validation.targetName ?? ''
    fieldErrors.proteinName = validation.proteinName ?? ''
    fieldErrors.sequence = validation.sequence ?? ''
    if (hasTargetCreateErrors(validation)) {
      return
    }

    submitting.value = true
    submitError.value = ''
    let stage: 'target' | 'protein' = 'target'
    try {
      let target = createdTarget.value
      if (!target) {
        const targetResponse = await createTarget(
          props.projectId,
          buildTargetCreatePayload({
            name: targetName.value,
            uniprotId: uniprotId.value,
            geneName: geneName.value,
            description: description.value
          })
        )
        target = targetResponse.data
        createdTarget.value = target
        // 靶点一旦创建就必须让父级知道：即使蛋白后续失败/取消，列表也要能刷新到这条靶点。
        emit('target-created', target)
      }

      if (!includeProtein.value) {
        finish(target)
        return
      }

      stage = 'protein'
      const protein = await createProteinForTarget(target.id)
      finish(target, protein)
    } catch (cause) {
      submitError.value =
        stage === 'target'
          ? resolveTargetErrorMessage(cause, t('targets.list.createFailed'))
          : resolveTargetErrorMessage(cause, t('targets.list.proteinSaveFailed'))
    } finally {
      submitting.value = false
    }
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .target-create-form {
    padding-top: @spacing-sm;
  }

  .target-created-notice,
  .target-submit-error {
    margin-bottom: @spacing-sm;
  }

  .fixed-type {
    margin: 0 0 @spacing-sm;
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .optional-toggle-row {
    margin-bottom: @spacing-xs;
  }

  .first-protein-section {
    margin-top: @spacing-sm;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color;
  }

  .first-protein-title {
    margin: 0 0 @spacing-sm;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }
</style>
