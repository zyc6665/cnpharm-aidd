import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StructureImportModal from './StructureImportModal.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn()
}))
vi.mock('ant-design-vue', () => ({ message: messageMock }))

const targetApi = vi.hoisted(() => ({
  importStructure: vi.fn(),
  prepareStructure: vi.fn()
}))
const fileApi = vi.hoisted(() => ({ uploadFile: vi.fn() }))

vi.mock('@/api/targets', () => targetApi)
vi.mock('@/api/files', () => fileApi)

const stubs = {
  RouterLink: {
    props: ['to'],
    template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
  },
  AModal: {
    props: ['open', 'title', 'confirmLoading', 'okText', 'cancelText'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="modal">
      <button type="button" data-testid="modal-ok" @click="$emit('ok')">{{ okText }}</button>
      <button type="button" data-testid="modal-cancel" @click="$emit('cancel')">{{ cancelText }}</button>
      <slot />
    </div>`
  },
  AButton: {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  AUpload: {
    props: ['fileList', 'disabled'],
    emits: ['update:fileList'],
    methods: {
      selectFile(this: { $emit: (e: string, v: unknown) => void }) {
        this.$emit('update:fileList', [
          { name: 'model.pdb', originFileObj: { name: 'model.pdb', size: 12, lastModified: 1 } }
        ])
      }
    },
    template: '<button type="button" data-testid="fake-structure-upload-select" @click="selectFile"><slot /></button>'
  },
  ACheckbox: {
    props: ['checked', 'disabled'],
    emits: ['update:checked'],
    template: `<label><input type="checkbox" :checked="checked" :disabled="disabled" @change="$emit('update:checked', $event.target.checked)" /><slot /></label>`
  }
}

function renderModal(props: Record<string, unknown> = {}) {
  return mount(StructureImportModal, {
    props: { open: true, proteinId: 'pr-1', projectId: 'project-1', ...props },
    global: { stubs }
  })
}

const importedStructure = { id: 'structure-1', protein_id: 'pr-1', source_type: 'IMPORTED' }

describe('StructureImportModal (U14)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fileApi.uploadFile.mockResolvedValue({ data: { id: 'file-pdb-1' } })
    targetApi.importStructure.mockResolvedValue({ data: importedStructure })
    targetApi.prepareStructure.mockResolvedValue({
      data: { task_id: 'task-prepare-1', status: 'queued' }
    })
  })

  it('确认按钮文案随“导入后准备”勾选变化', async () => {
    const wrapper = renderModal()
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.importAndPrepare')
    expect(wrapper.find('[data-testid="import-prepare-step"]').exists()).toBe(true)

    await wrapper.get('[data-testid="structure-import-prepare"] input').setValue(false)
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.importStructure')
    expect(wrapper.find('[data-testid="import-prepare-step"]').exists()).toBe(false)

    await wrapper.get('[data-testid="structure-import-prepare"] input').setValue(true)
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.importAndPrepare')
  })

  it('未选择结构文件时就地提示，不发任何请求', async () => {
    const wrapper = renderModal()
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="import-upload-error"]').text()).toContain(
      'targets.detail.importFileRequired'
    )
    expect(fileApi.uploadFile).not.toHaveBeenCalled()
    expect(targetApi.importStructure).not.toHaveBeenCalled()
  })

  it('模拟导入成功、准备失败：再次提交只发一次准备请求，不上传或导入', async () => {
    targetApi.prepareStructure
      .mockRejectedValueOnce({ response: { data: { message: '准备失败原因' } } })
      .mockResolvedValueOnce({ data: { task_id: 'task-prepare-2', status: 'queued' } })

    const wrapper = renderModal()
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledWith('pr-1', { file_id: 'file-pdb-1' })
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.prepareStructure).toHaveBeenCalledWith('structure-1', {})

    expect(wrapper.get('[data-testid="import-upload-status"]').attributes('data-status')).toBe('success')
    expect(wrapper.get('[data-testid="import-import-status"]').attributes('data-status')).toBe('success')
    expect(wrapper.get('[data-testid="import-prepare-status"]').attributes('data-status')).toBe('failure')
    expect(wrapper.get('[data-testid="import-prepare-error"]').text()).toContain('准备失败原因')
    expect(wrapper.get('[data-testid="import-structure-id"]').text()).toBe('structure-1')
    expect(wrapper.get('[data-testid="import-structure-link"]').attributes('data-to')).toBe(
      '/structures/structure-1?project_id=project-1'
    )
    expect(wrapper.get('[data-testid="import-retry-hint"]').text()).toContain(
      'targets.detail.importRetryPrepareHint'
    )
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.retryPrepare')
    expect(wrapper.emitted('imported')?.[0]?.[0]).toMatchObject({ id: 'structure-1' })
    expect(wrapper.emitted('completed')).toBeUndefined()
    expect(wrapper.emitted('update:open')).toBeUndefined()

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('completed')).toEqual([['structure-1']])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
    expect(messageMock.success).toHaveBeenCalledWith('targets.detail.importAndPrepareSuccess')
  })

  it('连续点击不重复提交上传、导入或准备', async () => {
    let resolveUpload!: (value: unknown) => void
    fileApi.uploadFile.mockImplementationOnce(
      () => new Promise(resolve => { resolveUpload = resolve })
    )
    let resolvePrepare!: (value: unknown) => void
    targetApi.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )

    const wrapper = renderModal()
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).not.toHaveBeenCalled()

    resolveUpload({ data: { id: 'file-pdb-1' } })
    await flushPromises()
    expect(targetApi.importStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(1)

    resolvePrepare({ data: { task_id: 'task-prepare-1', status: 'queued' } })
    await flushPromises()
    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('completed')).toEqual([['structure-1']])
  })

  it('导入失败保留已上传文件，重试只重新导入并继续准备', async () => {
    targetApi.importStructure
      .mockRejectedValueOnce({ response: { data: { message: '文件格式错误' } } })
      .mockResolvedValueOnce({ data: importedStructure })

    const wrapper = renderModal()
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledTimes(1)
    expect(targetApi.prepareStructure).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="import-upload-status"]').attributes('data-status')).toBe('success')
    expect(wrapper.get('[data-testid="import-import-status"]').attributes('data-status')).toBe('failure')
    expect(wrapper.get('[data-testid="import-import-error"]').text()).toContain('文件格式错误')

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenCalledTimes(2)
    expect(targetApi.prepareStructure).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('completed')).toEqual([['structure-1']])
  })

  it('改选同名同大小同修改时间的另一文件后重新上传并导入新内容', async () => {
    fileApi.uploadFile
      .mockResolvedValueOnce({ data: { id: 'file-a' } })
      .mockResolvedValueOnce({ data: { id: 'file-b' } })
    targetApi.importStructure
      .mockRejectedValueOnce({ response: { data: { message: '导入失败' } } })
      .mockResolvedValueOnce({ data: importedStructure })
    targetApi.prepareStructure.mockResolvedValue({
      data: { task_id: 'task-prepare-3', status: 'queued' }
    })

    const wrapper = renderModal()
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()
    expect(fileApi.uploadFile).toHaveBeenCalledTimes(1)
    expect(targetApi.importStructure).toHaveBeenLastCalledWith('pr-1', { file_id: 'file-a' })

    // 第二次点击选择新文件（stub 生成同元数据的新对象）
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(fileApi.uploadFile).toHaveBeenCalledTimes(2)
    expect(targetApi.importStructure).toHaveBeenLastCalledWith('pr-1', { file_id: 'file-b' })
    expect(targetApi.prepareStructure).toHaveBeenCalledWith('structure-1', {})
  })

  it('不勾选准备时导入成功即完成，不调用准备', async () => {
    const wrapper = renderModal()
    await wrapper.get('[data-testid="structure-import-prepare"] input').setValue(false)
    await wrapper.get('[data-testid="fake-structure-upload-select"]').trigger('click')
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.importStructure')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(targetApi.prepareStructure).not.toHaveBeenCalled()
    expect(wrapper.emitted('completed')).toEqual([['structure-1']])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
    expect(messageMock.success).toHaveBeenCalledWith('targets.detail.importSuccess')
  })
})
