import { describe, it, expect, beforeEach } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { resolveProjectSwitchTarget } from './project-switch'

const Empty = { template: '<div />' }

function createProjectSwitchRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/workspace', name: 'Workspace', component: Empty },
      { path: '/tasks', name: 'Tasks', component: Empty },
      { path: '/design', name: 'DesignPipeline', component: Empty },
      { path: '/design/molecules', name: 'MoleculeGeneration', component: Empty },
      { path: '/projects/:projectId', name: 'ProjectOverview', component: Empty },
      { path: '/projects/:projectId/targets', name: 'ProjectTargets', component: Empty },
      { path: '/projects/:projectId/tasks', name: 'ProjectTasks', component: Empty },
      { path: '/projects/:projectId/tasks/:id', name: 'ProjectTaskDetail', component: Empty },
      { path: '/projects/:projectId/tasks/:id/result', name: 'ProjectTaskResult', component: Empty },
      { path: '/projects/:projectId/results', name: 'ProjectResults', component: Empty },
      { path: '/projects/:projectId/results/:taskId', name: 'ProjectResultDetail', component: Empty },
      { path: '/projects/:projectId/workflow', name: 'ProjectWorkflow', component: Empty },
      { path: '/structures/:structureId', name: 'StructureDetail', component: Empty },
      { path: '/targets/:targetId', name: 'TargetDetail', component: Empty },
      { path: '/candidates/:candidateId', name: 'CandidateDetail', component: Empty },
      { path: '/results/:taskId', name: 'ResultDetail', component: Empty },
      { path: '/tools/:id', name: 'ToolDetail', component: Empty }
    ]
  })
}

async function switchTo(router: Router, projectId: string) {
  const current = router.currentRoute.value
  const target = resolveProjectSwitchTarget(
    {
      name: typeof current.name === 'string' ? current.name : null,
      path: current.path,
      params: current.params as Record<string, unknown>,
      query: current.query as Record<string, unknown>
    },
    projectId
  )
  await router.push(target as Parameters<Router['push']>[0])
  return router.currentRoute.value
}

describe('真实路由切项目清理', () => {
  let router: Router

  beforeEach(() => {
    router = createProjectSwitchRouter()
  })

  it('查询参数页保留安全视图筛选，清掉旧项目预填/产物/来源参数', async () => {
    await router.push({
      path: '/design/molecules',
      query: {
        project_id: 'p1',
        tool: 'autodock',
        focus: 'pocket',
        file_id: 'file-old',
        candidate_set_id: 'set-old',
        target_id: 'target-old',
        protein_id: 'protein-old',
        structure_id: 'structure-old',
        pocket_id: 'pocket-old',
        ligand_file_id: 'ligand-old',
        receptor_file_id: 'receptor-old',
        center_x: '1.2',
        from: 'result',
        return_to: '/projects/p1'
      }
    })
    const next = await switchTo(router, 'p2')
    expect(next.path).toBe('/design/molecules')
    expect(next.query).toEqual({ project_id: 'p2', tool: 'autodock', focus: 'pocket' })
  })

  it('路径参数页换项目后 query 不再携带冲突的 project_id 与旧资源参数', async () => {
    await router.push({
      path: '/projects/p1/targets',
      query: { project_id: 'p1', prepare: '1', target_id: 'target-old', from: 'overview' }
    })
    const next = await switchTo(router, 'p2')
    expect(next.path).toBe('/projects/p2/targets')
    expect(next.query).toEqual({ prepare: '1' })
    expect(next.fullPath).not.toContain('project_id')
    expect(next.fullPath).not.toContain('target_id')
  })

  it('含旧资源的详情路径落到新项目安全页面，路径与 query 不冲突', async () => {
    await router.push({
      path: '/projects/p1/tasks/task-old',
      query: { file_id: 'file-old', view: 'running' }
    })
    let next = await switchTo(router, 'p2')
    expect(next.path).toBe('/projects/p2/tasks')
    expect(next.query).toEqual({ view: 'running' })
    expect(next.params.projectId).toBe('p2')

    await router.push({ path: '/structures/struct-old', query: { structure_id: 'struct-old', from: 'p1' } })
    next = await switchTo(router, 'p2')
    expect(next.path).toBe('/projects/p2/targets')
    expect(next.query).toEqual({})

    await router.push({ path: '/results/task-old', query: { project_id: 'p1', artifact_id: 'a-old' } })
    next = await switchTo(router, 'p2')
    expect(next.path).toBe('/projects/p2/tasks')
    expect(next.query).toEqual({})
  })

  it('工具详情页留在原工具并清掉旧项目产物参数', async () => {
    await router.push({
      path: '/tools/autodock',
      query: { project_id: 'p1', file_id: 'file-old', filename: 'old.csv', type: 'docking', from: 'result' }
    })
    const next = await switchTo(router, 'p2')
    expect(next.path).toBe('/tools/autodock')
    expect(next.query).toEqual({ project_id: 'p2', type: 'docking' })
  })
})
