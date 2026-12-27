import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TargetCreateModal from './TargetCreateModal.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const apiMocks = vi.hoisted(() => ({
  createTarget: vi.fn(),
  createProtein: vi.fn()
}))
const fileMocks = vi.hoisted(() => ({ uploadFile: vi.fn() }))

vi.mock('@/api/targets', () => apiMocks)
vi.mock('@/api/files', () => fileMocks)

const stubs = {
  AModal: {
    props: ['open', 'title', 'confirmLoading', 'okText', 'cancelText', 'bodyStyle', 'style', 'wrapClassName'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="modal"
      :data-body-style="JSON.stringify(bodyStyle || {})"
      :data-style="JSON.stringify(style || {})"
      :data-wrap-class="wrapClassName || ''">
      <div data-testid="modal-title">{{ title }}</div>
      <button type="button" data-testid="modal-ok" @click="$emit('ok')">{{ okText }}</button>
      <button type="button" data-testid="modal-cancel" @click="$emit('cancel')">{{ cancelText }}</button>
      <slot />
    </div>`
  },
  AForm: { template: '<form @submit.prevent><slot /></form>' },
  AFormItem: {
    props: ['label', 'validateStatus', 'help', 'required'],
    template: `<div class="form-item" :data-status="validateStatus"><span class="label">{{ label }}</span><span class="help">{{ help }}</span><slot /></div>`
  },
  AInput: {
    props: ['value', 'disabled', 'placeholder'],
    emits: ['update:value'],
    template: `<input :value="value" :disabled="disabled" :placeholder="placeholder" @input="$emit('update:value', $event.target.value)" />`
  },
  ATextarea: {
    props: ['value', 'disabled', 'placeholder', 'rows'],
    emits: ['update:value'],
    template: `<textarea :value="value" :disabled="disabled" :placeholder="placeholder" @input="$emit('update:value', $event.target.value)" />`
  },
  AButton: {
    props: ['disabled', 'loading', 'type'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  ACheckbox: {
    name: 'ACheckbox',
    props: ['checked', 'disabled'],
    emits: ['update:checked'],
    template: `<label><input type="checkbox" :checked="checked" :disabled="disabled" @change="$emit('update:checked', $event.target.checked)" /><slot /></label>`
  },
  AAlert: {
    props: ['type', 'message', 'description'],
    template: '<div role="alert">{{ message }} {{ description }}</div>'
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
    template: `<button type="button" data-testid="fake-upload-select" @click="selectFile"><slot /></button>`
  }
}

function renderModal(props: Record<string, unknown> = {}) {
  return mount(TargetCreateModal, {
    props: { open: true, projectId: 'project-1', ...props },
    global: { stubs }
  })
}

async function fillTarget(wrapper: ReturnType<typeof renderModal>, name = 'EGFR') {
  await wrapper.get('[data-testid="target-name-input"]').setValue(name)
}

async function enableProtein(wrapper: ReturnType<typeof renderModal>) {
  await wrapper.get('[data-testid="include-first-protein"] input').setValue(true)
}

describe('TargetCreateModal (U11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.createTarget.mockResolvedValue({
      data: { id: 't-new', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }
    })
    apiMocks.createProtein.mockResolvedValue({
      data: { id: 'pr-new', target_id: 't-new', name: 'EGFR-KD', sequence: 'ACDE' }
    })
    fileMocks.uploadFile.mockResolvedValue({ data: { id: 'file-seq-1' } })
  })

  it('弹窗正文限制视口高度并在内部滚动，底部按钮不被长内容挤出视口', () => {
    const wrapper = renderModal()
    const modal = wrapper.get('[data-testid="modal"]')
    const bodyStyle = JSON.parse(modal.attributes('data-body-style') || '{}')
    const style = JSON.parse(modal.attributes('data-style') || '{}')

    expect(modal.attributes('data-wrap-class')).toBe('target-create-modal')
    expect(bodyStyle.maxHeight).toBe('calc(100vh - 190px)')
    expect(bodyStyle.overflowY).toBe('auto')
    expect(bodyStyle.overscrollBehavior).toBe('contain')
    expect(style.top).toBe('24px')
  })

  it('空靶点名称就地提示，不发请求；选填信息默认折叠', async () => {
    const wrapper = renderModal()
    expect(wrapper.find('[data-testid="target-uniprot-input"]').exists()).toBe(false)

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="target-name-item"]').text()).toContain(
      'targets.list.nameRequired'
    )
    expect(apiMocks.createTarget).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="toggle-optional-fields"]').trigger('click')
    expect(wrapper.find('[data-testid="target-uniprot-input"]').exists()).toBe(true)
  })

  it('仅创建靶点：不勾选首条蛋白时只创建靶点', async () => {
    const wrapper = renderModal()
    await fillTarget(wrapper)
    await wrapper.get('[data-testid="toggle-optional-fields"]').trigger('click')
    await wrapper.get('[data-testid="target-uniprot-input"]').setValue('P00533')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    expect(apiMocks.createTarget).toHaveBeenCalledWith('project-1', {
      name: 'EGFR',
      target_type: 'PROTEIN',
      uniprot_id: 'P00533',
      gene_name: null,
      description: null
    })
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
    expect(wrapper.emitted('created')?.[0]?.[0]).toMatchObject({ id: 't-new' })
    expect(wrapper.emitted('update:open')?.[0]).toEqual([false])
  })

  it('录入首条蛋白时空输入在字段处提示，不发请求', async () => {
    const wrapper = renderModal()
    await fillTarget(wrapper)
    await enableProtein(wrapper)
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="protein-name-item"]').text()).toContain(
      'targets.detail.nameRequired'
    )
    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceRequired'
    )
    expect(apiMocks.createTarget).not.toHaveBeenCalled()
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
  })

  it('文本与文件同时提供时要求二选一，不提交', async () => {
    const wrapper = renderModal()
    await fillTarget(wrapper)
    await enableProtein(wrapper)
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('ACDEFG')
    await wrapper.get('[data-testid="fake-upload-select"]').trigger('click')

    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceExclusive'
    )

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()
    expect(apiMocks.createTarget).not.toHaveBeenCalled()
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
  })

  it('蛋白保存失败保留靶点与输入，重试只保存蛋白、不重复建靶点', async () => {
    apiMocks.createProtein
      .mockRejectedValueOnce({ response: { data: { message: '序列包含非法字符' } } })
      .mockResolvedValueOnce({
        data: { id: 'pr-new', target_id: 't-new', name: 'EGFR-KD', sequence: 'ACDEFG' }
      })

    const wrapper = renderModal()
    await fillTarget(wrapper)
    await enableProtein(wrapper)
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('ACDEFG')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="target-created-notice"]').text()).toContain('EGFR')
    expect(wrapper.get('[data-testid="target-create-error"]').text()).toContain('序列包含非法字符')
    expect(
      (wrapper.get('[data-testid="protein-name-input"]').element as HTMLInputElement).value
    ).toBe('EGFR-KD')
    expect(
      (wrapper.get('[data-testid="protein-sequence-input"]').element as HTMLTextAreaElement).value
    ).toBe('ACDEFG')
    expect(wrapper.get('[data-testid="modal-ok"]').text()).toBe('targets.detail.retrySaveProtein')
    expect(wrapper.emitted('target-created')?.[0]?.[0]).toMatchObject({ id: 't-new' })

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(2)
    expect(apiMocks.createProtein).toHaveBeenLastCalledWith('t-new', {
      name: 'EGFR-KD',
      sequence: 'ACDEFG',
      source: 'MANUAL'
    })
    expect(wrapper.emitted('created')?.[0]?.[0]).toMatchObject({ id: 't-new' })
    expect(wrapper.emitted('created')?.[0]?.[1]).toMatchObject({ id: 'pr-new' })
    expect(wrapper.emitted('update:open')?.[0]).toEqual([false])
  })

  it('文件上传成功但蛋白保存失败时，重试不重复上传也不重复建靶点', async () => {
    apiMocks.createProtein
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce({ data: { id: 'pr-new', target_id: 't-new', name: 'EGFR-KD' } })

    const wrapper = renderModal({ prefillProtein: true })
    expect(wrapper.find('[data-testid="first-protein-section"]').exists()).toBe(true)
    await fillTarget(wrapper)
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="fake-upload-select"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    expect(fileMocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    expect(fileMocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(2)
    expect(apiMocks.createProtein).toHaveBeenLastCalledWith('t-new', {
      name: 'EGFR-KD',
      file_id: 'file-seq-1',
      source: 'IMPORT'
    })
    expect(wrapper.emitted('created')?.[0]?.[1]).toMatchObject({ id: 'pr-new' })
  })

  it('连续点击提交只发一次创建请求', async () => {
    let resolveTarget!: (value: unknown) => void
    apiMocks.createTarget.mockImplementationOnce(
      () => new Promise(resolve => { resolveTarget = resolve })
    )

    const wrapper = renderModal()
    await fillTarget(wrapper)
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')

    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
    resolveTarget({
      data: { id: 't-new', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }
    })
    await flushPromises()
    expect(apiMocks.createTarget).toHaveBeenCalledTimes(1)
  })

  it('序列超过 100000 字符时就地提示并在创建靶点前阻断', async () => {
    const wrapper = renderModal()
    await fillTarget(wrapper)
    await enableProtein(wrapper)
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('A'.repeat(100001))
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="protein-sequence-item"]').text()).toContain(
      'targets.detail.sequenceTooLong 100000'
    )
    expect(apiMocks.createTarget).not.toHaveBeenCalled()
    expect(apiMocks.createProtein).not.toHaveBeenCalled()
  })

  it('创建请求在途时锁定目标字段与首条蛋白意图，联合提交按确认快照执行', async () => {
    let resolveTarget!: (value: unknown) => void
    apiMocks.createTarget.mockImplementationOnce(
      () => new Promise(resolve => { resolveTarget = resolve })
    )
    const wrapper = renderModal()
    await fillTarget(wrapper, 'EGFR')
    await enableProtein(wrapper)
    await wrapper.get('[data-testid="protein-name-input"]').setValue('EGFR-KD')
    await wrapper.get('[data-testid="protein-sequence-input"]').setValue('ACDEFG')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    const nameInput = wrapper.get('[data-testid="target-name-input"]').element as HTMLInputElement
    const intentInput = wrapper
      .get('[data-testid="include-first-protein"] input')
      .element as HTMLInputElement
    expect(nameInput.disabled).toBe(true)
    expect(intentInput.disabled).toBe(true)

    // 模拟在途期间尝试取消勾选/改标题：均应被锁住，且最终按提交时快照执行。
    wrapper.findComponent({ name: 'ACheckbox' }).vm.$emit('update:checked', false)
    nameInput.value = 'CHANGED'
    nameInput.dispatchEvent(new Event('input'))
    resolveTarget({
      data: { id: 't-new', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }
    })
    await flushPromises()

    expect(apiMocks.createTarget).toHaveBeenCalledWith('project-1', {
      name: 'EGFR',
      target_type: 'PROTEIN',
      uniprot_id: null,
      gene_name: null,
      description: null
    })
    expect(apiMocks.createProtein).toHaveBeenCalledTimes(1)
    expect(apiMocks.createProtein).toHaveBeenCalledWith('t-new', {
      name: 'EGFR-KD',
      sequence: 'ACDEFG',
      source: 'MANUAL'
    })
    expect(wrapper.emitted('created')?.[0]?.[1]).toMatchObject({ id: 'pr-new' })
  })

  it('仅建靶点在途时尝试勾选首条蛋白不会在提交后补建蛋白', async () => {
    let resolveTarget!: (value: unknown) => void
    apiMocks.createTarget.mockImplementationOnce(
      () => new Promise(resolve => { resolveTarget = resolve })
    )
    const wrapper = renderModal()
    await fillTarget(wrapper, 'EGFR')
    await wrapper.get('[data-testid="modal-ok"]').trigger('click')
    await flushPromises()

    expect(
      (wrapper.get('[data-testid="include-first-protein"] input').element as HTMLInputElement).disabled
    ).toBe(true)
    wrapper.findComponent({ name: 'ACheckbox' }).vm.$emit('update:checked', true)
    resolveTarget({
      data: { id: 't-new', project_id: 'project-1', name: 'EGFR', target_type: 'PROTEIN' }
    })
    await flushPromises()

    expect(apiMocks.createProtein).not.toHaveBeenCalled()
    expect(wrapper.emitted('created')?.[0]?.[1]).toBeUndefined()
  })
})
