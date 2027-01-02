import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import TaskOutputSummary from './TaskOutputSummary.vue'
import type { Task } from '@/types/models'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('@/utils/protected-file-access', () => ({
  fetchProtectedFileText: vi.fn(),
  triggerProtectedFileDownload: vi.fn()
}))

const baseTask: Task = {
  id: 'task-1',
  tool_id: 'tool-1',
  status: 'success',
  progress: 100,
  created_at: '2026-09-08T00:00:00Z',
  outputs: {
    result: null,
    file_ids: [],
    output_type: 'json'
  },
  output_files: []
}

const stubs = {
  AButton: { template: '<button><slot /></button>' },
  DownloadOutlined: true,
  FileOutlined: true,
  JsonResultRenderer: { template: '<div data-testid="json-result-renderer" />' }
}

describe('TaskOutputSummary', () => {
  it('shows MolP-PC scientific attachment refs from the full task result', () => {
    const task: Task = {
      ...baseTask,
      output_data: { success: true },
      outputs: {
        result: {
          result: { success: true },
          standard_result: {
            result_version: 'aidd.platform/result',
            artifacts: {
              report: {
                type: 'run_report@1',
                metadata: {
                  model_card_ref: 'example/MolP-PC/tool-package-v2/docs/model-card.md',
                  verification_record_ref:
                    'example/MolP-PC/tool-package-v2/docs/verification-record.md',
                  evidence_level: 'engineering_smoke_only'
                }
              }
            }
          }
        },
        file_ids: [],
        output_type: 'json'
      }
    }

    const wrapper = mount(TaskOutputSummary, {
      props: { task },
      global: { stubs }
    })

    const attachments = wrapper.get('[data-testid="task-scientific-attachments"]')
    expect(attachments.text()).toContain('tasks.scientificAttachments')
    expect(attachments.text()).toContain('example/MolP-PC/tool-package-v2/docs/model-card.md')
    expect(attachments.text()).toContain(
      'example/MolP-PC/tool-package-v2/docs/verification-record.md'
    )
    expect(attachments.text()).toContain('engineering_smoke_only')
  })

  it('does not show MolP-PC CSV export button for GROMACS MD analysis CSV outputs', () => {
    const mdTask: Task = {
      ...baseTask,
      tool_slug: 'gromacs-md',
      output_files: [
        {
          id: 'f-1',
          filename: 'analysis.csv',
          original_name: 'analysis.csv',
          size: 512,
          url: '/api/v1/files/f-1/download'
        },
        {
          id: 'f-2',
          filename: 'contacts.csv',
          original_name: 'contacts.csv',
          size: 256,
          url: '/api/v1/files/f-2/download'
        }
      ]
    }
    const wrapper = mount(TaskOutputSummary, {
      props: { task: mdTask },
      global: { stubs }
    })
    expect(wrapper.text()).not.toContain('tasks.exportMolpPcCsv')
  })

  it('hides MolP-PC CSV export button for rdkit-properties and shows it for molp-pc-property-prediction', () => {
    const rdkitTask: Task = {
      ...baseTask,
      tool_slug: 'rdkit-properties',
      output_files: [
        {
          id: 'f-prop',
          filename: 'properties.csv',
          original_name: 'properties.csv',
          size: 512,
          url: '/api/v1/files/f-prop/download'
        }
      ]
    }
    const rdkitWrapper = mount(TaskOutputSummary, {
      props: { task: rdkitTask },
      global: { stubs }
    })
    expect(rdkitWrapper.text()).not.toContain('tasks.exportMolpPcCsv')

    const molpTask: Task = {
      ...baseTask,
      tool_slug: 'molp-pc-property-prediction',
      output_files: [
        {
          id: 'f-molp',
          filename: 'predictions.csv',
          original_name: 'predictions.csv',
          size: 512,
          url: '/api/v1/files/f-molp/download'
        }
      ]
    }
    const molpWrapper = mount(TaskOutputSummary, {
      props: { task: molpTask },
      global: { stubs }
    })
    expect(molpWrapper.text()).toContain('tasks.exportMolpPcCsv')
  })
})
