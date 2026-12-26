import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ResearchProject } from '@/types/projects'

const routerMock = vi.hoisted(() => ({
  pushed: [] as unknown[],
  route: {
    name: 'ProjectTargets',
    path: '/projects/p1/targets',
    params: { projectId: 'p1' } as Record<string, unknown>,
    query: {} as Record<string, unknown>
  }
}))

vi.mock('vue-router', () => ({
  useRoute: () => routerMock.route,
  useRouter: () => ({
    push: async (target: unknown) => {
      routerMock.pushed.push(target)
    }
  })
}))
vi.mock('@/api/projects', () => ({ listProjects: vi.fn() }))

import { listProjects } from '@/api/projects'
import { clearAuthStorage } from '@/utils/auth-storage'
import {
  LAST_PROJECT_STORAGE_KEY,
  PROJECT_LIST_CACHE_TTL_MS,
  ensureProjects,
  forgetActiveProject,
  getActiveProjectList,
  patchActiveProject,
  refresh,
  rememberActiveProject,
  resetActiveProjectState,
  useActiveProject
} from './useActiveProject'

function project(id: string, name: string, status = 'active'): ResearchProject {
  return {
    id,
    organization_id: 'o1',
    created_by: 'u1',
    name,
    goal: '',
    status: status as ResearchProject['status'],
    model_policy: {},
    data_policy: {},
    role: 'owner',
    membership: { id: `m-${id}`, role: 'owner' },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }
}

describe('useActiveProject 共享项目状态', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetActiveProjectState()
    routerMock.pushed = []
    routerMock.route.params = { projectId: 'p1' }
    routerMock.route.query = {}
  })

  it('remember / patch / forget 就地同步共享项目列表', () => {
    rememberActiveProject(project('p1', '甲项目'))
    rememberActiveProject(project('p2', '乙项目'))
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p2', 'p1'])

    rememberActiveProject(project('p2', '乙项目（改名）'))
    expect(getActiveProjectList().find(item => item.id === 'p2')?.name).toBe('乙项目（改名）')

    // 归档项目不再出现在共享选择列表（与默认 listProjects 口径一致）。
    patchActiveProject('p1', { status: 'archived' })
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p2'])

    forgetActiveProject('p2')
    expect(getActiveProjectList()).toEqual([])
  })

  it('standards#7 创建后立即归档不会被 pendingCreated 保留，恢复后可重新写回', async () => {
    rememberActiveProject(project('temp', '临时项目'))
    rememberActiveProject(project('p1', '甲项目'))
    patchActiveProject('temp', { status: 'archived' })
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p1'])

    vi.mocked(listProjects).mockResolvedValue({ data: { items: [project('p1', '甲项目')] } } as never)
    await refresh()
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p1'])

    rememberActiveProject(project('temp', '临时项目'), { markCreated: false })
    rememberActiveProject({ ...project('temp', '临时项目'), status: 'active' }, { markCreated: false })
    expect(getActiveProjectList().map(item => item.id)).toEqual(['temp', 'p1'])
  })

  it('standards#6/#7 刷新失败保留已有列表与安全错误原因，不影响项目选项', async () => {
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [project('p2', '乙项目')] }
    } as never)
    await ensureProjects()
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p2'])

    const businessError = {
      message: 'Request failed with status code 503',
      response: { data: { message: '项目服务暂时不可用，请稍后重试' } }
    }
    vi.mocked(listProjects).mockRejectedValueOnce(businessError)
    await refresh()

    const { loading, loadFailed, loadError, projectOptions } = useActiveProject()
    expect(loading.value).toBe(false)
    expect(loadFailed.value).toBe(true)
    expect(loadError.value).toEqual(businessError)
    // 旧快照保留：侧栏/页内选择器与七入口不因一次刷新失败消失。
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p2'])
    expect(projectOptions.value).toEqual([{ value: 'p2', label: '乙项目' }])
  })

  it('standards#7 服务端项目列表缓存有有效期并在过期后重新拉取，选项排除归档项', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    vi.mocked(listProjects).mockResolvedValue({
      data: {
        items: [project('p1', '甲项目'), { ...project('p2', '乙项目'), status: 'archived' }]
      }
    } as never)

    await ensureProjects()
    expect(listProjects).toHaveBeenCalledTimes(1)
    expect(useActiveProject().projectOptions.value).toEqual([{ value: 'p1', label: '甲项目' }])

    await ensureProjects()
    expect(listProjects).toHaveBeenCalledTimes(1)

    nowSpy.mockReturnValue(1_000_000 + PROJECT_LIST_CACHE_TTL_MS + 1)
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [project('p3', '丙项目')] }
    } as never)
    await ensureProjects()
    expect(listProjects).toHaveBeenCalledTimes(2)
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p3'])
    nowSpy.mockRestore()
  })

  it('创建项目后列表请求才返回，新项目不会被在途响应冲掉', async () => {
    let resolveList!: (value: unknown) => void
    vi.mocked(listProjects).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveList = resolve
        }) as never
    )
    const pending = ensureProjects()
    rememberActiveProject(project('new-id', '新建项目'))
    resolveList({ data: { items: [project('p1', '甲项目')] } })
    await pending

    expect(getActiveProjectList().map(item => item.id)).toEqual(['new-id', 'p1'])
    // 下一次服务端列表包含新项目后，不再需要本地兜底。
    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [project('p1', '甲项目'), project('new-id', '新建项目')] }
    } as never)
    await refresh()
    expect(getActiveProjectList().map(item => item.id).sort()).toEqual(['new-id', 'p1'])
  })

  it('按路由解析当前项目，switchProject 留在当前界面', async () => {
    const { activeProjectId, activeProjectName, switchProject } = useActiveProject()
    expect(activeProjectId.value).toBe('p1')
    rememberActiveProject(project('p1', '甲项目'))
    expect(activeProjectName.value).toBe('甲项目')

    await switchProject('p2')
    expect(routerMock.pushed[routerMock.pushed.length - 1]).toMatchObject({
      name: 'ProjectTargets',
      params: { projectId: 'p2' }
    })
  })

  it('会话清理（退出/换用户）清空列表、本地新建集合与旧选择，并丢弃旧在途响应', async () => {
    const { loading, loadFailed } = useActiveProject()
    localStorage.setItem(LAST_PROJECT_STORAGE_KEY, 'old-project')
    let resolveOld!: (value: unknown) => void
    vi.mocked(listProjects).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveOld = resolve
        }) as never
    )
    const oldRequest = ensureProjects()
    rememberActiveProject(project('created-by-old', '旧用户新建项目'))
    expect(getActiveProjectList().map(item => item.id)).toEqual(['created-by-old'])

    // 认证链路既有清理广播：不改认证链路，只监听 AUTH_CLEARED_EVENT。
    clearAuthStorage()

    expect(getActiveProjectList()).toEqual([])
    expect(localStorage.getItem(LAST_PROJECT_STORAGE_KEY)).toBeNull()
    expect(loading.value).toBe(false)

    // 新用户登录后发起新的列表请求；旧用户的迟到响应不能回填，也不能清掉新请求的 loading。
    let resolveNew!: (value: unknown) => void
    vi.mocked(listProjects).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveNew = resolve
        }) as never
    )
    const newRequest = ensureProjects()
    resolveOld({
      data: {
        items: [
          project('old-only', '旧用户项目'),
          project('created-by-old', '旧用户新建项目')
        ]
      }
    })
    await oldRequest
    expect(getActiveProjectList()).toEqual([])
    expect(loading.value).toBe(true)

    resolveNew({ data: { items: [project('new-user-project', '新用户项目')] } })
    await newRequest
    // locallyCreatedIds 已被清理：旧用户新建项目不会再被合并回来。
    expect(getActiveProjectList().map(item => item.id)).toEqual(['new-user-project'])
    expect(loading.value).toBe(false)
    expect(loadFailed.value).toBe(false)
  })

  it('列表加载失败后 refresh 重试成功恢复列表与 loaded 状态', async () => {
    const { loading, loadFailed } = useActiveProject()
    vi.mocked(listProjects).mockRejectedValueOnce(new Error('network'))
    await ensureProjects()
    expect(loadFailed.value).toBe(true)
    expect(loading.value).toBe(false)
    expect(getActiveProjectList()).toEqual([])

    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [project('p2', '乙项目')] }
    } as never)
    await refresh()
    expect(loadFailed.value).toBe(false)
    expect(loading.value).toBe(false)
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p2'])
  })

  it('列表实现同步抛错时不会卡住后续重试', async () => {
    const { loadFailed } = useActiveProject()
    vi.mocked(listProjects).mockImplementationOnce(() => {
      throw new Error('sync failure')
    })
    await ensureProjects()
    expect(loadFailed.value).toBe(true)

    vi.mocked(listProjects).mockResolvedValue({
      data: { items: [project('p3', '丙项目')] }
    } as never)
    await refresh()
    expect(loadFailed.value).toBe(false)
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p3'])
  })
})
