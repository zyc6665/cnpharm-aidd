import { describe, expect, it } from 'vitest'
import {
  PROJECT_VIEW_QUERY_KEYS,
  resolveActiveProjectId,
  resolveProjectSwitchTarget,
  sanitizeProjectSwitchQuery
} from './project-switch'

describe('resolveProjectSwitchTarget', () => {
  it('keeps the tool detail page and adds the project query when switching project', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ToolDetail',
          path: '/tools/tool-1',
          params: { id: 'tool-1' },
          query: {}
        },
        'project-2'
      )
    ).toEqual({
      name: 'ToolDetail',
      params: { id: 'tool-1' },
      query: { project_id: 'project-2' }
    })
  })

  it('keeps the 3D structure viewer page and updates project_id when switching project', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'StructureViewer',
          path: '/viewer',
          params: {},
          query: {}
        },
        'project-2'
      )
    ).toEqual({
      name: 'StructureViewer',
      params: {},
      query: { project_id: 'project-2' }
    })
  })

  it('switches the query project on pages already scoped by project_id, keeping only safe view filters', () => {
    const target = resolveProjectSwitchTarget(
      {
        name: 'Tasks',
        path: '/tasks',
        params: {},
        query: {
          project_id: 'project-1',
          from: 'favorites',
          view: 'running',
          type: 'design',
          file_id: 'file-old',
          candidate_set_id: 'set-old',
          target_id: 'target-old',
          protein_id: 'protein-old',
          structure_id: 'structure-old',
          pocket_id: 'pocket-old',
          ligand_file_id: 'ligand-old',
          receptor_file_id: 'receptor-old',
          receptor_filename: 'receptor.pdb',
          filename: 'old.csv',
          artifact_id: 'artifact-old',
          task_id: 'task-old',
          workflow_run_id: 'run-old',
          center_x: '1.5',
          return_to: '/projects/project-1',
          source: 'result'
        }
      },
      'project-2'
    )
    expect(target).toEqual({
      path: '/tasks',
      query: { project_id: 'project-2', view: 'running', type: 'design' }
    })
  })

  it('falls back to the project overview for unrelated pages', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'Workspace',
          path: '/workspace',
          params: {},
          query: {}
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2' })
  })

  it('replaces path project id, removes conflicting query project_id and old resource params', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ProjectTargets',
          path: '/projects/project-1/targets',
          params: { projectId: 'project-1' },
          query: {
            project_id: 'project-1',
            prepare: '1',
            target_id: 'target-old',
            from: 'project-overview'
          }
        },
        'project-2'
      )
    ).toEqual({
      name: 'ProjectTargets',
      params: { projectId: 'project-2' },
      query: { prepare: '1' }
    })
  })

  it('lands project-scoped resource detail paths on safe pages of the new project', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ProjectTaskDetail',
          path: '/projects/project-1/tasks/task-old',
          params: { projectId: 'project-1', id: 'task-old' },
          query: { file_id: 'file-old', view: 'running' }
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/tasks', query: { view: 'running' } })

    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ProjectResultDetail',
          path: '/projects/project-1/results/task-old',
          params: { projectId: 'project-1', taskId: 'task-old' },
          query: { project_id: 'project-1' }
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/results', query: {} })
  })

  it('lands non-project resource detail paths on safe pages under the new project', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'StructureDetail',
          path: '/structures/struct-old',
          params: { structureId: 'struct-old' },
          query: { project_id: 'project-1', structure_id: 'struct-old', focus: 'pocket' }
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/targets', query: { focus: 'pocket' } })

    expect(
      resolveProjectSwitchTarget(
        {
          name: 'CandidateDetail',
          path: '/candidates/cand-old',
          params: { candidateId: 'cand-old' },
          query: { from: 'project-1' }
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/candidates', query: {} })

    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ResultDetail',
          path: '/results/task-old',
          params: { taskId: 'task-old' },
          query: { artifact_id: 'artifact-old' }
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/tasks', query: {} })

    expect(
      resolveProjectSwitchTarget(
        {
          name: 'WorkflowRunDetail',
          path: '/workflow/runs/run-old',
          params: { runId: 'run-old' },
          query: {}
        },
        'project-2'
      )
    ).toEqual({ path: '/projects/project-2/workflow', query: {} })
  })

  it('keeps tool page on design/tool pages and clears old project prefill params', () => {
    expect(
      resolveProjectSwitchTarget(
        {
          name: 'MoleculeGeneration',
          path: '/design/molecules',
          params: {},
          query: {
            project_id: 'project-1',
            target_id: 'target-old',
            protein_id: 'protein-old',
            structure_id: 'structure-old',
            pocket_id: 'pocket-old',
            tool: 'autodock',
            focus: 'pocket'
          }
        },
        'project-2'
      )
    ).toEqual({
      path: '/design/molecules',
      query: { project_id: 'project-2', tool: 'autodock', focus: 'pocket' }
    })

    expect(
      resolveProjectSwitchTarget(
        {
          name: 'ToolDetail',
          path: '/tools/autodock',
          params: { id: 'autodock' },
          query: { project_id: 'project-1', file_id: 'file-old', file: 'old', type: 'docking' }
        },
        'project-2'
      )
    ).toEqual({
      path: '/tools/autodock',
      query: { project_id: 'project-2', type: 'docking' }
    })
  })
})

describe('sanitizeProjectSwitchQuery', () => {
  it('only keeps the safe view filter whitelist and skips empty values', () => {
    const query: Record<string, unknown> = {
      view: 'running',
      scope: 'design',
      artifact_filter: 'molp_pc',
      prepare: '1',
      file_id: 'file-1',
      unknown_flag: '1',
      empty: undefined,
      nullable: null
    }
    const sanitized = sanitizeProjectSwitchQuery(query, 'project-9')
    expect(sanitized).toEqual({
      view: 'running',
      scope: 'design',
      artifact_filter: 'molp_pc',
      prepare: '1',
      project_id: 'project-9'
    })
    expect(
      Object.keys(sanitized).every(
        key => key === 'project_id' || (PROJECT_VIEW_QUERY_KEYS as readonly string[]).includes(key)
      )
    ).toBe(true)
  })
})

describe('resolveActiveProjectId', () => {
  it('prefers the path param and falls back to the query param', () => {
    expect(
      resolveActiveProjectId({ projectId: 'path-project' }, { project_id: 'query-project' })
    ).toBe('path-project')
    expect(resolveActiveProjectId({}, { project_id: 'query-project' })).toBe('query-project')
    expect(resolveActiveProjectId({}, {})).toBe('')
  })
})
