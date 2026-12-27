import { describe, expect, it } from 'vitest'
import {
  clearImportFile,
  createImportFlowState,
  importConfirmLabelKey,
  markImportFailure,
  markImportSuccess,
  markImportUploadFailure,
  markImportUploadSuccess,
  markPrepareFailure,
  markPrepareSuccess,
  nextImportStep,
  selectImportFile
} from './import-flow'

describe('结构导入三段式状态机 (U14)', () => {
  it('正常路径按 上传 → 导入 → 准备 → 完成 推进', () => {
    let state = createImportFlowState('file-a')
    expect(nextImportStep(state)).toBe('upload')

    state = markImportUploadSuccess(state, 'file-id-1')
    expect(nextImportStep(state)).toBe('import')
    expect(importConfirmLabelKey(state, true)).toBe('targets.detail.importAndPrepare')
    expect(importConfirmLabelKey(state, false)).toBe('targets.detail.importStructure')

    state = markImportSuccess(state, 'structure-1', true)
    expect(nextImportStep(state)).toBe('prepare')
    expect(importConfirmLabelKey(state, true)).toBe('targets.detail.retryPrepare')

    state = markPrepareSuccess(state, 'task-1')
    expect(nextImportStep(state)).toBe('done')
    expect(state.prepareTaskId).toBe('task-1')
  })

  it('导入成功但准备失败：后续步骤只剩 prepare，结构标识保留', () => {
    let state = createImportFlowState('file-a')
    state = markImportUploadSuccess(state, 'file-id-1')
    state = markImportSuccess(state, 'structure-1', true)
    state = markPrepareFailure(state, '准备失败原因')

    expect(state.structureId).toBe('structure-1')
    expect(state.uploadedFileId).toBe('file-id-1')
    expect(state.prepareStatus).toBe('failure')
    expect(nextImportStep(state)).toBe('prepare')
    expect(importConfirmLabelKey(state, true)).toBe('targets.detail.retryPrepare')
  })

  it('导入失败：保留已上传的 file_id，下次只重试导入', () => {
    let state = createImportFlowState('file-a')
    state = markImportUploadSuccess(state, 'file-id-1')
    state = markImportFailure(state, '导入失败')
    expect(state.uploadedFileId).toBe('file-id-1')
    expect(state.structureId).toBeNull()
    expect(nextImportStep(state)).toBe('import')
  })

  it('上传失败：清空已上传 id，下次重试上传', () => {
    let state = createImportFlowState('file-a')
    state = markImportUploadFailure(state, '上传失败')
    expect(state.uploadedFileId).toBeNull()
    expect(nextImportStep(state)).toBe('upload')
  })

  it('不勾选准备时导入成功即完成，不进入准备', () => {
    let state = createImportFlowState('file-a')
    state = markImportUploadSuccess(state, 'file-id-1')
    state = markImportSuccess(state, 'structure-1', false)
    expect(nextImportStep(state)).toBe('done')
    expect(state.prepareRequested).toBe(false)
  })

  it('导入成功后锁定文件；导入前换文件会重置进度', () => {
    let state = createImportFlowState('file-a')
    state = markImportUploadSuccess(state, 'file-id-1')
    expect(selectImportFile(state, 'file-a')).toBe(state)
    const changed = selectImportFile(state, 'file-b')
    expect(changed.uploadedFileId).toBeNull()
    expect(changed.fileKey).toBe('file-b')

    const imported = markImportSuccess(state, 'structure-1', true)
    expect(selectImportFile(imported, 'file-b')).toBe(imported)
    expect(clearImportFile(imported)).toBe(imported)
    expect(clearImportFile(state).fileKey).toBe('')
  })
})
