import { computed, ref, toValue, watch, type ComputedRef, type MaybeRef, type Ref } from 'vue'
import { listProjects } from '@/api/projects'
import {
  PROJECT_ACCESS_REASON_KEYS,
  resolveProjectAccessState,
  type ProjectAccessState,
  type ProjectAccessStatus,
  type ProjectAction
} from '@/domain/projects/access'
import type { ResearchProject } from '@/types/projects'
import { useRequestSequence } from './useRequestSequence'

export interface UseProjectAccessOptions {
  projectId: MaybeRef<string | undefined | null>
  /** 后端项目动作：普通任务提交用 `run`，写靶点/结构用 `write`。 */
  action?: ProjectAction
  /** 表单是否必须选定项目；false 时无 projectId 视为无需校验（工具目录直开）。 */
  required?: MaybeRef<boolean | undefined>
  /** 项目列表加载器，默认 `GET /projects`；测试或复用宿主可注入。 */
  loader?: () => Promise<ResearchProject[]>
  /** 是否启用项目列表拉取（未登录态可设为 false，避免公开页触发 401 重定向）。默认 true。 */
  enabled?: MaybeRef<boolean | undefined>
  /** 是否在创建后立即加载（默认 true）。 */
  autoLoad?: boolean
}

export interface UseProjectAccessResult {
  projects: Ref<ResearchProject[]>
  loading: Ref<boolean>
  loadFailed: Ref<boolean>
  loaded: Ref<boolean>
  projectId: ComputedRef<string>
  project: ComputedRef<ResearchProject | null>
  status: ComputedRef<ProjectAccessStatus>
  access: ComputedRef<ProjectAccessState>
  allowed: ComputedRef<boolean>
  blockedReasonKey: ComputedRef<string>
  retryable: ComputedRef<boolean>
  /** 同项目的 write 动作（带 project_id 上传项目文件、写靶点/结构）判定，与 action 独立。 */
  writeStatus: ComputedRef<ProjectAccessStatus>
  writeAccess: ComputedRef<ProjectAccessState>
  canWrite: ComputedRef<boolean>
  /** 项目内文件上传被阻断时的原因（运行时角色不足映射为 uploadWriteForbidden）；可上传时为 ''。 */
  uploadWriteBlockedReasonKey: ComputedRef<string>
  uploadWriteRetryable: ComputedRef<boolean>
  loadProjects: () => Promise<void>
  retry: () => Promise<void>
}

async function defaultLoadProjects(): Promise<ResearchProject[]> {
  const response = await listProjects()
  return response.data?.items ?? []
}

/**
 * 项目上下文 + 提交权限（角色）的唯一前端入口。
 *
 * - 项目列表是「真实有效角色」的唯一来源（`GET /projects` 返回当前用户对每个项目的角色）；
 * - 不读取阶段摘要（`GET /projects/{id}/stage`），阶段接口失败不影响权限判定；
 * - 项目切换时用 `useRequestSequence` 丢弃迟到的列表响应，避免旧列表覆盖新项目的角色确认。
 */
export function useProjectAccess(options: UseProjectAccessOptions): UseProjectAccessResult {
  const projects = ref<ResearchProject[]>([])
  const loading = ref(false)
  const loadFailed = ref(false)
  const loaded = ref(false)
  const requests = useRequestSequence()
  const loader = options.loader ?? defaultLoadProjects

  const projectId = computed(() => {
    const raw = toValue(options.projectId)
    return typeof raw === 'string' ? raw.trim() : ''
  })
  const action = computed<ProjectAction>(() => options.action ?? 'run')
  const required = computed(() => toValue(options.required) !== false)
  const enabled = computed(() => toValue(options.enabled) !== false)

  const project = computed(
    () => projects.value.find(item => item.id === projectId.value) ?? null
  )

  async function loadProjects(): Promise<void> {
    const seq = requests.next()
    loading.value = true
    loadFailed.value = false
    try {
      const items = await loader()
      if (!requests.isCurrent(seq)) return
      projects.value = Array.isArray(items) ? items : []
      loaded.value = true
    } catch {
      if (!requests.isCurrent(seq)) return
      // 保留上一次确认过的项目列表：刷新失败不应让已确认权限的用户被误伤。
      loadFailed.value = true
    } finally {
      if (requests.isCurrent(seq)) loading.value = false
    }
  }

  const access = computed<ProjectAccessState>(() =>
    resolveProjectAccessState({
      projectId: projectId.value,
      project: project.value,
      loading: loading.value,
      loadFailed: loadFailed.value,
      loaded: loaded.value,
      action: action.value,
      required: required.value
    })
  )

  const writeAccess = computed<ProjectAccessState>(() =>
    resolveProjectAccessState({
      projectId: projectId.value,
      project: project.value,
      loading: loading.value,
      loadFailed: loadFailed.value,
      loaded: loaded.value,
      action: 'write',
      required: required.value
    })
  )
  const uploadWriteBlockedReasonKey = computed(() => {
    const state = writeAccess.value
    if (state.allowed) return ''
    if (state.status === 'forbidden') return 'tools.access.uploadWriteForbidden'
    return state.reasonKey || PROJECT_ACCESS_REASON_KEYS.unknown
  })

  watch(projectId, id => {
    if (!enabled.value) return
    if (!id) return
    if (projects.value.some(item => item.id === id)) return
    if (loading.value) return
    void loadProjects()
  })

  watch(enabled, isEnabled => {
    if (!isEnabled) return
    if (loaded.value || loading.value) return
    if (options.autoLoad !== false || Boolean(projectId.value)) {
      void loadProjects()
    }
  })

  if (options.autoLoad !== false && enabled.value) {
    void loadProjects()
  }

  return {
    projects,
    loading,
    loadFailed,
    loaded,
    projectId,
    project,
    status: computed(() => access.value.status),
    access,
    allowed: computed(() => access.value.allowed),
    blockedReasonKey: computed(() => access.value.reasonKey),
    retryable: computed(() => access.value.retryable),
    writeStatus: computed(() => writeAccess.value.status),
    writeAccess,
    canWrite: computed(() => writeAccess.value.allowed),
    uploadWriteBlockedReasonKey,
    uploadWriteRetryable: computed(() => writeAccess.value.retryable),
    loadProjects,
    retry: loadProjects
  }
}
