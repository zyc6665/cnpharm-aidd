import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n from '@/locales'
import TaskContextBar from './TaskContextBar.vue'
import { MOLECULE_GENERATION_TOOL_SLUG, POCKET_PREDICT_TOOL_SLUG } from '@/types/design'

const push = vi.hoisted(() => vi.fn())
const currentRoute = vi.hoisted(() => ({
  value: {
    params: {} as Record<string, string>,
    query: {} as Record<string, unknown>
  }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push, currentRoute })
}))

vi.mock('@/api/tasks', () => ({
  getTaskDetail: vi.fn()
}))

const stubs = {
  RouterLink: {
    props: ['to'],
    template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
  }
}

function mountBar(props: Record<string, unknown>) {
  return mount(TaskContextBar, {
    props: props as never,
    global: {
      plugins: [i18n],
      stubs
    }
  })
}

describe('TaskContextBar', () => {
  beforeEach(() => {
    push.mockReset()
    currentRoute.value.params = {}
    currentRoute.value.query = {}
    window.history.replaceState({}, '', '/')
  })

  it('shows the result switch for a task with a dedicated result page', () => {
    const wrapper = mountBar({
      taskId: 't1',
      active: 'detail',
      task: {
        id: 't1',
        name: '分子生成',
        status: 'success',
        tool_slug: MOLECULE_GENERATION_TOOL_SLUG
      }
    })

    expect(wrapper.find('[data-testid="task-context-result"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="task-context-back"]').exists()).toBe(true)
  })

  it('shows the result switch for structure and pocket tasks too', () => {
    const wrapper = mountBar({
      taskId: 't2',
      active: 'detail',
      task: {
        id: 't2',
        name: '口袋预测',
        status: 'success',
        tool_slug: POCKET_PREDICT_TOOL_SLUG
      }
    })

    expect(wrapper.find('[data-testid="task-context-result"]').exists()).toBe(true)
  })

  it('navigates to the dedicated result page when switching views', async () => {
    const wrapper = mountBar({
      taskId: 't3',
      active: 'detail',
      task: {
        id: 't3',
        name: '分子生成',
        status: 'success',
        tool_slug: MOLECULE_GENERATION_TOOL_SLUG
      }
    })

    await wrapper.find('[data-testid="task-context-result"]').trigger('click')
    expect(push).toHaveBeenCalledWith('/tasks/t3/result')
  })

  it('returns to global task center when query.from points to /tasks and hides duplicate all-tasks link', () => {
    currentRoute.value.params = { projectId: 'p1' }
    currentRoute.value.query = { from: '/tasks?view=running&q=vina' }
    const wrapper = mountBar({
      taskId: 't4',
      active: 'result',
      task: {
        id: 't4',
        name: 'Vina 对接',
        status: 'success',
        project_id: 'p1',
        tool_slug: MOLECULE_GENERATION_TOOL_SLUG
      }
    })

    const back = wrapper.get('[data-testid="task-context-back"]')
    expect(back.attributes('href')).toBe('/tasks?view=running&q=vina')
    expect(back.text()).toContain('返回全部任务')
    expect(wrapper.find('[data-testid="task-context-all-tasks"]').exists()).toBe(false)
  })

  it('shows separate project-tasks back link and all-tasks exit when opened inside project scope', () => {
    currentRoute.value.params = { projectId: 'p1' }
    currentRoute.value.query = {}
    const wrapper = mountBar({
      taskId: 't5',
      active: 'result',
      task: {
        id: 't5',
        name: 'Vina 对接',
        status: 'success',
        project_id: 'p1',
        tool_slug: MOLECULE_GENERATION_TOOL_SLUG
      }
    })

    const back = wrapper.get('[data-testid="task-context-back"]')
    expect(back.attributes('href')).toBe('/projects/p1/tasks')
    expect(back.text()).toContain('返回本项目任务')
    const allTasks = wrapper.get('[data-testid="task-context-all-tasks"]')
    expect(allTasks.attributes('href')).toBe('/tasks')
    expect(allTasks.text()).toContain('查看全部任务')
  })

  it('preserves query.from when switching from result back to detail', async () => {
    currentRoute.value.params = { projectId: 'p1' }
    currentRoute.value.query = { from: '/tasks?q=vina', view: 'all' }
    const wrapper = mountBar({
      taskId: 't6',
      active: 'result',
      task: {
        id: 't6',
        name: 'Vina 对接',
        status: 'success',
        project_id: 'p1',
        tool_slug: MOLECULE_GENERATION_TOOL_SLUG
      }
    })

    await wrapper.get('[data-testid="task-context-detail"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      path: '/projects/p1/tasks/t6',
      query: { from: '/tasks?q=vina', view: 'all' }
    })
  })
})
