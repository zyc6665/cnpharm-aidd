import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { listProjects } from '@/api/projects'
import { resolveActiveProjectId, resolveProjectSwitchTarget } from '@/domain/projects/project-switch'
import { AUTH_CLEARED_EVENT } from '@/utils/auth-storage'
import type { ResearchProject } from '@/types/projects'

/**
 * 当前项目上下文（侧边栏、单步工具页等共用）。
 *
 * 项目列表是跨页面共享的：一个会话里项目不会频繁变化，每次导航都重拉一遍既慢又闪，
 * 所以列表与加载态放在模块作用域，只有显式 `refresh()` 才会重新拉。
 * 新建/归档/删除项目后通过 `rememberActiveProject` / `patchActiveProject` /
 * `forgetActiveProject` 就地同步这份列表，不等下一次全量刷新。
 *
 * 会话边界：认证失效/退出会广播 `AUTH_CLEARED_EVENT`（不改认证链路，只监听既有信号），
 * 这里清空项目列表缓存、本地新建集合、最后选择的项目，并递增会话代数丢弃在途旧响应，
 * 避免换用户后看到旧用户的项目或被旧请求回填。
 */
export const LAST_PROJECT_STORAGE_KEY = 'design:lastProjectId'

const projects = ref<ResearchProject[]>([])
const loading = ref(false)
const loadFailed = ref(false)
let loadedOnce = false
let loadPromise: Promise<void> | null = null
/** 会话代数：每次退出/重置递增，旧代数的在途列表响应直接丢弃。 */
let sessionEpoch = 0
/** 本轮会话里新建、但服务端列表可能还没返回的项目（避免在途列表响应把新项目冲掉）。 */
const locallyCreatedIds = new Set<string>()

function clearStoredProjectSelection(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LAST_PROJECT_STORAGE_KEY)
    }
  } catch {
    // 存储不可用时无需处理。
  }
}

export async function ensureProjects(): Promise<void> {
  if (loadedOnce) return
  if (loadPromise) return loadPromise
  const epoch = sessionEpoch
  loading.value = true
  loadFailed.value = false
  // 同步发起请求并把同步抛错转成 rejected promise，避免 loadPromise 被已结算的旧请求卡住。
  let request: Promise<{ data: { items?: ResearchProject[] } }>
  try {
    request = Promise.resolve(listProjects())
  } catch (error) {
    request = Promise.reject(error)
  }
  const promise = (async () => {
    try {
      const response = await request
      if (epoch !== sessionEpoch) return
      const fetched = response.data.items ?? []
      const fetchedIds = new Set(fetched.map(item => item.id))
      const pendingCreated = projects.value.filter(
        item => locallyCreatedIds.has(item.id) && !fetchedIds.has(item.id)
      )
      for (const id of [...locallyCreatedIds]) {
        if (fetchedIds.has(id)) locallyCreatedIds.delete(id)
      }
      projects.value = [...pendingCreated, ...fetched]
      loadedOnce = true
    } catch {
      if (epoch !== sessionEpoch) return
      projects.value = projects.value.filter(item => locallyCreatedIds.has(item.id))
      loadFailed.value = true
    } finally {
      if (epoch === sessionEpoch) {
        loading.value = false
        loadPromise = null
      }
    }
  })()
  loadPromise = promise
  return promise
}

export async function refresh(): Promise<void> {
  loadedOnce = false
  loadFailed.value = false
  await ensureProjects()
}

/** 新建项目成功后立刻写回共享列表：侧栏与页内选择器都能马上显示项目名。 */
export function rememberActiveProject(project: ResearchProject): void {
  locallyCreatedIds.add(project.id)
  const exists = projects.value.some(item => item.id === project.id)
  projects.value = exists
    ? projects.value.map(item => (item.id === project.id ? { ...item, ...project } : item))
    : [project, ...projects.value]
}

/** 归档/撤销归档等状态变化后同步共享列表里的项目状态。 */
export function patchActiveProject(
  projectId: string,
  patch: Partial<ResearchProject>
): void {
  if (!projectId) return
  projects.value = projects.value.map(item =>
    item.id === projectId ? { ...item, ...patch } : item
  )
}

/** 删除项目成功后从共享列表移除。 */
export function forgetActiveProject(projectId: string): void {
  locallyCreatedIds.delete(projectId)
  projects.value = projects.value.filter(item => item.id !== projectId)
}

/**
 * 清空模块级共享状态并推进会话代数。
 * 退出/换用户（认证清理事件）与测试隔离都走这里；在途的旧列表响应会因代数不匹配被丢弃。
 */
export function resetActiveProjectState(): void {
  sessionEpoch += 1
  projects.value = []
  loading.value = false
  loadFailed.value = false
  loadedOnce = false
  loadPromise = null
  locallyCreatedIds.clear()
  clearStoredProjectSelection()
}

// 只监听既有认证清理广播，不改认证链路本身。
if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_CLEARED_EVENT, () => {
    resetActiveProjectState()
  })
}

/** 只读快照，供集成测试核对创建/归档后的共享列表。 */
export function getActiveProjectList(): readonly ResearchProject[] {
  return projects.value
}

export function useActiveProject() {
  const route = useRoute()
  const router = useRouter()

  const activeProjectId = computed(() => resolveActiveProjectId(route.params, route.query))

  const activeProject = computed(
    () => projects.value.find(project => project.id === activeProjectId.value) ?? null
  )

  const activeProjectName = computed(() => activeProject.value?.name ?? '')

  const projectOptions = computed(() =>
    projects.value.map(project => ({ value: project.id, label: project.name }))
  )

  /**
   * 换项目时尽量留在当前界面（`/projects/:id/targets` → 同页面换 id，
   * `/tasks?project_id=` → 同页面换参数），只有当前页面与项目无关时才回到项目总览。
   * 返回是否真正导航成功；被守卫取消或抛错时返回 false，调用方不得提前切换选中态。
   */
  async function switchProject(projectId: string): Promise<boolean> {
    if (!projectId || projectId === activeProjectId.value) return false
    const target = resolveProjectSwitchTarget(
      {
        name: typeof route.name === 'string' ? route.name : null,
        path: route.path,
        params: route.params as Record<string, unknown>,
        query: route.query as Record<string, unknown>
      },
      projectId
    )
    try {
      const failure = await router.push(target as Parameters<typeof router.push>[0])
      return !failure
    } catch {
      return false
    }
  }

  return {
    projects,
    loading,
    loadFailed,
    activeProjectId,
    activeProject,
    activeProjectName,
    projectOptions,
    ensureProjects,
    refresh,
    switchProject
  }
}
