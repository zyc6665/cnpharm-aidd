import { computed, nextTick, reactive, ref, unref, type Ref } from 'vue'
import type { UploadFile } from 'ant-design-vue'
import type { TypedArtifact } from '@/types/artifacts'
import type { ArtifactFile, FileUploadResponse, SchemaProperty, Tool } from '@/types/models'
import { replaceRecord } from '@/utils/record-state'
import {
  buildToolRunFormState,
  getSdfConversionStatusText,
  hasConcreteStandardInputUploadSelection,
  resolveStandardInputRunState,
  resolveToolRunInputSurface,
  shouldShowSdfToPdbConverter,
} from '@/domain/tools'

type MaybeRef<T> = T | Ref<T>

export interface ToolDetailRunFormOptions {
  tool: MaybeRef<Tool | null | undefined>
  isAuthenticated: MaybeRef<boolean>
  sdfConversion?: {
    convert: (file: File) => Promise<FileUploadResponse>
    getErrorMessage: (error: unknown) => string
    clearFieldValidation?: (key: string) => void
    revalidateField?: (key: string) => void | Promise<void>
    onInvalidFile?: () => void
    onSuccess?: () => void
  }
}

export function useToolDetailRunForm(options: ToolDetailRunFormOptions) {
  const taskName = ref('')
  const formState = reactive<Record<string, unknown>>({})
  const fileList = reactive<Record<string, UploadFile[]>>({})
  const selectedArtifacts = reactive<Record<string, ArtifactFile | undefined>>({})
  const selectedStandardArtifacts = reactive<Record<string, TypedArtifact | undefined>>({})
  const selectedStandardVersionIds = reactive<Record<string, string | undefined>>({})
  const standardInputFileList = reactive<Record<string, UploadFile[]>>({})
  const exampleFiles = reactive<Record<string, FileUploadResponse | undefined>>({})
  const convertedFiles = reactive<Record<string, FileUploadResponse | undefined>>({})
  const sdfConversionLoading = reactive<Record<string, boolean>>({})
  const sdfConversionErrors = reactive<Record<string, string | undefined>>({})

  const inputSurface = computed(() => resolveToolRunInputSurface(unref(options.tool)))
  const flattenedSchema = computed(() => inputSurface.value.flattenedSchema)
  const standardInputSlots = computed(() => inputSurface.value.standardInputSlots)
  const standardInputFileFieldBindings = computed(
    () => inputSurface.value.standardInputFileFieldBindings
  )
  const showStandardArtifactInputs = computed(() => inputSurface.value.showStandardArtifactInputs)
  const standardInputRunState = computed(() => {
    return resolveStandardInputRunState({
      slots: standardInputSlots.value,
      fileFieldBindings: standardInputFileFieldBindings.value,
      selectedArtifacts,
      selectedStandardArtifacts,
      selectedStandardVersionIds,
      hasUpload: (slotName, context) => {
        if (context.usesConcreteStandardInputFields) {
          return hasConcreteStandardInputUploadSelection({
            slotName,
            fileFieldBindings: standardInputFileFieldBindings.value,
            fileList,
            selectedArtifacts,
            exampleFiles,
            convertedFiles,
          })
        }

        return Boolean(standardInputFileList[slotName]?.length)
      },
    })
  })
  const standardInputBindings = computed(() => standardInputRunState.value.inputBindings)
  const missingRequiredStandardSlots = computed(() => standardInputRunState.value.missingRequiredSlots)
  const canSubmit = computed(() => {
    if (!unref(options.isAuthenticated)) {
      return false
    }
    if (Object.values(sdfConversionLoading).some(Boolean)) {
      return false
    }
    return missingRequiredStandardSlots.value.length === 0
  })

  function initializeFromSurface() {
    const state = buildToolRunFormState({
      flattenedSchema: flattenedSchema.value,
      standardInputSlots: standardInputSlots.value,
    })
    replaceRecord(formState, state.formState)
    replaceRecord(fileList, state.fileList)
    replaceRecord(selectedArtifacts, state.selectedArtifacts)
    replaceRecord(exampleFiles, state.exampleFiles)
    replaceRecord(convertedFiles, state.convertedFiles)
    replaceRecord(sdfConversionLoading, state.sdfConversionLoading)
    replaceRecord(sdfConversionErrors, state.sdfConversionErrors)
    replaceRecord(selectedStandardArtifacts, state.selectedStandardArtifacts)
    replaceRecord(selectedStandardVersionIds, {})
    replaceRecord(standardInputFileList, state.standardInputFileList)
  }

  function reset() {
    taskName.value = ''
    initializeFromSurface()
  }

  /** 切换项目时清空已选/已上传文件与产物，避免旧项目输入被带入新项目。 */
  function clearInputFiles() {
    replaceRecord(fileList, {})
    replaceRecord(selectedArtifacts, {})
    replaceRecord(selectedStandardArtifacts, {})
    replaceRecord(selectedStandardVersionIds, {})
    replaceRecord(standardInputFileList, {})
    replaceRecord(exampleFiles, {})
    replaceRecord(convertedFiles, {})
    replaceRecord(sdfConversionErrors, {})
    replaceRecord(sdfConversionLoading, {})
  }

  function selectStandardArtifact(
    slotName: string,
    versionId: string | undefined,
    projectArtifacts: readonly TypedArtifact[],
  ) {
    // 兼容历史非最新版本：既匹配 latest_version.id，也匹配 versions[] 中的任一版本 id。
    const matched = versionId
      ? projectArtifacts.find(
          artifact =>
            artifact.latest_version?.id === versionId ||
            Boolean(artifact.versions?.some(version => version.id === versionId)),
        )
      : undefined
    selectedStandardArtifacts[slotName] = matched
    selectedStandardVersionIds[slotName] = matched ? versionId : undefined
    if (matched) {
      standardInputFileList[slotName] = []
    }
  }

  function updateStandardInputFileList(slotName: string, files: UploadFile[]) {
    standardInputFileList[slotName] = files
    if (files.length > 0) {
      selectedStandardArtifacts[slotName] = undefined
      selectedStandardVersionIds[slotName] = undefined
    }
  }

  function handleFileListChange(key: string, files: UploadFile[]) {
    fileList[key] = files
    if (files.length > 0) {
      const uploadedFile = files[0]
      const rawFile = uploadedFile?.originFileObj as File | undefined
      const filename = rawFile?.name || uploadedFile?.name || ''
      if (showSdfToPdbConverter(key) && rawFile && filename.toLowerCase().endsWith('.sdf')) {
        fileList[key] = []
        formState[key] = undefined
        options.sdfConversion?.clearFieldValidation?.(key)
        void convertSdfToPdbField(key, rawFile)
        return
      }

      selectedArtifacts[key] = undefined
      exampleFiles[key] = undefined
      convertedFiles[key] = undefined
      sdfConversionErrors[key] = undefined
      formState[key] = uploadedFile?.uid ?? uploadedFile?.name
      options.sdfConversion?.clearFieldValidation?.(key)
      return
    }

    convertedFiles[key] = undefined
    sdfConversionErrors[key] = undefined
    formState[key] = undefined
  }

  function handleArtifactSelection(key: string, artifact: ArtifactFile | null) {
    selectedArtifacts[key] = artifact ?? undefined
    if (artifact) {
      fileList[key] = []
      exampleFiles[key] = undefined
      convertedFiles[key] = undefined
      sdfConversionErrors[key] = undefined
      formState[key] = artifact.id
      options.sdfConversion?.clearFieldValidation?.(key)
    } else {
      formState[key] = undefined
    }
  }

  function isFileFieldSatisfied(key: string, _prop?: SchemaProperty): boolean {
    return Boolean(
      sdfConversionLoading[key] ||
      formState[key] ||
      fileList[key]?.length ||
      selectedArtifacts[key] ||
      exampleFiles[key] ||
      convertedFiles[key]
    )
  }

  function clearExampleFile(key: string) {
    exampleFiles[key] = undefined
    formState[key] = undefined
  }

  function clearConvertedFile(key: string) {
    convertedFiles[key] = undefined
    fileList[key] = []
    formState[key] = undefined
    sdfConversionErrors[key] = undefined
    void nextTick().then(() => options.sdfConversion?.revalidateField?.(key))
  }

  function showSdfToPdbConverter(key: string) {
    return shouldShowSdfToPdbConverter(unref(options.tool)?.slug, key)
  }

  function sdfConversionStatusText(key: string) {
    return getSdfConversionStatusText({
      error: sdfConversionErrors[key],
      loading: sdfConversionLoading[key],
      convertedFilename: convertedFiles[key]?.filename,
    })
  }

  async function convertSdfToPdbField(key: string, file: File) {
    if (!file.name.toLowerCase().endsWith('.sdf')) {
      options.sdfConversion?.onInvalidFile?.()
      return
    }
    if (!options.sdfConversion) {
      return
    }

    sdfConversionLoading[key] = true
    sdfConversionErrors[key] = undefined
    options.sdfConversion.clearFieldValidation?.(key)
    try {
      const converted = await options.sdfConversion.convert(file)
      convertedFiles[key] = converted
      fileList[key] = [createConvertedUploadFile(converted)]
      selectedArtifacts[key] = undefined
      exampleFiles[key] = undefined
      formState[key] = converted.id
      await nextTick()
      options.sdfConversion.clearFieldValidation?.(key)
      options.sdfConversion.onSuccess?.()
    } catch (error) {
      convertedFiles[key] = undefined
      fileList[key] = []
      formState[key] = undefined
      sdfConversionErrors[key] = options.sdfConversion.getErrorMessage(error)
    } finally {
      sdfConversionLoading[key] = false
    }
  }

  function createSdfUploadBefore(key: string) {
    return (file: File) => {
      void convertSdfToPdbField(key, file)
      return false
    }
  }

  return {
    taskName,
    formState,
    fileList,
    selectedArtifacts,
    selectedStandardArtifacts,
    selectedStandardVersionIds,
    standardInputFileList,
    exampleFiles,
    convertedFiles,
    sdfConversionLoading,
    sdfConversionErrors,
    inputSurface,
    flattenedSchema,
    standardInputSlots,
    standardInputFileFieldBindings,
    showStandardArtifactInputs,
    standardInputBindings,
    missingRequiredStandardSlots,
    canSubmit,
    initializeFromSurface,
    reset,
    clearInputFiles,
    selectStandardArtifact,
    updateStandardInputFileList,
    handleFileListChange,
    handleArtifactSelection,
    isFileFieldSatisfied,
    clearExampleFile,
    clearConvertedFile,
    showSdfToPdbConverter,
    sdfConversionStatusText,
    convertSdfToPdbField,
    createSdfUploadBefore,
  }

}

function createConvertedUploadFile(file: FileUploadResponse): UploadFile {
  return {
    uid: `converted-${file.id}`,
    name: file.filename,
    status: 'done',
    url: `/api/v1/files/${file.id}/download`,
  }
}
