import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter, type LocationQueryRaw, type RouteLocationRaw } from 'vue-router'
import { getProjectStage } from '@/api/decisions'
import {
  LAST_PROJECT_STORAGE_KEY,
  useActiveProject
} from '@/composables/useActiveProject'
import { useRequestSequence } from '@/composables/useRequestSequence'
import { buildDesignNavGroups } from '@/domain/design/navigation'
import {
  buildDesignStages,
  firstMissingStage,
  type DesignStageKey,
  type DesignStageState
} from '@/domain/design/pipeline'
import {
  buildProjectFlowViewTabs,
  buildProjectStructurePreparePath
} from '@/domain/projects'
import { resolveProjectErrorMessage } from '@/domain/projects/error-message'
import {
  resolveProjectSwitchTarget,
  sanitizeProjectSwitchQuery,
  type ProjectSwitchTarget
} from '@/domain/projects/project-switch'
import { AUTH_CLEARED_EVENT } from '@/utils/auth-storage'
import type { ProjectStage } from '@/types/decisions'

/** 五个阶段卡片对应流程引导（7 步）里的起始步骤，支持从中间开始。 */
const GUIDED_STEP_BY_STAGE: Record<DesignStageKey, number> = {
  structure: 0,
  pocket: 1,
  molecule: 2,
  evaluation: 4,
  validation: 6
}

export type ProjectAccessState = 'valid' | 'invalid' | 'unconfirmed'

/**
 * 单步工具页的项目选择 / 地址同步 / 阶段加载逻辑。
 *
 * 从 Pipeline.vue 拆出，便于独立验证：切项目复用 project-switch 清理规则、
 * 导航确认后才切入、直链项目必须经项目列表校验（非法项目不静默选中也不改成其他项目）、
 * 离开 design 或会话清理后停止 watcher 并丢弃迟到响应。
 */
export function useDesignPipelineProject() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const {
    projects,
    loading: projectsLoading,
    loadFailed: projectsError,
    loadError: projectsLoadError,
    ensureProjects,
    refresh: refreshProjects
  } = useActiveProject()

  const projectId = ref<string>(
    typeof route.query.project_id === 'string' ? route.query.project_id.trim() : ''
  )
  const projectAccess = ref<ProjectAccessState>('valid')
  const stage = ref<ProjectStage | null>(null)
  const stageLoading = ref(false)
  const stageError = ref(false)
  const stageErrorReason = ref('')
  const showGuided = ref(false)
  const guidedInitialStep = ref(0)
  /** 每次切换项目 / 重开引导递增，保证 GuidedWorkflow 重挂并清掉旧输入。 */
  const sessionEpoch = ref(0)
  const stageRequests = useRequestSequence()
  let unmounted = false
  let initialHandled = false

  const projectOptions = computed(() => projects.value.map(p => ({ value: p.id, label: p.name })))
  const stages = computed<DesignStageState[]>(() => buildDesignStages(stage.value, projectId.value))
  const nextStage = computed<DesignStageState | null>(() => firstMissingStage(stages.value))
  const designNavGroups = computed(() => buildDesignNavGroups(projectId.value))
  const flowViewTabs = computed(() => buildProjectFlowViewTabs(projectId.value))
  const structurePreparePath = computed(() => buildProjectStructurePreparePath(projectId.value))
  const guidedKey = computed(
    () => `${projectId.value}:${sessionEpoch.value}:${guidedInitialStep.value}`
  )
  const invalidProject = computed(() => projectAccess.value === 'invalid')
  const projectsErrorMessage = computed(() =>
    resolveProjectErrorMessage(
      projectsLoadError.value,
      t('projectWorkspace.pipeline.projectLoadFailed')
    )
  )
  const stageErrorMessage = computed(
    () => stageErrorReason.value || t('projectWorkspace.pipeline.stageSummaryErrorHint')
  )

  function isDesignRoute(): boolean {
    return route.path === '/design' || route.name === 'DesignPipeline'
  }

  function resolveFocusStep(value: unknown): number | null {
    if (typeof value !== 'string' || !value) return null
    return value in GUIDED_STEP_BY_STAGE ? GUIDED_STEP_BY_STAGE[value as DesignStageKey] : null
  }

  function readStoredProjectId(): string {
    try {
      return typeof localStorage !== 'undefined'
        ? (localStorage.getItem(LAST_PROJECT_STORAGE_KEY) ?? '')
        : ''
    } catch {
      return ''
    }
  }

  function rememberProject(id: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LAST_PROJECT_STORAGE_KEY, id)
      }
    } catch {
      // 存储不可用时仅影响下次默认项目，不影响当前选择。
    }
  }

  function resetProjectScopedState(): void {
    stageRequests.invalidate()
    stage.value = null
    stageError.value = false
    stageErrorReason.value = ''
    stageLoading.value = false
    sessionEpoch.value += 1
  }

  function goStage(target: DesignStageState): void {
    void router.push(target.primaryPath)
  }

  function goProjects(): void {
    void router.push('/workspace')
  }

  function goAdvanced(): void {
    // 画布编排是设计流程的高级形态：带上项目，进去就是同一个项目的画布。
    void router.push(projectId.value ? `/projects/${projectId.value}/workflow` : '/workflow')
  }

  function routePath(): string {
    return route.path || '/design'
  }

  /** 页内切换与侧栏切换共用同一套规则：保留安全视图筛选、清掉旧项目资源参数。 */
  function buildSwitchTarget(id: string): ProjectSwitchTarget {
    const query = {
      ...(route.query as Record<string, unknown>),
      // 网址尚未带 project_id 的极短窗口内也按「查询参数携带项目」处理，留在 /design。
      project_id: projectId.value || id
    }
    return resolveProjectSwitchTarget(
      {
        name: typeof route.name === 'string' ? route.name : null,
        path: routePath(),
        params: (route.params ?? {}) as Record<string, unknown>,
        query
      },
      id
    )
  }

  function toRouteLocation(target: ProjectSwitchTarget): RouteLocationRaw {
    return target as unknown as RouteLocationRaw
  }

  function getProjectAccess(id: string): ProjectAccessState {
    // 刷新失败时缓存里仍有该项目：按可用处理（七入口不受列表刷新失败影响）；
    // 只有列表里没有且当前无法确认时才归为 unconfirmed，给出安全提示与重试。
    if (projects.value.some(project => project.id === id)) return 'valid'
    if (projectsLoading.value || projectsError.value) return 'unconfirmed'
    return 'invalid'
  }

  async function loadStage(id: string): Promise<void> {
    if (!id) {
      stageRequests.invalidate()
      stage.value = null
      stageLoading.value = false
      stageError.value = false
      stageErrorReason.value = ''
      return
    }
    const seq = stageRequests.next()
    stageLoading.value = true
    stageError.value = false
    stageErrorReason.value = ''
    try {
      const response = await getProjectStage(id)
      // 迟到的旧项目响应直接丢弃：页面只显示当前项目的数据。
      if (!stageRequests.isCurrent(seq) || projectId.value !== id) return
      stage.value = response.data
      rememberProject(id)
    } catch (error) {
      if (!stageRequests.isCurrent(seq) || projectId.value !== id) return
      stage.value = null
      stageError.value = true
      stageErrorReason.value = resolveProjectErrorMessage(error, '')
    } finally {
      if (stageRequests.isCurrent(seq) && projectId.value === id) {
        stageLoading.value = false
      }
    }
  }

  function applyRouteProjectState(id: string, access: ProjectAccessState): void {
    resetProjectScopedState()
    projectId.value = id
    projectAccess.value = access
    if (access === 'invalid') return
    const focusStep = resolveFocusStep(route.query.focus)
    guidedInitialStep.value = focusStep ?? 0
    if (focusStep !== null) showGuided.value = true
    void loadStage(id)
  }

  async function selectProject(id: string): Promise<void> {
    if (!id || id === projectId.value || unmounted || !isDesignRoute()) return
    const target = buildSwitchTarget(id)
    try {
      const failure = await router.push(toRouteLocation(target))
      // 取消 / 中止 / 重复导航时 Vue Router 返回 NavigationFailure（truthy）：URL 仍是原项目，
      // 页内状态也保持原项目，不能提前停在乙；成功时由 route.query.project_id watcher 统一切换。
      if (failure) return
    } catch {
      // 守卫抛错等导航失败：同样保持原项目与网址一致。
    }
  }

  function handleProjectSelect(value: unknown): void {
    if (typeof value !== 'string' || !value) return
    void selectProject(value)
  }

  function reloadProjects(): void {
    void refreshProjects()
  }

  function retryStage(): void {
    if (projectId.value && !invalidProject.value) void loadStage(projectId.value)
  }

  function toggleGuided(): void {
    if (!projectId.value || invalidProject.value) return
    if (showGuided.value) {
      exitGuided()
      return
    }
    guidedInitialStep.value = resolveFocusStep(route.query.focus) ?? 0
    sessionEpoch.value += 1
    showGuided.value = true
  }

  function buildDesignQuery(id: string): Record<string, unknown> {
    return sanitizeProjectSwitchQuery(route.query as Record<string, unknown>, id)
  }

  function exitGuided(): void {
    showGuided.value = false
    guidedInitialStep.value = 0
    if (route.query.focus !== undefined) {
      const query = buildDesignQuery(projectId.value)
      delete query.focus
      void router.replace({ path: routePath(), query: query as LocationQueryRaw })
    }
  }

  /** 从中间某一步开始流程引导：同步 focus 查询，刷新后仍停在该步。 */
  function startGuidedFrom(target: DesignStageState): void {
    if (!projectId.value || invalidProject.value) return
    guidedInitialStep.value = GUIDED_STEP_BY_STAGE[target.key] ?? 0
    sessionEpoch.value += 1
    showGuided.value = true
    const query = buildDesignQuery(projectId.value)
    query.focus = target.key
    void router.replace({ path: routePath(), query: query as LocationQueryRaw })
  }

  /** 无 project_id 时的默认项目：只在当前列表里选，不沿用列表外的旧网址/旧选择。 */
  function resolveDefaultProjectId(): string {
    const stored = readStoredProjectId()
    if (stored && projects.value.some(project => project.id === stored)) return stored
    return projects.value[0]?.id ?? ''
  }

  async function adoptDefaultProject(initial: string): Promise<void> {
    if (!initial || projectId.value || unmounted || !isDesignRoute()) return
    initialHandled = true
    resetProjectScopedState()
    projectId.value = initial
    projectAccess.value = 'valid'
    const focusStep = resolveFocusStep(route.query.focus)
    guidedInitialStep.value = focusStep ?? 0
    if (focusStep !== null) showGuided.value = true
    const target = {
      path: routePath(),
      query: sanitizeProjectSwitchQuery(
        route.query as Record<string, unknown>,
        initial
      ) as LocationQueryRaw
    }
    void loadStage(initial)
    try {
      await router.replace(target)
    } catch {
      // 忽略网址同步失败，页内仍可用当前项目。
    }
  }

  // 侧栏切换、快捷链接或浏览器前进/后退改了网址：以网址为准同步页内选择。
  // 离开 /design 后 watcher 必须停手，不能把用户拉回或改写目标页网址。
  watch(
    () => route.query.project_id,
    raw => {
      if (unmounted || !isDesignRoute()) return
      const nextId = typeof raw === 'string' ? raw.trim() : ''
      if (!nextId) {
        if (projectId.value) {
          resetProjectScopedState()
          projectId.value = ''
          projectAccess.value = 'valid'
          showGuided.value = false
          initialHandled = false
        }
        const fallback = projectsLoading.value || projectsError.value ? '' : resolveDefaultProjectId()
        if (fallback) void adoptDefaultProject(fallback)
        return
      }
      if (nextId === projectId.value) return
      applyRouteProjectState(nextId, getProjectAccess(nextId))
    }
  )

  watch(
    () => route.query.focus,
    raw => {
      if (unmounted || !isDesignRoute()) return
      const step = resolveFocusStep(raw)
      if (step === null) return
      guidedInitialStep.value = step
      showGuided.value = true
    }
  )

  const projectIdsKey = computed(() => projects.value.map(project => project.id).join('\u0000'))

  // 项目列表刷新/重试成功（或失败状态结束）后：校验当前直链项目，或为无 project_id 补默认项目。
  // 监听项目 ID 集合而非仅长度：列表同长度换项/移除当前项目时必须重新校验，不能沿用旧的 valid。
  watch(
    [projectIdsKey, projectsLoading, projectsError],
    () => {
      if (unmounted || !isDesignRoute() || projectsLoading.value) return
      if (projectId.value) {
        if (projectsError.value) return
        const access = getProjectAccess(projectId.value)
        if (access === 'invalid') {
          if (projectAccess.value !== 'invalid') {
            resetProjectScopedState()
            projectAccess.value = 'invalid'
          }
          return
        }
        if (access === 'unconfirmed') {
          if (projectAccess.value !== 'unconfirmed') {
            resetProjectScopedState()
            projectAccess.value = 'unconfirmed'
          }
          return
        }
        if (projectAccess.value !== 'valid') {
          projectAccess.value = 'valid'
          if (!stage.value && !stageLoading.value) void loadStage(projectId.value)
        }
        return
      }
      if (projectsError.value) return
      const queryId = typeof route.query.project_id === 'string'
        ? route.query.project_id.trim()
        : ''
      if (queryId) {
        // 会话清理后仍停在同一网址：按新用户的列表重新校验，非法项目明确提示，不自动改成别的项目。
        applyRouteProjectState(queryId, getProjectAccess(queryId))
        return
      }
      const initial = resolveDefaultProjectId()
      if (initial) void adoptDefaultProject(initial)
    }
  )

  function handleAuthCleared(): void {
    // 退出/换用户：丢弃在途阶段请求并清掉旧项目选择，避免迟到响应回填或写回旧选择。
    resetProjectScopedState()
    showGuided.value = false
    guidedInitialStep.value = 0
    projectId.value = ''
    projectAccess.value = 'valid'
    initialHandled = false
  }

  onBeforeUnmount(() => {
    unmounted = true
    stageRequests.invalidate()
    if (typeof window !== 'undefined') {
      window.removeEventListener(AUTH_CLEARED_EVENT, handleAuthCleared)
    }
  })

  onMounted(async () => {
    if (typeof window !== 'undefined') {
      window.addEventListener(AUTH_CLEARED_EVENT, handleAuthCleared)
    }
    const initialFocusStep = resolveFocusStep(route.query.focus)
    if (initialFocusStep !== null) {
      guidedInitialStep.value = initialFocusStep
      showGuided.value = true
    }
    await ensureProjects()
    if (unmounted || !isDesignRoute()) return
    if (projectId.value) {
      if (!initialHandled) {
        initialHandled = true
        const access = getProjectAccess(projectId.value)
        if (access !== 'valid') {
          resetProjectScopedState()
          projectAccess.value = access
          return
        }
        projectAccess.value = 'valid'
        const focusStep = resolveFocusStep(route.query.focus)
        if (focusStep !== null) {
          guidedInitialStep.value = focusStep
          showGuided.value = true
        }
        await loadStage(projectId.value)
      }
      return
    }
    if (projectsError.value) return
    const initial = resolveDefaultProjectId()
    if (initial) await adoptDefaultProject(initial)
  })

  return {
    projectId,
    projectAccess,
    invalidProject,
    stage,
    stageLoading,
    stageError,
    stageErrorMessage,
    projectsError,
    projectsErrorMessage,
    projectsLoading,
    projectOptions,
    stages,
    nextStage,
    designNavGroups,
    flowViewTabs,
    structurePreparePath,
    guidedKey,
    showGuided,
    guidedInitialStep,
    handleProjectSelect,
    reloadProjects,
    retryStage,
    toggleGuided,
    exitGuided,
    startGuidedFrom,
    goStage,
    goProjects,
    goAdvanced
  }
}
