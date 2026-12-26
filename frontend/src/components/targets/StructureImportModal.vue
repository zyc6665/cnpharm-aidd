<template>
  <a-modal
    :open="open"
    :title="t('targets.detail.importTitle')"
    :confirm-loading="busy"
    :ok-text="okText"
    :cancel-text="t('common.cancel')"
    :mask-closable="false"
    @ok="handleSubmit"
    @cancel="handleCancel"
  >
    <p class="field-hint">{{ t('targets.detail.importHint') }}</p>
    <a-upload
      :file-list="fileList"
      accept=".pdb,.cif,.mmcif"
      :before-upload="() => false"
      :max-count="1"
      :disabled="uploadDisabled"
      @update:file-list="handleFileList"
    >
      <a-button :disabled="uploadDisabled" data-testid="structure-upload-button">
        {{ t('targets.detail.structureFileHint') }}
      </a-button>
    </a-upload>
    <p v-if="selectedFileName" class="field-hint" data-testid="structure-file-selected">
      {{ t('targets.detail.fileSelected', { name: selectedFileName }) }}
    </p>

    <template v-if="!flow.structureId">
      <a-checkbox
        :checked="prepareAfterImport"
        :disabled="busy"
        data-testid="structure-import-prepare"
        @update:checked="handlePrepareChecked"
      >
        {{ t('targets.detail.prepareAfterImport') }}
      </a-checkbox>
      <p class="field-hint">{{ t('targets.detail.prepareAfterImportHint') }}</p>
    </template>

    <ul class="import-steps" data-testid="import-steps">
      <li class="import-step" data-testid="import-upload-step">
        <span class="import-step__label">{{ t('targets.detail.importStepUpload') }}</span>
        <span
          class="import-step__status"
          :class="`is-${flow.uploadStatus}`"
          :data-status="flow.uploadStatus"
          data-testid="import-upload-status"
        >
          {{ stepStatusText(flow.uploadStatus) }}
        </span>
        <span v-if="flow.uploadError" class="import-step__error" data-testid="import-upload-error">
          {{ flow.uploadError }}
        </span>
      </li>

      <li class="import-step" data-testid="import-import-step">
        <span class="import-step__label">{{ t('targets.detail.importStepImport') }}</span>
        <span
          class="import-step__status"
          :class="`is-${flow.importStatus}`"
          :data-status="flow.importStatus"
          data-testid="import-import-status"
        >
          {{ stepStatusText(flow.importStatus) }}
        </span>
        <span v-if="flow.importError" class="import-step__error" data-testid="import-import-error">
          {{ flow.importError }}
        </span>
        <div v-if="flow.structureId" class="import-structure" data-testid="import-structure-identity">
          <span>{{ t('targets.detail.importStructureIdLabel') }}：</span>
          <code data-testid="import-structure-id">{{ flow.structureId }}</code>
          <router-link
            :to="buildStructureDetailPath(flow.structureId, projectId)"
            data-testid="import-structure-link"
          >
            {{ t('targets.detail.viewStructure') }}
          </router-link>
        </div>
      </li>

      <li v-if="showPrepareStep" class="import-step" data-testid="import-prepare-step">
        <span class="import-step__label">{{ t('targets.detail.importStepPrepare') }}</span>
        <span
          class="import-step__status"
          :class="`is-${flow.prepareStatus}`"
          :data-status="flow.prepareStatus"
          data-testid="import-prepare-status"
        >
          {{ stepStatusText(flow.prepareStatus) }}
        </span>
        <span v-if="flow.prepareError" class="import-step__error" data-testid="import-prepare-error">
          {{ flow.prepareError }}
        </span>
        <p
          v-if="flow.structureId && flow.prepareRequested && flow.prepareStatus === 'failure'"
          class="field-hint"
          data-testid="import-retry-hint"
        >
          {{ t('targets.detail.importRetryPrepareHint') }}
        </p>
      </li>
    </ul>
  </a-modal>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { message } from 'ant-design-vue'
  import type { UploadFile } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import { importStructure, prepareStructure } from '@/api/targets'
  import { uploadFile } from '@/api/files'
  import { buildStructureDetailPath } from '@/domain/targets/project-attribution'
  import {
    clearImportFile,
    createImportFlowState,
    importConfirmLabelKey,
    isImportLocked,
    markImportFailure,
    markImportSuccess,
    markImportUploadFailure,
    markImportUploadSuccess,
    markPrepareFailure,
    markPrepareSuccess,
    nextImportStep,
    selectImportFile,
    type ImportStepStatus,
    type StructureImportFlowState
  } from '@/domain/targets/import-flow'
  import { resolveTargetErrorMessage } from '@/domain/targets/display'
  import type { ProteinStructureDetail } from '@/types/targets'

  const props = defineProps<{
    open: boolean
    proteinId: string
    projectId: string
  }>()

  const emit = defineEmits<{
    (e: 'update:open', value: boolean): void
    (e: 'imported', structure: ProteinStructureDetail): void
    (e: 'completed', structureId: string): void
  }>()

  const { t } = useI18n()

  const flow = ref<StructureImportFlowState>(createImportFlowState())
  const fileList = ref<UploadFile[]>([])
  const prepareAfterImport = ref(true)
  const busy = ref(false)

  const selectedFileName = computed(() => {
    const file = fileList.value[0]
    return file?.name ? String(file.name) : ''
  })

  const uploadDisabled = computed(() => busy.value || isImportLocked(flow.value))

  const showPrepareStep = computed(
    () =>
      flow.value.prepareRequested ||
      flow.value.prepareStatus !== 'idle' ||
      (!isImportLocked(flow.value) && prepareAfterImport.value)
  )

  const okText = computed(() =>
    t(importConfirmLabelKey(flow.value, prepareAfterImport.value))
  )

  watch(
    () => props.open,
    open => {
      if (!open) {
        return
      }
      flow.value = createImportFlowState()
      fileList.value = []
      prepareAfterImport.value = true
      busy.value = false
    },
    { immediate: true }
  )

  function stepStatusText(status: ImportStepStatus): string {
    if (status === 'success') {
      return t('targets.detail.importStepSuccess')
    }
    if (status === 'failure') {
      return t('targets.detail.importStepFailure')
    }
    return t('targets.detail.importStepIdle')
  }

  // 每次新选中的文件对象给唯一令牌：同名/同大小/同修改时间的另一个文件也必须视为新选择，
  // 不能复用上一份上传结果（避免把旧文件内容当作新文件导入）。
  let fileSelectionSequence = 0
  const fileSelectionTokens = new WeakMap<UploadFile, string>()

  function fileSelectionToken(file: UploadFile | undefined): string {
    if (!file) {
      return ''
    }
    const existing = fileSelectionTokens.get(file)
    if (existing) {
      return existing
    }
    fileSelectionSequence += 1
    const token = `selection-${fileSelectionSequence}`
    fileSelectionTokens.set(file, token)
    return token
  }

  function handleFileList(files: UploadFile[]): void {
    if (isImportLocked(flow.value)) {
      return
    }
    const nextFiles = files.slice(-1)
    fileList.value = nextFiles
    if (nextFiles.length === 0) {
      flow.value = clearImportFile(flow.value, '')
      return
    }
    flow.value = selectImportFile(flow.value, fileSelectionToken(nextFiles[0]))
  }

  function handlePrepareChecked(value: boolean): void {
    if (isImportLocked(flow.value)) {
      return
    }
    prepareAfterImport.value = Boolean(value)
  }

  function handleCancel(): void {
    if (busy.value) {
      return
    }
    emit('update:open', false)
  }

  /**
   * 从当前未完成的那一步往后推进。失败即停，保持已完成的步骤状态；
   * 因此再次提交只会重跑失败的那一步（导入成功后只补发一次准备请求）。
   */
  async function runFlow(): Promise<void> {
    let step = nextImportStep(flow.value)

    if (step === 'upload') {
      const origin = fileList.value[0]?.originFileObj
      if (!origin) {
        flow.value = markImportUploadFailure(
          flow.value,
          t('targets.detail.importFileRequired')
        )
        return
      }
      try {
        const uploaded = await uploadFile(origin as File)
        flow.value = markImportUploadSuccess(flow.value, uploaded.data.id)
      } catch (cause) {
        flow.value = markImportUploadFailure(
          flow.value,
          resolveTargetErrorMessage(cause, t('targets.detail.uploadFailed'))
        )
        return
      }
      step = nextImportStep(flow.value)
    }

    if (step === 'import') {
      try {
        const imported = await importStructure(props.proteinId, {
          file_id: flow.value.uploadedFileId as string
        })
        flow.value = markImportSuccess(
          flow.value,
          imported.data.id,
          prepareAfterImport.value
        )
        emit('imported', imported.data)
      } catch (cause) {
        flow.value = markImportFailure(
          flow.value,
          resolveTargetErrorMessage(cause, t('targets.detail.importFailed'))
        )
        return
      }
      step = nextImportStep(flow.value)
    }

    if (step === 'prepare') {
      try {
        const prepared = await prepareStructure(flow.value.structureId as string, {})
        flow.value = markPrepareSuccess(flow.value, prepared.data.task_id)
      } catch (cause) {
        flow.value = markPrepareFailure(
          flow.value,
          resolveTargetErrorMessage(cause, t('targets.structure.prepareFailed'))
        )
        return
      }
      step = nextImportStep(flow.value)
    }

    if (step === 'done' && flow.value.structureId) {
      message.success(
        flow.value.prepareRequested
          ? t('targets.detail.importAndPrepareSuccess')
          : t('targets.detail.importSuccess')
      )
      emit('completed', flow.value.structureId)
      emit('update:open', false)
    }
  }

  async function handleSubmit(): Promise<void> {
    if (busy.value) {
      return
    }
    busy.value = true
    try {
      await runFlow()
    } finally {
      busy.value = false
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

  .import-steps {
    margin: @spacing-md 0 0;
    padding: 0;
    list-style: none;
  }

  .import-step {
    padding: @spacing-xs 0;
    border-bottom: 1px dashed @border-color;
    font-size: @font-size-sm;
  }

  .import-step__label {
    margin-right: @spacing-sm;
    color: @text-primary;
    font-weight: @font-weight-medium;
  }

  .import-step__status {
    color: @text-tertiary;

    &.is-success {
      color: @success-color;
    }

    &.is-failure {
      color: @error-color;
    }
  }

  .import-step__error {
    display: block;
    margin-top: 2px;
    color: @error-color;
    font-size: @font-size-xs;
    word-break: break-word;
  }

  .import-structure {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
    margin-top: 2px;
    color: @text-secondary;
    font-size: @font-size-xs;

    code {
      font-family: @font-family-mono;
      word-break: break-all;
    }

    a {
      color: @accent-color;
    }
  }
</style>
