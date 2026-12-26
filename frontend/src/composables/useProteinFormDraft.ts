import { computed, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { UploadFile } from 'ant-design-vue'
import { useI18n } from 'vue-i18n'
import { createProtein } from '@/api/targets'
import { uploadFile } from '@/api/files'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import {
  MAX_PROTEIN_SEQUENCE_LENGTH,
  buildProteinCreatePayload,
  proteinSequenceLength,
  validateProteinForm
} from '@/domain/targets/target-form'
import type { ProteinDetail } from '@/types/targets'

type NameFieldError = '' | 'required'
type SequenceFieldError = '' | 'required' | 'exclusive' | 'too_long'

export interface ProteinFormSnapshot {
  name: string
  sequenceText: string
  fileList: UploadFile[]
  uploadedFileId: string
}

export interface CreateProteinOptions {
  snapshot?: ProteinFormSnapshot
  uploadFallback: string
  createFallback: string
}

export type CreateProteinResult =
  | { ok: true; protein: ProteinDetail }
  | { ok: false; message: string }

/**
 * 蛋白录入草稿（新增蛋白与靶点合并录入共用）：
 * 字段级校验、文本/文件二选一、100,000 序列上限、上传缓存与失败重试。
 */
export function useProteinFormDraft() {
  const { t } = useI18n()
  const name = ref('')
  const sequenceText = ref('')
  const uploadList = ref<UploadFile[]>([])
  const uploadedFileId = ref('')
  const fieldErrors = reactive<{ name: NameFieldError; sequence: SequenceFieldError }>({
    name: '',
    sequence: ''
  })
  const submitError = ref('')

  const sequenceConflict = computed(
    () => sequenceText.value.trim().length > 0 && uploadList.value.length > 0
  )

  const nameError: ComputedRef<string> = computed(() =>
    fieldErrors.name === 'required' ? t('targets.detail.nameRequired') : ''
  )

  const sequenceError: ComputedRef<string> = computed(() => {
    if (fieldErrors.sequence === 'exclusive' || sequenceConflict.value) {
      return t('targets.detail.sequenceExclusive')
    }
    if (fieldErrors.sequence === 'required') {
      return t('targets.detail.sequenceRequired')
    }
    if (fieldErrors.sequence === 'too_long') {
      return t('targets.detail.sequenceTooLong', { max: MAX_PROTEIN_SEQUENCE_LENGTH })
    }
    return ''
  })

  watch(name, value => {
    if (value.trim() && fieldErrors.name) {
      fieldErrors.name = ''
    }
  })

  watch(
    [sequenceText, sequenceConflict],
    () => {
      if (fieldErrors.sequence === 'exclusive' && !sequenceConflict.value) {
        fieldErrors.sequence = ''
      }
      if (fieldErrors.sequence === 'required' && sequenceText.value.trim().length > 0) {
        fieldErrors.sequence = ''
      }
      if (
        fieldErrors.sequence === 'too_long' &&
        proteinSequenceLength(sequenceText.value) <= MAX_PROTEIN_SEQUENCE_LENGTH
      ) {
        fieldErrors.sequence = ''
      }
    }
  )

  watch(
    () => uploadList.value,
    files => {
      if (fieldErrors.sequence === 'required' && files.length > 0) {
        fieldErrors.sequence = ''
      }
      if (fieldErrors.sequence === 'too_long' && files.length > 0) {
        fieldErrors.sequence = ''
      }
      if (fieldErrors.sequence === 'exclusive' && (files.length === 0 || !sequenceText.value.trim())) {
        fieldErrors.sequence = ''
      }
    }
  )

  function reset(): void {
    name.value = ''
    sequenceText.value = ''
    uploadList.value = []
    uploadedFileId.value = ''
    fieldErrors.name = ''
    fieldErrors.sequence = ''
    submitError.value = ''
  }

  function handleFileList(files: UploadFile[]): void {
    uploadList.value = files
    // 换了文件就必须重新上传，旧的 file_id 不能复用。
    uploadedFileId.value = ''
  }

  function validate(): boolean {
    const errors = validateProteinForm({
      name: name.value,
      sequenceText: sequenceText.value,
      hasSequenceFile: uploadList.value.length > 0
    })
    fieldErrors.name = errors.name ?? ''
    fieldErrors.sequence = errors.sequence ?? ''
    return !errors.name && !errors.sequence
  }

  function captureSnapshot(): ProteinFormSnapshot {
    return {
      name: name.value,
      sequenceText: sequenceText.value,
      fileList: [...uploadList.value],
      uploadedFileId: uploadedFileId.value
    }
  }

  async function createProteinForTarget(
    targetId: string,
    options: CreateProteinOptions
  ): Promise<CreateProteinResult> {
    const draft = options.snapshot ?? captureSnapshot()
    let fileId = draft.uploadedFileId || undefined
    if (!draft.sequenceText.trim() && !fileId) {
      const originFile = draft.fileList[0]?.originFileObj
      if (!originFile) {
        return { ok: false, message: t('targets.detail.sequenceRequired') }
      }
      try {
        const uploaded = await uploadFile(originFile as File)
        fileId = uploaded.data.id
        // 上传成功后缓存 file_id：后续 createProtein 失败重试不再重复上传。
        uploadedFileId.value = fileId
      } catch (cause) {
        return {
          ok: false,
          message: resolveTargetErrorMessage(cause, options.uploadFallback)
        }
      }
    }

    try {
      const response = await createProtein(
        targetId,
        buildProteinCreatePayload({
          name: draft.name,
          sequenceText: draft.sequenceText,
          fileId
        })
      )
      return { ok: true, protein: response.data }
    } catch (cause) {
      return {
        ok: false,
        message: resolveTargetErrorMessage(cause, options.createFallback)
      }
    }
  }

  return {
    name: name as Ref<string>,
    sequenceText: sequenceText as Ref<string>,
    uploadList: uploadList as Ref<UploadFile[]>,
    uploadedFileId: uploadedFileId as Ref<string>,
    nameError,
    sequenceError,
    submitError,
    sequenceConflict,
    reset,
    handleFileList,
    validate,
    captureSnapshot,
    createProteinForTarget
  }
}
