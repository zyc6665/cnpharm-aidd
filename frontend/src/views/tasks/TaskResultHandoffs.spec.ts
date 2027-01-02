import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StructureTaskResult from './StructureTaskResult.vue'
import PocketTaskResult from './PocketTaskResult.vue'

const { push, listTaskPockets, listPocketResidues, getStructure } = vi.hoisted(() => ({
  push: vi.fn(),
  listTaskPockets: vi.fn(),
  listPocketResidues: vi.fn(),
  getStructure: vi.fn(),
}))

vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/api/tasks', () => ({ listTaskPockets }))
vi.mock('@/api/targets', () => ({ listPocketResidues, getStructure }))

const stubs = {
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  TaskContextBar: true,
  ResultVisualizationPanel: true,
  TaskOutputSummary: true,
  AppEmptyState: true,
  ResultDisclaimer: true,
  PocketComplexViewer: true,
  PocketResiduePanel: true,
  'a-space': { template: '<div><slot /></div>' },
  'a-row': { template: '<div><slot /></div>' },
  'a-col': { template: '<div><slot /></div>' },
  'a-card': { template: '<div><slot /><slot name="extra" /></div>' },
  'a-statistic': true,
  'a-spin': { template: '<div><slot /></div>' },
  'a-select': true,
  'a-table': true,
  'a-button': {
    inheritAttrs: false,
    emits: ['click'],
    template: '<button v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>',
  },
}

describe('StructureTaskResult and PocketTaskResult downstream handoffs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listPocketResidues.mockResolvedValue({ data: { items: [] } })
    getStructure.mockResolvedValue({ data: { id: 'struct-1', protein_id: 'prot-1' } })
  })

  it('StructureTaskResult navigates to pocket prediction, molecule generation and screening with context', async () => {
    const task = {
      id: 'task-struct-1',
      project_id: 'proj-1',
      status: 'success',
      outputs: { result: { metrics: { structure_id: 'struct-1' } } },
      output_files: [{ id: 'f1', filename: 'model.pdb' }],
    } as never

    const wrapper = mount(StructureTaskResult, {
      props: { task, taskId: 'task-struct-1' },
      global: { stubs },
    })

    await wrapper.get('[data-testid="structure-result-go-pockets"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      path: '/structures/struct-1/pockets',
      query: { project_id: 'proj-1' },
    })

    await wrapper.get('[data-testid="structure-result-go-generation"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'MoleculeGeneration',
      query: { project_id: 'proj-1', structure_id: 'struct-1' },
    })

    await wrapper.get('[data-testid="structure-result-go-screening"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'ScreenConfig',
      query: { project_id: 'proj-1', structure_id: 'struct-1' },
    })
  })

  it('PocketTaskResult navigates to molecule generation, screening, peptide design and pocket management', async () => {
    listTaskPockets.mockResolvedValue({
      data: {
        items: [
          {
            id: 'pocket-1',
            structure_id: 'struct-1',
            rank: 1,
            score: 0.9,
            volume: 420,
            residue_count: 19,
            selected: true,
            task_id: 'task-pocket-1',
            project_id: 'proj-1',
            target_id: 'target-1',
          },
        ],
      },
    })

    const task = {
      id: 'task-pocket-1',
      project_id: 'proj-1',
      status: 'success',
      output_files: [{ id: 'f1', filename: 'pocket.pdb' }],
    } as never

    const wrapper = mount(PocketTaskResult, {
      props: { task, taskId: 'task-pocket-1' },
      global: { stubs },
    })
    await flushPromises()

    await wrapper.get('[data-testid="pocket-result-go-generation"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'MoleculeGeneration',
      query: {
        structure_id: 'struct-1',
        pocket_id: 'pocket-1',
        project_id: 'proj-1',
        target_id: 'target-1',
        protein_id: 'prot-1',
      },
    })

    await wrapper.get('[data-testid="pocket-result-go-screening"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'ScreenConfig',
      query: {
        structure_id: 'struct-1',
        pocket_id: 'pocket-1',
        project_id: 'proj-1',
        target_id: 'target-1',
        protein_id: 'prot-1',
      },
    })

    await wrapper.get('[data-testid="pocket-result-go-peptide"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      name: 'PeptideDesign',
      query: {
        structure_id: 'struct-1',
        pocket_id: 'pocket-1',
        project_id: 'proj-1',
        target_id: 'target-1',
        protein_id: 'prot-1',
      },
    })

    await wrapper.get('[data-testid="pocket-result-go-manage"]').trigger('click')
    expect(push).toHaveBeenCalledWith({
      path: '/structures/struct-1/pockets',
      query: { project_id: 'proj-1', pocket_id: 'pocket-1' },
    })
  })
})
