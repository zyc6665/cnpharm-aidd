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
import {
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

    patchActiveProject('p1', { status: 'archived' })
    expect(getActiveProjectList().find(item => item.id === 'p1')?.status).toBe('archived')

    forgetActiveProject('p2')
    expect(getActiveProjectList().map(item => item.id)).toEqual(['p1'])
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
})
