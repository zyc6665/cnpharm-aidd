import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { lookupStructurePreparationTasks, prepareStructure } from '@/api/targets'
import {
  buildKnownPreparationTask,
  resolvePreparationState,
  structureHasPreparedArtifact,
  structureHasSourceFile,
  type PreparationTaskSnapshot,
  type StructurePreparationState
} from '@/domain/targets/preparation'
import type { ProteinStructureDetail } from '@/types/targets'

export type PreparationSubmitBlockReason =
  | 'busy'
  | 'already_ready'
  | 'in_progress'
  | 'unknown'
  | 'missing_structure_file'
  | 'submit_failed'

export type PreparationSubmitResult =
  | { ok: true; taskId: string; state: StructurePreparationState }
  | { ok: false; reason: PreparationSubmitBlockReason; error?: unknown }

function unknownLookupState(): StructurePreparationState {
  return { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null }
}

/**
 * 结构准备状态与提交的页面级状态机。
 *
 * - 只按需从后端查询/推导，不写 localStorage 或持久缓存；
 * - 每个结构独立的请求序号：切换结构/重新核实后，晚到的旧响应直接丢弃；
 * - 提交用同步在途标记防连点；已就绪/进行中/未知状态一律不发准备请求。
 */
export function useStructurePreparation(projectId: MaybeRefOrGetter<string>) {
  const states = ref<Record<string, StructurePreparationState>>({})
  const loadingIds = ref<Record<string, boolean>>({})
  const submittingIds = ref<Record<string, boolean>>({})

  let sequence = 0
  const activeSequence = new Map<string, number>()

  function nextSequence(structureId: string): number {
    sequence += 1
    activeSequence.set(structureId, sequence)
    return sequence
  }

  function isCurrent(structureId: string, requestSequence: number): boolean {
    return activeSequence.get(structureId) === requestSequence
  }

  function reset(): void {
    sequence += 1
    activeSequence.clear()
    states.value = {}
    loadingIds.value = {}
    submittingIds.value = {}
  }

  watch(
    () => toValue(projectId),
    () => reset(),
    // 同步清空：页面刚把项目归属从空改到实际值时，紧接着发起的 resolve 不能被异步 reset 覆盖。
    { flush: 'sync' }
  )

  function isLoading(structureId: string): boolean {
    return Boolean(loadingIds.value[structureId])
  }

  function isSubmitting(structureId: string): boolean {
    return Boolean(submittingIds.value[structureId])
  }

  async function resolve(
    structure: ProteinStructureDetail,
    options: { knownTask?: PreparationTaskSnapshot | null } = {}
  ): Promise<StructurePreparationState> {
    const structureId = structure.id
    const requestSequence = nextSequence(structureId)

    // 结构行自身已有 prepared 产物：直接就是后端真值，无需再查任务。
    if (structureHasPreparedArtifact(structure)) {
      const ready: StructurePreparationState = {
        status: 'ready',
        taskId: options.knownTask?.id ?? null,
        taskStatus: options.knownTask?.status ?? null
      }
      states.value = { ...states.value, [structureId]: ready }
      loadingIds.value = { ...loadingIds.value, [structureId]: false }
      return ready
    }

    loadingIds.value = { ...loadingIds.value, [structureId]: true }
    let tasks: PreparationTaskSnapshot[] | null = null
    let truncated = false
    const currentProjectId = toValue(projectId)
    if (currentProjectId) {
      try {
        const lookup = await lookupStructurePreparationTasks(currentProjectId, structureId)
        tasks = lookup.tasks
        truncated = lookup.truncated
      } catch {
        tasks = null
      }
    }

    if (!isCurrent(structureId, requestSequence)) {
      // 迟到的旧响应不能覆盖新结构的真实状态。
      return states.value[structureId] ?? unknownLookupState()
    }

    const derived = resolvePreparationState({
      structureId,
      structure,
      tasks,
      lookupTruncated: truncated,
      knownTask: options.knownTask ?? null
    })
    states.value = { ...states.value, [structureId]: derived }
    loadingIds.value = { ...loadingIds.value, [structureId]: false }
    return derived
  }

  async function resolveMany(structures: readonly ProteinStructureDetail[]): Promise<void> {
    await Promise.all(structures.map(structure => resolve(structure)))
  }

  async function submit(structure: ProteinStructureDetail): Promise<PreparationSubmitResult> {
    const structureId = structure.id
    if (submittingIds.value[structureId]) {
      return { ok: false, reason: 'busy' }
    }
    // 同步置位在途标记，连续点击的第二次调用会立刻被挡住。
    submittingIds.value = { ...submittingIds.value, [structureId]: true }
    try {
      let current = states.value[structureId]
      if (!current) {
        current = await resolve(structure)
      }
      if (current.status === 'ready') {
        return { ok: false, reason: 'already_ready' }
      }
      if (current.status === 'preparing') {
        return { ok: false, reason: 'in_progress' }
      }
      if (current.status === 'unknown') {
        return { ok: false, reason: 'unknown' }
      }
      if (!structureHasSourceFile(structure)) {
        return { ok: false, reason: 'missing_structure_file' }
      }

      const response = await prepareStructure(structureId, {})
      const submission = response.data
      // 提交回执本身是后端真值：立即按 queued/pending 展示，后续由刷新重新查任务记录。
      const knownTask = buildKnownPreparationTask(
        submission.task_id,
        structureId,
        submission.status
      )
      const nextState = resolvePreparationState({
        structureId,
        structure,
        tasks: [],
        knownTask
      })
      states.value = { ...states.value, [structureId]: nextState }
      return { ok: true, taskId: submission.task_id, state: nextState }
    } catch (error) {
      return { ok: false, reason: 'submit_failed', error }
    } finally {
      const nextSubmitting = { ...submittingIds.value }
      delete nextSubmitting[structureId]
      submittingIds.value = nextSubmitting
    }
  }

  return {
    states,
    loadingIds,
    submittingIds,
    isLoading,
    isSubmitting,
    resolve,
    resolveMany,
    submit,
    reset
  }
}
