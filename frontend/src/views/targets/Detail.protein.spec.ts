import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Detail from './Detail.vue'

enableAutoUnmount(afterEach)

const routeState = reactive({
  path: '/targets/t-1',
  params: { targetId: 't-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})

const replaceMock = vi.fn()
const pushMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: replaceMock, push: pushMock })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

const apiMocks = vi.hoisted(() => ({
  getTarget: vi.fn(),
  listStructures: vi.fn(),
  createProtein: vi.fn(),
  importStructure: vi.fn(),
  prepareStructure: vi.fn()
}))
const fileMocks = vi.hoisted(() => ({ uploadFile: vi.fn() }))

vi.mock('@/api/targets', () => apiMocks)
vi.mock('@/api/files', () => fileMocks)

const stubs = {
  RouterLink: { props: ['to'], template: '<a><slot /></a>' },
  AppBackLink: true,
  ResourceProjectBanner: true,
  ProjectWorkspaceNav: true,
  StructureImportModal: {
    name: 'StructureImportModal',
    props: ['open', 'proteinId', 'projectId'],
    emits: ['update:open', 'imported', 'completed'],
    template: `<div data-testid="import-modal-stub" :data-open="String(Boolean(open))" :data-protein="proteinId" :data-project="projectId" />`
  },
  AppPageHeader: {
    props: ['title'],
    template: '<div><span>{{ title }}</span><slot name="actions" /></div>'
  },
  AppErrorState: true,
  AppEmptyState: { template: '<div><slot /></div>' },
  AppDescriptionList: true,
  SkeletonDetail: true,
  AModal: {
    props: ['open', 'title', 'confirmLoading', 'okText', 'cancelText'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="modal">
      <button type="button" data-testid="modal-ok" @click="$emit('ok')">{{ okText }}</button>
      <button type="button" data-testid="modal-cancel" @click="$emit('cancel')">{{ cancelText }}</button>
      <slot />
    </div>`
  },
  AForm: { template: '<form><slot /></form>' },
  AFormItem: {
    props: ['label', 'validateStatus', 'help', 'required'],
    template: '<div class="form-item"><span class="help">{{ help }}</span><slot /></div>'
  },
  AInput: {
    props: ['value', 'disabled', 'placeholder'],
    emits: ['update:value'],
    template: `<input :value="value" :disabled="disabled" @input="$emit('update:value', $event.target.value)" />`
  },
  ATextarea: {
    props: ['value', 'disabled', 'placeholder', 'rows'],
    emits: ['update:value'],
    template: `<textarea :value="value" :disabled="disabled" @input="$emit('update:value', $event.target.value)" />`
  },
  AButton: {
    props: ['disabled', 'loading', 'type'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  ACheckbox: {
    props: ['checked', 'disabled'],
    emits: ['update:checked'],
    template: '<input type="checkbox" :checked="checked" @change="$emit(\'update:checked\', $event.target.checked)" />'
  },
  AUpload: {
    props: ['fileList', 'disabled'],
    emits: ['update:fileList'],
    methods: {
      selectFile(this: { $emit: (e: string, v: unknown) => void }) {
        this.$emit('update:fileList', [
          { name: 'seq.fasta', originFileObj: { name: 'seq.fasta' } }
        ])
      }
    },
    template: '<button type="button" data-testid="fake-upload-select" @click="selectFile"><slot /></button>'
  },
  AAlert: {
    props: ['type', 'message', 'description'],
    template: '<div role="alert">{{ message }} {{ description }}</div>'
  },
  ASpin: { template: '<div><slot /></div>' }
}

function renderDetail() {
  return mount(Detail, { global: { stubs } })
}

describe('Detail 新增蛋白表单 (U11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.query = {}
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: [
          { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 300, current_version: 1 }
        ]
      }
    })
    apiMocks.listStructures.mockResolvedValue({ data: { items: [] } })
    apiMocks.createProtein.mockResolvedValue({
      data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', sequence: 'ACDE' }
    })
    fileMocks.uploadFile.mockResolvedValue({ data: { id: 'file-seq-1' } })
  })

  it('空输入就地提示，同时给文本与文件时要求二选一', async () => {
    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="add-protein-button"]').trigger('click')

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="protein-name-item"]').text()).toContain(
      'targets.detail.nameRequired'
    )
    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceRequired'
    )
    expect(apiMocks.createProtein).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('ACDEFG')
    await wrapper.get('[data-testid="fake-upload-select"]').trigger('click')
    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceExclusive'
    )
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
    expect(fileMocks.uploadFile).not.toHaveBeenCalled()
  })

  it('文本方式提交调用 createProtein(MANUAL)', async () => {
    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="add-protein-button"]').trigger('click')
    await wrapper.get('[data-testid="protein-name-input"]').setValue(' EGFR-KD ')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue(' ACDEFG ')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createProtein).toHaveBeenCalledWith('t-1', {
      name: 'EGFR-KD',
      sequence: 'ACDEFG',
      source: 'MANUAL'
    })
    expect(fileMocks.uploadFile).not.toHaveBeenCalled()
  })

  it('文件方式：上传成功后蛋白保存失败，重试不重复上传并保留输入', async () => {
    apiMocks.createProtein
      .mockRejectedValueOnce({ response: { data: { message: '保存失败原因' } } })
      .mockResolvedValueOnce({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' } })

    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="add-protein-button"]').trigger('click')
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="fake-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileMocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="protein-submit-error"]').text()).toContain('保存失败原因')

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileMocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(2)
    expect(apiMocks.createProtein).toHaveBeenLastCalledWith('t-1', {
      name: 'EGFR-KD',
      file_id: 'file-seq-1',
      source: 'IMPORT'
    })
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(false)
  })

  it('结构行来源使用双语词条而非原始枚举', async () => {
    apiMocks.listStructures.mockResolvedValue({
      data: {
        items: [
          {
            id: 's-1',
            protein_id: 'pr-1',
            source_type: 'IMPORTED',
            structure_urn: 'file:file-1',
            structure_file_id: 'file-1',
            prepared_urn: null,
            prepared_file_id: null,
            pdbqt_urn: null,
            pdbqt_file_id: null,
            sha256: 'abc',
            plddt_mean: null,
            plddt_urn: null,
            plddt_file_id: null,
            model: { name: null, version: null },
            tool: { name: null, version: null },
            task_id: null,
            created_at: '2026-01-01T00:00:00',
            updated_at: '2026-01-01T00:00:00'
          }
        ]
      }
    })
    const wrapper = renderDetail()
    await flushPromises()

    const structureLink = wrapper.get('[data-testid="structure-link"]')
    expect(structureLink.text()).toContain('targets.structure.sourceImported')
    expect(structureLink.text()).not.toContain('IMPORTED')
  })

  it('深链 ?import=<proteinId> 自动打开导入弹窗并移除查询参数', async () => {
    routeState.query = { import: 'pr-1' }
    const wrapper = renderDetail()
    await flushPromises()

    const importModal = wrapper.findComponent({ name: 'StructureImportModal' })
    expect(importModal.props('open')).toBe(true)
    expect(importModal.props('proteinId')).toBe('pr-1')
    expect(importModal.props('projectId')).toBe('project-1')
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { project_id: 'project-1' }
    })
  })

  it('深链 ?addProtein=1 自动打开新增蛋白弹窗', async () => {
    routeState.query = { addProtein: '1' }
    const wrapper = renderDetail()
    await flushPromises()
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="protein-name-input"]').exists()).toBe(true)
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { project_id: 'project-1' }
    })
  })

  it('导入成功但准备失败后取消弹窗，仍会刷新靶点下的结构列表', async () => {
    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="protein-import-entry"]').trigger('click')
    const importModal = wrapper.findComponent({ name: 'StructureImportModal' })
    expect(importModal.props('open')).toBe(true)

    importModal.vm.$emit('imported', { id: 's-imported' })
    importModal.vm.$emit('update:open', false)
    await flushPromises()

    expect(apiMocks.getTarget).toHaveBeenCalledTimes(2)
    expect(apiMocks.listStructures).toHaveBeenCalled()
  })

  it('连续点击保存只发一次创建请求', async () => {
    let resolveCreate!: (value: unknown) => void
    apiMocks.createProtein.mockImplementationOnce(
      () => new Promise(resolve => { resolveCreate = resolve })
    )

    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="add-protein-button"]').trigger('click')
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('ACDEFG')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')

    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)
    resolveCreate({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' } })
    await flushPromises()
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)
  })

  it('序列超过 100000 字符时就地提示且不创建蛋白', async () => {
    const wrapper = renderDetail()
    await flushPromises()
    await wrapper.get('[data-testid="add-protein-button"]').trigger('click')
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('A'.repeat(100001))
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceTooLong 100000'
    )
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
  })

  it('单个蛋白结构加载失败不清空其他蛋白结构，并可单独重试', async () => {
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-1',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: [
          { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 300, current_version: 1 },
          { id: 'pr-2', target_id: 't-1', name: 'EGFR-Full', seq_length: 1200, current_version: 1 }
        ]
      }
    })
    apiMocks.listStructures.mockImplementation(async (proteinId: string) => {
      if (proteinId === 'pr-1') {
        throw { response: { data: { message: '结构服务异常' } } }
      }
      return {
        data: {
          items: [
            {
              id: 's-2',
              protein_id: 'pr-2',
              source_type: 'IMPORTED',
              created_at: '2026-01-01T00:00:00',
              plddt_mean: null
            }
          ]
        }
      }
    })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="protein-structures-error"]').text()).toContain('结构服务异常')
    expect(wrapper.findAll('[data-testid="protein-structures-empty"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="structure-link"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="structure-link"]').text()).toContain('targets.structure.sourceImported')

    apiMocks.listStructures.mockImplementation(async () => ({
      data: {
        items: [
          {
            id: 's-1',
            protein_id: 'pr-1',
            source_type: 'PREDICTED',
            created_at: '2026-01-01T00:00:00',
            plddt_mean: 88.5
          }
        ]
      }
    }))
    await wrapper.get('[data-testid="protein-structures-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="protein-structures-error"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="structure-link"]')).toHaveLength(2)
  })
})
