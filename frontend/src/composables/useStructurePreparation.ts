import {
  getCurrentScope,
  onScopeDispose,
  ref,
  toValue,
  watch,
  type InjectionKey,
  type MaybeRefOrGetter
} from 'vue'
import { lookupStructurePreparationTasks, prepareStructure } from '@/api/targets'
import { AUTH_CLEARED_EVENT } from '@/utils/auth-storage'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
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
  /** 请求发出后作用域已变化（换项目/登出/组件卸载）或被更新的查询取代：回执不可写回。 */
  | 'stale'
  /** 提交回执不确定（超时/无响应）：转入未知态，禁止直接重复提交，需先核实。 */
  | 'submit_uncertain'

export type PreparationSubmitResult =
  | { ok: true; taskId: string; state: StructurePreparationState }
  | { ok: false; reason: PreparationSubmitBlockReason; error?: unknown }

function unknownLookupState(detail = ''): StructurePreparationState {
  const trimmed = detail.trim()
  return trimmed
    ? { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null, detail: trimmed }
    : { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null }
}

/** 无 HTTP 响应（超时/断网/中断）的提交无法确认服务端是否已接收任务。 */
function isUncertainSubmitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return true
  }
  const record = error as { response?: unknown }
  return !record.response
}

/**
 * 结构准备状态与提交的页面级状态机。
 *
 * - 只按需从后端查询/推导，不写 localStorage 或持久缓存；
 * - 作用域（`scopeVersion`）+ 每结构操作序号（`activeOperation`）：换项目、登出/
 *   认证清理、组件卸载或任意新查询/提交开始后，旧查询与旧提交回执一律丢弃；
 * - 提交回执写回与 `finally` 清理分别校验作用域与自己的提交令牌：旧请求不会写
 *   `states`，也不会误删新请求的 `submittingIds` 标记；
 * - 提交前总是复核一次后端任务记录，避免跨标签/缓存陈旧时重复提交；
 * - 提交超时且无响应时转入 `unknown/submit_uncertain`，不留下可重复提交的 idle/failed；
 * - 提交用同步在途标记防连点；已就绪/进行中/未知状态一律不发准备请求。
 */
export function useStructurePreparation(projectId: MaybeRefOrGetter<string>) {
  const states = ref<Record<string, StructurePreparationState>>({})
  const loadingIds = ref<Record<string, boolean>>({})
  const submittingIds = ref<Record<string, boolean>>({})

  let operationSequence = 0
  let scopeVersion = 0
  let disposed = false
  const activeOperation = new Map<string, number>()
  const loadingTokens = new Map<string, number>()
  const submitTokens = new Map<string, number>()

  function nextOperation(): number {
    operationSequence += 1
    return operationSequence
  }

  function isScopeActive(scope: number): boolean {
    return !disposed && scope === scopeVersion
  }

  function isActiveOperation(structureId: string, token: number): boolean {
    return activeOperation.get(structureId) === token
  }

  function writeState(structureId: string, state: StructurePreparationState): void {
    states.value = { ...states.value, [structureId]: state }
  }

  function clearLoadingIfOwned(structureId: string, token: number): void {
    if (loadingTokens.get(structureId) !== token) {
      return
    }
    loadingTokens.delete(structureId)
    const next = { ...loadingIds.value }
    delete next[structureId]
    loadingIds.value = next
  }

  function clearSubmittingIfOwned(structureId: string, token: number): void {
    if (submitTokens.get(structureId) !== token) {
      return
    }
    submitTokens.delete(structureId)
    const next = { ...submittingIds.value }
    delete next[structureId]
    submittingIds.value = next
  }

  function reset(): void {
    // 作用域递增让所有在途查询/提交回执失效；只清理页面状态，不改写别人的请求令牌。
    scopeVersion += 1
    activeOperation.clear()
    loadingTokens.clear()
    submitTokens.clear()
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

  function handleAuthCleared(): void {
    // 认证清理（退出/401 清理）后在途提交回执不再可信，统一作废并释放本地状态。
    reset()
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(AUTH_CLEARED_EVENT, handleAuthCleared)
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      // 组件卸载：旧回执此后不能写 states，也不能清理任何新请求的标记。
      disposed = true
      scopeVersion += 1
      activeOperation.clear()
      loadingTokens.clear()
      submitTokens.clear()
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener(AUTH_CLEARED_EVENT, handleAuthCleared)
      }
    })
  }

  function isLoading(structureId: string): boolean {
    return Boolean(loadingIds.value[structureId])
  }

  function isSubmitting(structureId: string): boolean {
    return Boolean(submittingIds.value[structureId])
  }

  async function resolve(
    structure: ProteinStructureDetail,
    options: { knownTask?: PreparationTaskSnapshot | null; forceTaskLookup?: boolean } = {}
  ): Promise<StructurePreparationState> {
    const structureId = structure.id
    const scope = scopeVersion
    const token = nextOperation()
    activeOperation.set(structureId, token)

    // 结构行自身已有 prepared 产物：默认直接就是后端真值，无需再查任务；
    // 重新核实时可强制重查任务以恢复就绪态的任务入口。
    if (structureHasPreparedArtifact(structure) && !options.forceTaskLookup) {
      const ready: StructurePreparationState = {
        status: 'ready',
        taskId: options.knownTask?.id ?? null,
        taskStatus: options.knownTask?.status ?? null
      }
      if (!isScopeActive(scope) || !isActiveOperation(structureId, token)) {
        return states.value[structureId] ?? unknownLookupState()
      }
      loadingTokens.delete(structureId)
      const nextLoading = { ...loadingIds.value }
      delete nextLoading[structureId]
      loadingIds.value = nextLoading
      writeState(structureId, ready)
      return ready
    }

    loadingTokens.set(structureId, token)
    loadingIds.value = { ...loadingIds.value, [structureId]: true }
    let tasks: PreparationTaskSnapshot[] | null = null
    let truncated = false
    let lookupErrorDetail = ''
    const currentProjectId = toValue(projectId)
    if (currentProjectId) {
      try {
        const lookup = await lookupStructurePreparationTasks(currentProjectId, structureId)
        tasks = lookup.tasks
        truncated = lookup.truncated
      } catch (error) {
        tasks = null
        lookupErrorDetail = resolveTargetErrorMessage(error, '')
      }
    }

    if (!isScopeActive(scope) || !isActiveOperation(structureId, token)) {
      // 迟到/被取代的旧查询：不覆盖已提交状态，也不清理新查询的 loading 标记。
      if (isScopeActive(scope)) {
        clearLoadingIfOwned(structureId, token)
      }
      return states.value[structureId] ?? unknownLookupState()
    }

    const derived = resolvePreparationState({
      structureId,
      structure,
      tasks,
      lookupTruncated: truncated,
      lookupErrorDetail,
      knownTask: options.knownTask ?? null
    })
    clearLoadingIfOwned(structureId, token)
    writeState(structureId, derived)
    return derived
  }

  async function resolveMany(structures: readonly ProteinStructureDetail[]): Promise<void> {
    // 正在提交中的结构不能被批量刷新开启新查询：新查询会按序号让提交回执失效，
    // 而后端任务可能尚未可见，反而让界面回到 idle 放过重复提交。
    const candidates = structures.filter(structure => !submittingIds.value[structure.id])
    await Promise.all(candidates.map(structure => resolve(structure)))
  }

  async function lookupStateForSubmit(
    structure: ProteinStructureDetail,
    scope: number,
    token: number
  ): Promise<{ stale: boolean; state?: StructurePreparationState }> {
    if (structureHasPreparedArtifact(structure)) {
      return {
        stale: false,
        state: { status: 'ready', taskId: null, taskStatus: null }
      }
    }
    let tasks: PreparationTaskSnapshot[] | null = null
    let truncated = false
    let lookupErrorDetail = ''
    const currentProjectId = toValue(projectId)
    if (currentProjectId) {
      try {
        const lookup = await lookupStructurePreparationTasks(currentProjectId, structure.id)
        tasks = lookup.tasks
        truncated = lookup.truncated
      } catch (error) {
        tasks = null
        lookupErrorDetail = resolveTargetErrorMessage(error, '')
      }
    }
    if (!isScopeActive(scope) || !isActiveOperation(structure.id, token)) {
      return { stale: true }
    }
    return {
      stale: false,
      state: resolvePreparationState({
        structureId: structure.id,
        structure,
        tasks,
        lookupTruncated: truncated,
        lookupErrorDetail
      })
    }
  }

  async function submit(structure: ProteinStructureDetail): Promise<PreparationSubmitResult> {
    const structureId = structure.id
    if (disposed) {
      return { ok: false, reason: 'stale' }
    }
    if (submittingIds.value[structureId]) {
      return { ok: false, reason: 'busy' }
    }
    const scope = scopeVersion
    const submitToken = nextOperation()
    // 同步置位并接管该结构的操作序号：连续点击被挡住，之前的旧状态查询也会失效。
    activeOperation.set(structureId, submitToken)
    submitTokens.set(structureId, submitToken)
    loadingTokens.delete(structureId)
    const nextLoading = { ...loadingIds.value }
    delete nextLoading[structureId]
    loadingIds.value = nextLoading
    submittingIds.value = { ...submittingIds.value, [structureId]: true }

    try {
      const existing = states.value[structureId]
      if (existing?.status === 'ready') {
        return { ok: false, reason: 'already_ready' }
      }
      if (existing?.status === 'preparing') {
        return { ok: false, reason: 'in_progress' }
      }
      if (existing?.status === 'unknown') {
        return { ok: false, reason: 'unknown' }
      }

      // 提交前总是复核最新任务记录：避免另一标签页已排队或前端缓存陈旧导致重复提交。
      const verification = await lookupStateForSubmit(structure, scope, submitToken)
      if (verification.stale) {
        return { ok: false, reason: 'stale' }
      }
      const verified = verification.state ?? unknownLookupState()
      writeState(structureId, verified)
      if (!isScopeActive(scope) || !isActiveOperation(structureId, submitToken)) {
        return { ok: false, reason: 'stale' }
      }
      if (verified.status === 'ready') {
        return { ok: false, reason: 'already_ready' }
      }
      if (verified.status === 'preparing') {
        return { ok: false, reason: 'in_progress' }
      }
      if (verified.status === 'unknown') {
        return { ok: false, reason: 'unknown' }
      }
      if (!structureHasSourceFile(structure)) {
        return { ok: false, reason: 'missing_structure_file' }
      }

      let response: Awaited<ReturnType<typeof prepareStructure>>
      try {
        response = await prepareStructure(structureId, {})
      } catch (error) {
        if (!isScopeActive(scope) || !isActiveOperation(structureId, submitToken)) {
          return { ok: false, reason: 'stale', error }
        }
        if (isUncertainSubmitError(error)) {
          // 超时/无响应无法确认服务端是否已接收：转入未知态，要求先核实而不是再次提交。
          writeState(structureId, {
            status: 'unknown',
            reason: 'submit_uncertain',
            taskId: null,
            taskStatus: null
          })
          return { ok: false, reason: 'submit_uncertain', error }
        }
        return { ok: false, reason: 'submit_failed', error }
      }

      // 回执写回前再次校验：换项目/登出/卸载或新查询、新提交开始后，旧回执不得写 states。
      if (!isScopeActive(scope) || !isActiveOperation(structureId, submitToken)) {
        return { ok: false, reason: 'stale' }
      }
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
      writeState(structureId, nextState)
      return { ok: true, taskId: submission.task_id, state: nextState }
    } finally {
      // finally 只清自己的提交令牌：新作用域/新请求的 submitting 标记绝不误删。
      if (isScopeActive(scope) && submitTokens.get(structureId) === submitToken) {
        clearSubmittingIfOwned(structureId, submitToken)
      }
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

export type StructurePreparationController = ReturnType<typeof useStructurePreparation>

/** 同一页面（列表 + 结构准备弹窗）共享一份准备状态与提交防重控制器。 */
export const structurePreparationInjectionKey: InjectionKey<StructurePreparationController> =
  Symbol('structure-preparation')
