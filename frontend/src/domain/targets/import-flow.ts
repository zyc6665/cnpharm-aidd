/**
 * 结构导入的三段式状态机：上传 → 导入 → 准备。
 *
 * 目的（U14）：
 * 1. 每一步独立反馈，失败后重试只重跑失败的那一步；
 * 2. 导入成功后保留 structureId，之后重试只发一次准备请求，不再上传/导入；
 * 3. 准备按钮文案体现当前是否勾选“导入后准备”或处于“重试准备”。
 *
 * 全部函数保持纯函数，页面只负责调用 API 与替换状态，便于单测覆盖“请求次数”。
 */

export type ImportStepStatus = 'idle' | 'success' | 'failure'
export type ImportNextStep = 'upload' | 'import' | 'prepare' | 'done'

export interface StructureImportFlowState {
  /** 上传成功后得到的 file_id；导入失败重试时复用，不重复上传。 */
  uploadedFileId: string | null
  /** 当前文件指纹：换文件时清空已上传结果。 */
  fileKey: string
  /** 导入成功后保留的结构标识；一旦非空，上传与导入都不再发生。 */
  structureId: string | null
  /** 导入时捕获的“是否准备”意图，之后不可更改。 */
  prepareRequested: boolean
  prepareTaskId: string | null
  uploadStatus: ImportStepStatus
  importStatus: ImportStepStatus
  prepareStatus: ImportStepStatus
  uploadError: string
  importError: string
  prepareError: string
}

export function createImportFlowState(fileKey = ''): StructureImportFlowState {
  return {
    uploadedFileId: null,
    fileKey,
    structureId: null,
    prepareRequested: false,
    prepareTaskId: null,
    uploadStatus: 'idle',
    importStatus: 'idle',
    prepareStatus: 'idle',
    uploadError: '',
    importError: '',
    prepareError: ''
  }
}

/** 导入已成功时文件锁定；否则换文件重置上传/导入/准备进度。 */
export function selectImportFile(
  state: StructureImportFlowState,
  fileKey: string
): StructureImportFlowState {
  if (state.structureId) {
    return state
  }
  if (fileKey === state.fileKey && state.uploadStatus !== 'failure') {
    return state
  }
  return createImportFlowState(fileKey)
}

export function clearImportFile(state: StructureImportFlowState, fileKey = ''): StructureImportFlowState {
  if (state.structureId) {
    return state
  }
  return createImportFlowState(fileKey)
}

export function isImportLocked(state: StructureImportFlowState): boolean {
  return state.structureId !== null
}

export function nextImportStep(state: StructureImportFlowState): ImportNextStep {
  if (state.structureId) {
    if (state.prepareRequested && state.prepareStatus !== 'success') {
      return 'prepare'
    }
    return 'done'
  }
  if (!state.uploadedFileId) {
    return 'upload'
  }
  return 'import'
}

export function markImportUploadSuccess(
  state: StructureImportFlowState,
  fileId: string
): StructureImportFlowState {
  return {
    ...state,
    uploadedFileId: fileId,
    uploadStatus: 'success',
    uploadError: ''
  }
}

export function markImportUploadFailure(
  state: StructureImportFlowState,
  error: string
): StructureImportFlowState {
  return {
    ...state,
    uploadedFileId: null,
    uploadStatus: 'failure',
    uploadError: error
  }
}

export function markImportSuccess(
  state: StructureImportFlowState,
  structureId: string,
  prepareRequested: boolean
): StructureImportFlowState {
  return {
    ...state,
    structureId,
    importStatus: 'success',
    importError: '',
    prepareRequested
  }
}

export function markImportFailure(
  state: StructureImportFlowState,
  error: string
): StructureImportFlowState {
  return {
    ...state,
    importStatus: 'failure',
    importError: error
  }
}

export function markPrepareSuccess(
  state: StructureImportFlowState,
  taskId: string
): StructureImportFlowState {
  return {
    ...state,
    prepareStatus: 'success',
    prepareTaskId: taskId,
    prepareError: ''
  }
}

export function markPrepareFailure(
  state: StructureImportFlowState,
  error: string
): StructureImportFlowState {
  return {
    ...state,
    prepareStatus: 'failure',
    prepareError: error
  }
}

/**
 * 确认按钮文案键：
 * - 导入前随勾选变化（导入结构 / 导入并准备结构）；
 * - 导入成功且准备未完成时固定为“重试结构准备”。
 */
export function importConfirmLabelKey(
  state: StructureImportFlowState,
  prepareChecked: boolean
): string {
  if (state.structureId) {
    return 'targets.detail.retryPrepare'
  }
  return prepareChecked
    ? 'targets.detail.importAndPrepare'
    : 'targets.detail.importStructure'
}

export function importStepStatusOf(
  state: StructureImportFlowState,
  step: 'upload' | 'import' | 'prepare'
): ImportStepStatus {
  if (step === 'upload') {
    return state.uploadStatus
  }
  if (step === 'import') {
    return state.importStatus
  }
  return state.prepareStatus
}
