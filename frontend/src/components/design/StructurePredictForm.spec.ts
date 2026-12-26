import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import i18n from '@/locales'

vi.mock('@/api/targets', () => ({ predictStructure: vi.fn() }))
vi.mock('@/api/projects', () => ({
  listProjects: vi.fn().mockImplementation(async () => ({
    data: { items: [{ id: 'p1', name: 'Project 1', role: 'owner', status: 'active' }] }
  }))
}))
vi.mock('@/composables/useTaskCompletion', () => ({ waitForTaskCompletion: vi.fn() }))

import { predictStructure } from '@/api/targets'
import { waitForTaskCompletion } from '@/composables/useTaskCompletion'
import StructurePredictForm from './StructurePredictForm.vue'

describe('StructurePredictForm', () => {
  beforeEach(() => {
    vi.mocked(predictStructure).mockReset()
    vi.mocked(waitForTaskCompletion).mockReset()
  })

  it('emits a friendly error when the prediction task fails', async () => {
    vi.mocked(predictStructure).mockResolvedValue({ data: { task_id: 't1' } } as never)
    vi.mocked(waitForTaskCompletion).mockResolvedValue({ status: 'failure', ok: false } as never)
    const w = mount(StructurePredictForm, { props: { proteinId: 'protein-1', projectId: 'p1' }, global: { plugins: [i18n] } })
    await flushPromises()
    await w.find('[data-testid="structure-predict-submit"]').trigger('click')
    await flushPromises()
    await new Promise(r => setTimeout(r))
    await flushPromises()
    const events = w.emitted('error')
    expect(events?.length).toBe(1)
    expect(events![0]![0]).toBe('结构预测任务提交失败')
  })

  it('blocks submit when the project role cannot write (viewer) and shows the reason', async () => {
    const { listProjects } = await import('@/api/projects')
    vi.mocked(listProjects).mockResolvedValueOnce({
      data: { items: [{ id: 'p1', name: 'Project 1', role: 'viewer', status: 'active' }] }
    } as never)
    const w = mount(StructurePredictForm, {
      props: { proteinId: 'protein-1', projectId: 'p1' },
      global: { plugins: [i18n] }
    })
    await flushPromises()
    expect(w.find('[data-testid="structure-access-notice"]').text()).toContain(
      i18n.global.t('tools.access.writeForbidden')
    )
    await w.find('[data-testid="structure-predict-submit"]').trigger('click')
    await flushPromises()
    expect(predictStructure).not.toHaveBeenCalled()
  })

  it('drops a stale prediction receipt after project/structure context changes', async () => {
    let resolvePredict: (value: unknown) => void = () => undefined
    vi.mocked(predictStructure).mockImplementation(
      () => new Promise(resolve => { resolvePredict = resolve }) as never
    )
    const w = mount(StructurePredictForm, {
      props: { proteinId: 'protein-1', projectId: 'p1' },
      global: { plugins: [i18n] }
    })
    await flushPromises()
    await w.find('[data-testid="structure-predict-submit"]').trigger('click')
    await flushPromises()
    expect(predictStructure).toHaveBeenCalledTimes(1)

    await w.setProps({ projectId: 'p2' })
    await flushPromises()
    resolvePredict({ data: { task_id: 'task-stale' } })
    await flushPromises()

    expect(waitForTaskCompletion).not.toHaveBeenCalled()
    expect(w.emitted('submitted')).toBeUndefined()
    expect(w.emitted('completed')).toBeUndefined()
  })
})
