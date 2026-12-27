import { describe, expect, it } from 'vitest'
import {
  buildKnownPreparationTask,
  canSubmitPreparation,
  getPreparationBlocker,
  preparationTaskKeyword,
  resolvePreparationFailureReason,
  resolvePreparationState,
  selectLatestPreparationTask,
  structureHasPreparedArtifact,
  structureHasSourceFile,
  taskMatchesPreparationStructure,
  type PreparationTaskSnapshot
} from './preparation'

function structure(overrides: Record<string, unknown> = {}) {
  return {
    prepared_urn: null,
    prepared_file_id: null,
    structure_urn: 'file:file-structure',
    structure_file_id: 'file-structure',
    ...overrides
  }
}

function task(overrides: Partial<PreparationTaskSnapshot> = {}): PreparationTaskSnapshot {
  return {
    id: 'task-prepare-1',
    status: 'running',
    progress: 40,
    created_at: '2026-01-01T09:00:00',
    domain: { kind: 'structure_preparation', structure_id: 'structure-1' },
    ...overrides
  }
}

describe('结构准备状态判定 (U02/U16)', () => {
  it('prepared_urn / prepared_file_id 非空就是已就绪', () => {
    expect(structureHasPreparedArtifact(structure({ prepared_file_id: 'file-p' }))).toBe(true)
    expect(structureHasPreparedArtifact(structure({ prepared_urn: 'file:file-p' }))).toBe(true)
    expect(structureHasPreparedArtifact(structure())).toBe(false)
  })

  it('成功响应：已就绪时即使查询失败也仍是就绪', () => {
    const state = resolvePreparationState({
      structureId: 'structure-1',
      structure: structure({ prepared_file_id: 'file-p', prepared_urn: 'file:file-p' }),
      tasks: null
    })
    expect(state).toEqual({ status: 'ready', taskId: null, taskStatus: null })
  })

  it('进行中：最新匹配任务为 pending/queued/running，且给出任务 id 与进度', () => {
    const state = resolvePreparationState({
      structureId: 'structure-1',
      structure: structure(),
      tasks: [task({ status: 'queued', progress: 0 })]
    })
    expect(state).toEqual({
      status: 'preparing',
      taskId: 'task-prepare-1',
      taskStatus: 'queued',
      progress: 0
    })
  })

  it('失败：读取 failure_diagnostics / error_message 作为原因', () => {
    const state = resolvePreparationState({
      structureId: 'structure-1',
      structure: structure(),
      tasks: [
        task({
          status: 'failure',
          error_message: '兜底原因',
          failure_diagnostics: {
            error_message: '准备失败原因',
            stderr: 'stderr detail'
          }
        })
      ]
    })
    expect(state).toEqual({
      status: 'failed',
      taskId: 'task-prepare-1',
      taskStatus: 'failure',
      reason: '准备失败原因'
    })
    expect(resolvePreparationFailureReason(task({ status: 'timeout', error_message: '超时' }))).toBe('超时')
  })

  it('未知：查询失败', () => {
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: null
      })
    ).toEqual({ status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null })
  })

  it('未知：任务成功但结构没有 prepared 产物', () => {
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: [task({ status: 'success' })]
      })
    ).toEqual({
      status: 'unknown',
      reason: 'success_without_artifact',
      taskId: 'task-prepare-1',
      taskStatus: 'success'
    })
  })

  it('未知：任务状态不在已知词表 / 详情缺少 structure_id / 查询被截断', () => {
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: [task({ status: 'paused_reconciling' })]
      })
    ).toMatchObject({ status: 'unknown', reason: 'unrecognized_status', taskId: 'task-prepare-1' })

    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: [task({ domain: { kind: 'structure_preparation' } })]
      })
    ).toEqual({ status: 'unknown', reason: 'detail_incomplete', taskId: null, taskStatus: null })

    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: [],
        lookupTruncated: true
      })
    ).toEqual({ status: 'unknown', reason: 'lookup_incomplete', taskId: null, taskStatus: null })
  })

  it('未准备：查询成功且没有该结构的任务', () => {
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: []
      })
    ).toEqual({ status: 'idle', taskId: null })
  })

  it('只按 domain.kind + domain.structure_id 精确匹配，忽略其它结构与其它领域任务', () => {
    expect(
      taskMatchesPreparationStructure(
        task({ domain: { kind: 'structure_preparation', structure_id: 'structure-1' } }),
        'structure-1'
      )
    ).toBe(true)
    expect(
      taskMatchesPreparationStructure(
        task({ domain: { kind: 'structure_preparation', structure_id: 'structure-2' } }),
        'structure-1'
      )
    ).toBe(false)
    expect(
      taskMatchesPreparationStructure(
        task({ domain: { kind: 'pocket_prediction', structure_id: 'structure-1' } }),
        'structure-1'
      )
    ).toBe(false)

    const selection = selectLatestPreparationTask(
      [
        task({ id: 'other', domain: { kind: 'structure_preparation', structure_id: 'structure-2' } }),
        task({ id: 'old', created_at: '2026-01-01T09:00:00', status: 'failure' }),
        task({ id: 'new', created_at: '2026-01-01T10:00:00', status: 'running' })
      ],
      'structure-1'
    )
    expect(selection.latest?.id).toBe('new')
  })

  it('多个任务按 created_at desc, id desc 取最新', () => {
    const sameTime = [
      task({ id: 'task-a', created_at: '2026-01-01T09:00:00Z' }),
      task({ id: 'task-b', created_at: '2026-01-01T09:00:00Z' }),
      task({ id: 'task-old', created_at: '2026-01-01T08:00:00Z' })
    ]
    expect(selectLatestPreparationTask(sameTime, 'structure-1').latest?.id).toBe('task-b')
  })

  it('缺少结构文件时给出明确阻断原因，且不能提交准备', () => {
    const bare = structure({ structure_urn: null, structure_file_id: null })
    expect(structureHasSourceFile(bare)).toBe(false)
    expect(getPreparationBlocker(bare)).toBe('missing_structure_file')
    expect(canSubmitPreparation({ status: 'idle', taskId: null }, bare)).toBe(false)
    expect(canSubmitPreparation({ status: 'idle', taskId: null }, structure())).toBe(true)
    expect(
      canSubmitPreparation({ status: 'preparing', taskId: 't', taskStatus: 'running', progress: 1 }, structure())
    ).toBe(false)
    expect(
      canSubmitPreparation({
        status: 'unknown',
        reason: 'lookup_failed',
        taskId: null,
        taskStatus: null
      }, structure())
    ).toBe(false)
    expect(
      canSubmitPreparation({ status: 'failed', taskId: 't', taskStatus: 'failure', reason: '' }, structure())
    ).toBe(true)
  })

  it('任务关键字取结构 id 前 8 位，提交回执可构造已知任务快照', () => {
    expect(preparationTaskKeyword('12345678-abcd')).toBe('12345678')
    const known = buildKnownPreparationTask('task-new', 'structure-1', 'queued')
    expect(taskMatchesPreparationStructure(known, 'structure-1')).toBe(true)
    expect(
      resolvePreparationState({
        structureId: 'structure-1',
        structure: structure(),
        tasks: null,
        knownTask: known
      })
    ).toMatchObject({ status: 'preparing', taskId: 'task-new', taskStatus: 'queued' })
  })
})
