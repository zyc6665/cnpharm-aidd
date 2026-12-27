import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import StructurePrepareDialog from './StructurePrepareDialog.vue'

enableAutoUnmount(afterEach)

const api = vi.hoisted(() => ({
  listTargets: vi.fn(),
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  lookupStructurePreparationTasks: vi.fn(),
  prepareStructure: vi.fn(),
  getStructure: vi.fn()
}))
const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn()
}))

vi.mock('@/api/targets', () => api)
vi.mock('ant-design-vue', () => ({ message: messageMock }))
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
  AModal: {
    props: ['open', 'title', 'confirmLoading', 'okText', 'okButtonProps', 'cancelText'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="prepare-modal" :data-ok-disabled="String(Boolean(okButtonProps && okButtonProps.disabled))">
      <button type="button" data-testid="prepare-modal-ok" @click="$emit('ok')">{{ okText }}</button>
      <button type="button" data-testid="prepare-modal-cancel" @click="$emit('cancel')">{{ cancelText }}</button>
      <slot />
    </div>`
  },
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  AAlert: {
    props: ['message'],
    template: '<div role="alert">{{ message }}</div>'
  },
  ATag: { template: '<span class="tag"><slot /></span>' }
}

function structure(id: string, overrides: Record<string, unknown> = {}) {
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
    sha256: `${id}sha`,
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

function setupOneStructure(structureOverrides: Record<string, unknown> = {}) {
  api.listTargets.mockResolvedValue({
    data: {
      items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR' }],
      total: 1
    }
  })
  api.getTarget.mockResolvedValue({
    data: {
      id: 't-1',
      project_id: 'project-1',
      name: 'EGFR',
      proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
    }
  })
  api.listStructures.mockResolvedValue({
    data: { items: [structure('s-1', structureOverrides)] }
  })
  api.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
  api.getStructure.mockImplementation(async (structureId: string) => ({ data: structure(structureId) }))
  api.prepareStructure.mockResolvedValue({
    data: { task_id: 'task-prep-1', status: 'queued', queue_position: 1, priority: 'normal' }
  })
}

function renderDialog(props: Record<string, unknown> = {}) {
  return mount(StructurePrepareDialog, {
    props: { open: true, projectId: 'project-1', ...props },
    global: { stubs }
  })
}

describe('StructurePrepareDialog (U15/U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('加载项目结构并直接准备，提交后展示进行中且不可重复提交', async () => {
    setupOneStructure()
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.get('[data-testid="prepare-option-name"]').text()).toContain('EGFR / EGFR-KD')
    expect(wrapper.get('[data-testid="prepare-option-source"]').text()).toContain('导入')
    expect(wrapper.get('[data-testid="prepare-option-version"]').text()).toContain('boltz-2 1.2')
    expect(wrapper.text()).toContain('targets.prepare.structureId')
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('false')

    const okButton = wrapper.get('[data-testid="prepare-modal-ok"]')
    void okButton.trigger('click')
    void okButton.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(api.prepareStructure).toHaveBeenCalledWith('s-1', {})

    resolvePrepare({
      data: { task_id: 'task-prep-1', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-prep-1'
    )
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    expect(messageMock.success).toHaveBeenCalledWith('targets.prepare.submitted')
  })

  it('多结构未选择时就地提示；选择后可核对信息再准备', async () => {
    setupOneStructure()
    api.listStructures.mockResolvedValue({
      data: {
        items: [
          structure('s-1'),
          structure('s-2', {
            source_type: 'PREDICTED',
            model: { name: 'boltz-2', version: '2.0' }
          })
        ]
      }
    })
    api.prepareStructure.mockResolvedValue({
      data: { task_id: 'task-prep-2', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="prepare-structure-option"]')).toHaveLength(2)
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="prepare-select-error"]').text()).toContain(
      'targets.prepare.selectFirst'
    )
    expect(api.prepareStructure).not.toHaveBeenCalled()

    const second = wrapper.findAll('[data-testid="prepare-structure-option"]')[1]!
    await second.get('input[type="radio"]').setValue(true)
    expect(second.text()).toContain('预测')
    expect(second.text()).toContain('boltz-2 2.0')
    expect(second.text()).toContain('s-2')
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledWith('s-2', {})
  })

  it('无结构时引导到导入入口；无蛋白时引导新建靶点', async () => {
    api.listTargets.mockResolvedValue({
      data: {
        items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR' }],
        total: 1
      }
    })
    api.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [] } })

    const wrapper = renderDialog()
    await flushPromises()
    expect(wrapper.find('[data-testid="prepare-empty"]').exists()).toBe(true)
    const importLink = wrapper.get('[data-testid="prepare-empty-import-link"]')
    expect(importLink.attributes('data-to')).toBe('/targets/t-1?import=pr-1&project_id=project-1')
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
  })

  it('空项目无蛋白时引导创建靶点并关闭弹窗', async () => {
    api.listTargets.mockResolvedValue({ data: { items: [], total: 0 } })
    const wrapper = renderDialog()
    await flushPromises()
    expect(wrapper.find('[data-testid="prepare-empty"]').exists()).toBe(true)
    await wrapper.get('[data-testid="prepare-empty-create-target"]').trigger('click')
    expect(wrapper.emitted('create-target')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('部分靶点加载失败时给出告警但仍展示已加载结构', async () => {
    api.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-1', project_id: 'project-1', name: 'EGFR' },
          { id: 't-broken', project_id: 'project-1', name: 'ALK' }
        ],
        total: 2
      }
    })
    api.getTarget.mockImplementation(async (targetId: string) => {
      if (targetId === 't-broken') {
        throw new Error('403')
      }
      return {
        data: {
          id: 't-1',
          project_id: 'project-1',
          name: 'EGFR',
          proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
        }
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [structure('s-1')] } })
    api.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })

    const wrapper = renderDialog()
    await flushPromises()
    const warning = wrapper.get('[data-testid="prepare-partial-warning"]').text()
    expect(warning).toContain('targets.prepare.partialLoadWarning')
    expect(warning).toContain('ALK')
    expect(wrapper.findAll('[data-testid="prepare-structure-option"]')).toHaveLength(1)
  })

  it('缺少结构文件时准确说明且不能提交', async () => {
    setupOneStructure({ structure_urn: null, structure_file_id: null })
    const wrapper = renderDialog()
    await flushPromises()
    expect(wrapper.get('[data-testid="prepare-missing-file"]').text()).toContain(
      'targets.prepare.missingFileHint'
    )
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).not.toHaveBeenCalled()
  })

  it('进行中状态不可重复提交并提供任务入口', async () => {
    setupOneStructure()
    api.lookupStructurePreparationTasks.mockResolvedValue({
      tasks: [
        {
          id: 'task-running',
          status: 'running',
          progress: 55,
          created_at: '2026-01-01T09:00:00Z',
          domain: { kind: 'structure_preparation', structure_id: 's-1' }
        }
      ],
      truncated: false
    })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-running'
    )
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).not.toHaveBeenCalled()
  })

  it('查询失败显示未知与查询入口，重新核实为失败后允许重试准备', async () => {
    setupOneStructure()
    api.lookupStructurePreparationTasks
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce({
        tasks: [
          {
            id: 'task-fail',
            status: 'failure',
            error_message: '准备失败原因',
            created_at: '2026-01-01T09:00:00Z',
            domain: { kind: 'structure_preparation', structure_id: 's-1' }
          }
        ],
        truncated: false
      })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(wrapper.get('[data-testid="structure-preparation-hint"]').text()).toContain(
      'targets.prepare.reason.lookup_failed'
    )
    expect(
      wrapper.find('[data-testid="structure-preparation-task-center-link"]').attributes('data-to')
    ).toBe('/tasks?project_id=project-1')
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')

    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain(
      '准备失败原因'
    )
    expect(wrapper.get('[data-testid="prepare-modal-ok"]').text()).toBe(
      'targets.prepare.retrySubmit'
    )
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('false')

    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(api.prepareStructure).toHaveBeenCalledWith('s-1', {})
  })

  it('结构清单加载失败可重试', async () => {
    setupOneStructure()
    api.listTargets.mockRejectedValueOnce(new Error('500'))
    const wrapper = renderDialog()
    await flushPromises()
    expect(wrapper.find('[data-testid="prepare-dialog-load-error"]').exists()).toBe(true)

    const retryButton = wrapper.find('[data-testid="prepare-dialog-load-error"] button')
    await retryButton.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="prepare-structure-option"]')).toHaveLength(1)
  })

  it('重新核实同步重读最新结构与任务，恢复已就绪状态', async () => {
    setupOneStructure()
    api.lookupStructurePreparationTasks.mockResolvedValue({
      tasks: [
        {
          id: 'task-success',
          status: 'success',
          created_at: '2026-01-01T09:00:00Z',
          domain: { kind: 'structure_preparation', structure_id: 's-1' }
        }
      ],
      truncated: false
    })
    const wrapper = renderDialog()
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(1)

    api.getStructure.mockResolvedValueOnce({
      data: structure('s-1', { prepared_urn: 'file:prep', prepared_file_id: 'prep' })
    })
    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()

    expect(api.getStructure).toHaveBeenCalledWith('s-1')
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'ready'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-success'
    )
  })

  it('已有结构时仍保留去导入/补充蛋白入口', async () => {
    setupOneStructure()
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.find('[data-testid="prepare-import-section"]').exists()).toBe(true)
    const link = wrapper.get('[data-testid="prepare-import-link"]')
    expect(link.attributes('data-to')).toBe('/targets/t-1?import=pr-1&project_id=project-1')
  })

  it('全部靶点详情失败时不宣称空项目，展示失败原因并可重试', async () => {
    api.listTargets.mockResolvedValue({
      data: { items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR' }], total: 1 }
    })
    api.getTarget.mockRejectedValue({ response: { data: { message: '无权限读取靶点' } } })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.find('[data-testid="prepare-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="prepare-incomplete"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="prepare-partial-warning"]').text()).toContain('无权限读取靶点')
    expect(wrapper.find('[data-testid="prepare-retry-load"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="prepare-modal"]').attributes('data-ok-disabled')).toBe('true')
  })

  it('分页未加载完时展示覆盖范围并可加载更多，不误报空项目', async () => {
    api.listTargets.mockImplementation(async (_projectId: string, params: { page?: number }) => {
      if (params.page === 1) {
        return {
          data: {
            items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR' }],
            total: 101
          }
        }
      }
      return {
        data: {
          items: [{ id: 't-2', project_id: 'project-1', name: 'ALK' }],
          total: 101
        }
      }
    })
    api.getTarget.mockImplementation(async (targetId: string) => {
      if (targetId === 't-1') {
        return { data: { id: 't-1', project_id: 'project-1', name: 'EGFR', proteins: [] } }
      }
      return {
        data: {
          id: 't-2',
          project_id: 'project-1',
          name: 'ALK',
          proteins: [{ id: 'pr-2', target_id: 't-2', name: 'ALK-KD' }]
        }
      }
    })
    api.listStructures.mockResolvedValue({ data: { items: [structure('s-2')] } })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.find('[data-testid="prepare-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="prepare-incomplete"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="prepare-incomplete-hint"]').text()).toContain(
      'targets.prepare.coverage 1 101'
    )
    expect(wrapper.find('[data-testid="prepare-load-more"]').exists()).toBe(true)

    await wrapper.get('[data-testid="prepare-load-more"]').trigger('click')
    await flushPromises()

    expect(api.listTargets).toHaveBeenLastCalledWith('project-1', { page: 2, page_size: 100 })
    expect(wrapper.findAll('[data-testid="prepare-structure-option"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="prepare-coverage-text"]').text()).toContain(
      'targets.prepare.coverage 2 101'
    )
  })

  it('已有靶点但无蛋白时直达添加蛋白流程，而非空项目创建靶点', async () => {
    api.listTargets.mockResolvedValue({
      data: { items: [{ id: 't-1', project_id: 'project-1', name: 'EGFR' }], total: 1 }
    })
    api.getTarget.mockResolvedValue({
      data: { id: 't-1', project_id: 'project-1', name: 'EGFR', proteins: [] }
    })
    const wrapper = renderDialog()
    await flushPromises()

    expect(wrapper.find('[data-testid="prepare-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="prepare-empty-create-target"]').exists()).toBe(false)
    const addLink = wrapper.get('[data-testid="prepare-empty-add-protein-link"]')
    expect(addLink.attributes('data-to')).toBe('/targets/t-1?addProtein=1&project_id=project-1')
  })

  it('同名模型但工具版本不同时版本列可区分', async () => {
    setupOneStructure()
    api.listStructures.mockResolvedValue({
      data: {
        items: [
          structure('s-1', {
            model: { name: 'SharedModel', version: null },
            tool: { name: 'prep-tool', version: 'v1' }
          }),
          structure('s-2', {
            model: { name: 'SharedModel', version: null },
            tool: { name: 'prep-tool', version: 'v2' }
          })
        ]
      }
    })
    const wrapper = renderDialog()
    await flushPromises()

    const versionTexts = wrapper
      .findAll('[data-testid="prepare-option-version"]')
      .map(node => node.text())
    expect(versionTexts).toHaveLength(2)
    expect(versionTexts[0]).toContain('prep-tool v1')
    expect(versionTexts[1]).toContain('prep-tool v2')
  })

  it('准备提交失败给出可读错误且保留可选状态', async () => {
    setupOneStructure()
    api.prepareStructure.mockRejectedValueOnce({
      response: { data: { message: '缺少工具版本' } }
    })
    const wrapper = renderDialog()
    await flushPromises()
    await wrapper.get('[data-testid="prepare-modal-ok"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="prepare-submit-error"]').text()).toContain('缺少工具版本')
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'idle'
    )
  })
})
