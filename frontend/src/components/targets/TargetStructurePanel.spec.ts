import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TargetStructurePanel from './TargetStructurePanel.vue'
import type { StructurePreparationState } from '@/domain/targets/preparation'
import type { ProteinStructureDetail } from '@/types/targets'

enableAutoUnmount(afterEach)

const api = vi.hoisted(() => ({
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  listTargets: vi.fn()
}))
vi.mock('@/api/targets', () => api)

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const stubs = {
  RouterLink: {
    props: ['to'],
    template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
  },
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  ATag: { template: '<span class="tag"><slot /></span>' },
  AAlert: {
    props: ['message'],
    template: '<div role="alert">{{ message }}</div>'
  }
}

function structure(id: string, overrides: Partial<ProteinStructureDetail> = {}): ProteinStructureDetail {
  return {
    id,
    protein_id: 'pr-1',
    source_type: 'IMPORTED',
    structure_urn: `file:${id}`,
    structure_file_id: id,
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: `${id}abcdef1234`,
    plddt_mean: null,
    plddt_urn: null,
    plddt_file_id: null,
    model: { name: 'boltz-2', version: '1.2' },
    tool: { name: 'import', version: '1.0' },
    task_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides
  }
}

function renderPanel(props: {
  states?: Record<string, StructurePreparationState>
  loadingIds?: Record<string, boolean>
  submittingIds?: Record<string, boolean>
  targetId?: string
} = {}) {
  return mount(TargetStructurePanel, {
    props: {
      projectId: 'project-1',
      targetId: props.targetId ?? 't-1',
      preparationStates: props.states ?? {},
      preparationLoadingIds: props.loadingIds ?? {},
      preparationSubmittingIds: props.submittingIds ?? {}
    },
    global: { stubs }
  })
}

describe('TargetStructurePanel (U15/U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        proteins: [
          { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 300, current_version: 2 },
          { id: 'pr-2', target_id: 't-1', name: 'EGFR-Full', seq_length: 1200, current_version: 1 }
        ]
      }
    })
    api.listStructures.mockImplementation(async (proteinId: string) => ({
      data: {
        items: proteinId === 'pr-1' ? [structure('s-1')] : []
      }
    }))
  })

  it('加载靶点下蛋白与结构，展示名称、来源、版本并发出 structures-loaded', async () => {
    const wrapper = renderPanel()
    await flushPromises()

    expect(api.getTarget).toHaveBeenCalledWith('t-1')
    expect(wrapper.emitted('structures-loaded')?.[0]?.[0]).toEqual([
      expect.objectContaining({ id: 's-1' })
    ])
    expect(wrapper.get('[data-testid="tree-structure-name"]').text()).toContain('EGFR-KD')
    expect(wrapper.get('[data-testid="tree-structure-row"]').text()).toContain('s-1')
    expect(wrapper.text()).toContain('boltz-2 1.2')
    expect(wrapper.text()).toContain('targets.prepare.source')
    const links = wrapper.findAll('.router-link').map(link => link.attributes('data-to'))
    expect(links).toContain('/structures/s-1?project_id=project-1')
    expect(links).toContain('/proteins/pr-1/predict?project_id=project-1')
  })

  it('无结构时提示并引导导入；无蛋白时提供新增蛋白入口', async () => {
    api.listStructures.mockResolvedValue({ data: { items: [] } })
    const wrapper = renderPanel()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="tree-protein-no-structures"]')).toHaveLength(2)
    const importButtons = wrapper.findAll('[data-testid="tree-import-structure-button"]')
    expect(importButtons).toHaveLength(2)
    await importButtons[1]!.trigger('click')
    expect(wrapper.emitted('import-structure')?.[0]).toEqual(['pr-2'])
  })

  it('无蛋白时提示并可新增蛋白', async () => {
    api.getTarget.mockResolvedValue({
      data: { id: 't-1', project_id: 'project-1', name: 'EGFR', proteins: [] }
    })
    const wrapper = renderPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="target-tree-no-proteins"]').exists()).toBe(true)
    await wrapper.get('[data-testid="tree-add-protein-button"]').trigger('click')
    expect(wrapper.emitted('add-protein')).toHaveLength(1)
  })

  it('未准备且有结构文件时可直接在行内准备', async () => {
    const wrapper = renderPanel({
      states: { 's-1': { status: 'idle', taskId: null } },
      loadingIds: {},
      submittingIds: {}
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe('idle')
    const button = wrapper.get('[data-testid="tree-prepare-button"]')
    expect(button.text()).toBe('targets.prepare.submit')
    await button.trigger('click')
    expect(wrapper.emitted('prepare')?.[0]?.[0]).toMatchObject({ id: 's-1' })
  })

  it('缺少结构文件时准确说明并禁止准备', async () => {
    api.listStructures.mockResolvedValue({
      data: {
        items: [structure('s-bare', { structure_urn: null, structure_file_id: null })]
      }
    })
    const wrapper = renderPanel({
      states: { 's-bare': { status: 'idle', taskId: null } }
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="tree-missing-file"]').text()).toContain(
      'targets.prepare.missingFileHint'
    )
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
  })

  it('失败可重试、进行中不可重复提交、未知提供核实、就绪可查看结果', async () => {
    const wrapper = renderPanel({
      states: {
        's-1': { status: 'failed', taskId: 'task-fail', taskStatus: 'failure', reason: '坏文件' }
      }
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="tree-prepare-button"]').text()).toBe(
      'targets.prepare.retrySubmit'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain('坏文件')
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-fail'
    )

    await wrapper.setProps({
      preparationStates: {
        's-1': { status: 'preparing', taskId: 'task-run', taskStatus: 'running', progress: 42 }
      }
    })
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="structure-preparation-progress"]').text()).toContain('42')

    await wrapper.setProps({
      preparationStates: {
        's-1': { status: 'unknown', reason: 'lookup_failed', taskId: null, taskStatus: null }
      }
    })
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="structure-preparation-reason"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="structure-preparation-hint"]').text()).toContain(
      'targets.prepare.reason.lookup_failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-center-link"]').attributes('data-to')).toBe(
      '/tasks?project_id=project-1'
    )
    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    expect(wrapper.emitted('recheck')?.[0]?.[0]).toMatchObject({ id: 's-1' })

    await wrapper.setProps({
      preparationStates: {
        's-1': { status: 'ready', taskId: 'task-ok', taskStatus: 'success' }
      }
    })
    expect(wrapper.find('[data-testid="tree-prepare-button"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="structure-ready-result-link"]').attributes('data-to')).toBe(
      '/structures/s-1?project_id=project-1'
    )
  })

  it('部分蛋白的结构加载失败时给出告警，只上报成功加载的结构', async () => {
    api.listStructures
      .mockResolvedValueOnce({ data: { items: [structure('s-1')] } })
      .mockRejectedValueOnce(new Error('500'))
    const wrapper = renderPanel()
    await flushPromises()

    expect(wrapper.find('[data-testid="target-tree-partial-warning"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tree-protein-load-failed"]').exists()).toBe(true)
    expect(wrapper.emitted('structures-loaded')?.[0]?.[0]).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="tree-protein-no-structures"]')).toHaveLength(0)
  })

  it('整个靶点加载失败时显示错误并可重试', async () => {
    api.getTarget.mockRejectedValueOnce(new Error('403'))
    const wrapper = renderPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="target-tree-error"]').exists()).toBe(true)

    await wrapper.get('[data-testid="target-tree-error"] button').trigger('click')
    await flushPromises()
    expect(api.getTarget).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="target-tree-error"]').exists()).toBe(false)
  })
})
