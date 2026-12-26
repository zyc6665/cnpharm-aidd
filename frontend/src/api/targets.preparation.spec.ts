import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lookupStructurePreparationTasks, PREPARATION_TASK_LOOKUP_LIMIT } from './targets'

const taskApi = vi.hoisted(() => ({
  getTaskList: vi.fn(),
  getTaskDetail: vi.fn()
}))
vi.mock('@/api/tasks', () => taskApi)

describe('lookupStructurePreparationTasks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('按项目 + 准备工具 + 结构 id 前 8 位查列表，再逐个取详情', async () => {
    taskApi.getTaskList.mockResolvedValue({
      data: {
        items: [
          { id: 'task-1', status: 'failure' },
          { id: 'task-2', status: 'running' }
        ],
        total: 2
      }
    })
    taskApi.getTaskDetail
      .mockResolvedValueOnce({
        data: {
          id: 'task-1',
          status: 'failure',
          domain: { kind: 'structure_preparation', structure_id: 'abcdef12-0000' }
        }
      })
      .mockResolvedValueOnce({
        data: {
          id: 'task-2',
          status: 'running',
          domain: { kind: 'structure_preparation', structure_id: 'abcdef12-9999' }
        }
      })

    const result = await lookupStructurePreparationTasks('project-1', 'abcdef12-0000-aaaa')

    expect(taskApi.getTaskList).toHaveBeenCalledWith(
      {
        project_id: 'project-1',
        tool_slugs: ['protein-preparation'],
        keyword: 'abcdef12',
        page: 1,
        page_size: PREPARATION_TASK_LOOKUP_LIMIT
      },
      { silent: true, retry: 1 }
    )
    expect(taskApi.getTaskDetail).toHaveBeenCalledWith('task-1', { silent: true, retry: 1 })
    expect(taskApi.getTaskDetail).toHaveBeenCalledWith('task-2', { silent: true, retry: 1 })
    expect(result.truncated).toBe(false)
    expect(result.tasks.map(task => task.id)).toEqual(['task-1', 'task-2'])
  })

  it('候选达到上限或列表总数更多时标记 truncated，供调用方判为未知', async () => {
    taskApi.getTaskList.mockResolvedValue({
      data: {
        items: [{ id: 'task-1', status: 'running' }],
        total: 5
      }
    })
    taskApi.getTaskDetail.mockResolvedValue({ data: { id: 'task-1', status: 'running' } })
    const result = await lookupStructurePreparationTasks('project-1', 'abcdef12-0000')
    expect(result.truncated).toBe(true)
  })
})
