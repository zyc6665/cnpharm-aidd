import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { listProjects } from '@/api/projects'
import { resolveActiveProjectId, resolveProjectSwitchTarget } from '@/domain/projects/project-switch'
import type { ResearchProject } from '@/types/projects'

/**
 * 当前项目上下文（侧边栏、单步工具页等共用）。
 *
 * 项目列表是跨页面共享的：一个会话里项目不会频繁变化，每次导航都重拉一遍既慢又闪，
 * 所以列表与加载态放在模块作用域，只有显式 `refresh()` 才会重新拉。
 * 新建/归档/删除项目后通过 `rememberActiveProject` / `patchActiveProject` /
 * `forgetActiveProject` 就地同步这份列表，不等下一次全量刷新。
 */
const projects = ref<ResearchProject[]>([])
const loading = ref(false)
const loadFailed = ref(false)
let loadedOnce = false
let loadPromise: Promise<void> | null = null
/** 本轮会话里新建、但服务端列表可能还没返回的项目（避免在途列表响应把新项目冲掉）。 */
const locallyCreatedIds = new Set<string>()

export async function ensureProjects(): Promise<void> {
  if (loadedOnce) return
  if (loadPromise) return loadPromise
  loading.value = true
  loadFailed.value = false
  loadPromise = (async () => {
    try {
      const response = await listProjects()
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
      projects.value = projects.value.filter(item => locallyCreatedIds.has(item.id))
      loadFailed.value = true
    } finally {
      loading.value = false
      loadPromise = null
    }
  })()
  return loadPromise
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

/** 测试隔离用：清空模块级共享状态。 */
export function resetActiveProjectState(): void {
  projects.value = []
  loading.value = false
  loadFailed.value = false
  loadedOnce = false
  loadPromise = null
  locallyCreatedIds.clear()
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
   */
  async function switchProject(projectId: string): Promise<void> {
    if (!projectId || projectId === activeProjectId.value) return
    const target = resolveProjectSwitchTarget(
      {
        name: typeof route.name === 'string' ? route.name : null,
        path: route.path,
        params: route.params as Record<string, unknown>,
        query: route.query as Record<string, unknown>
      },
      projectId
    )
    await router.push(target as Parameters<typeof router.push>[0])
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
