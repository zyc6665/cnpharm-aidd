import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ProjectCreateDialog from './ProjectCreateDialog.vue'

const createProjectMock = vi.fn()
vi.mock('@/api/projects', () => ({
  createProject: (...args: unknown[]) => createProjectMock(...args)
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const stubs = {
  AModal: {
    props: ['open', 'title', 'confirmLoading'],
    emits: ['ok', 'cancel'],
    template: `<div v-if="open" data-testid="project-modal"><slot /><slot name="footer" /></div>`
  },
  AForm: { template: '<form><slot /></form>' },
  AFormItem: {
    props: ['label', 'validateStatus', 'help', 'required'],
    template: '<div class="form-item"><span class="help">{{ help }}</span><slot /></div>'
  },
  AInput: {
    props: ['value', 'maxlength', 'placeholder'],
    emits: ['update:value', 'input'],
    template: `<input :value="value" @input="$emit('update:value', $event.target.value); $emit('input', $event)" />`
  },
  ATextarea: {
    props: ['value', 'rows', 'placeholder'],
    emits: ['update:value'],
    template: `<textarea :value="value" @input="$emit('update:value', $event.target.value)" />`
  },
  AAlert: { props: ['message'], template: '<div role="alert">{{ message }}</div>' },
  AButton: {
    props: ['type', 'loading', 'disabled'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
  }
}

const project = {
  id: 'project-new',
  name: 'New Project',
  status: 'active'
}

function renderDialog() {
  return mount(ProjectCreateDialog, {
    props: { open: true },
    global: { stubs }
  })
}

describe('ProjectCreateDialog (U12)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createProjectMock.mockResolvedValue({ data: project })
  })

  it('仅创建项目路径保持 created(project) 事件兼容，不触发连续录入事件', async () => {
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-name-input"]').setValue('New Project')
    await wrapper.get('[data-testid="project-goal-input"]').setValue('Goal')
    await wrapper.get('[data-testid="project-create-only"]').trigger('click')
    await flushPromises()

    expect(createProjectMock).toHaveBeenCalledWith({ name: 'New Project', goal: 'Goal' })
    expect(wrapper.emitted('created')).toEqual([[project]])
    expect(wrapper.emitted('create-and-add-target')).toBeUndefined()
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('创建并添加靶点：只发出 create-and-add-target(project)，不再发 created 以免双跳', async () => {
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-name-input"]').setValue('New Project')
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await flushPromises()

    expect(createProjectMock).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('created')).toBeUndefined()
    expect(wrapper.emitted('create-and-add-target')).toEqual([[project]])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('空名称在两个入口都就地提示且不发请求', async () => {
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('workspace.project.nameRequired')
    expect(createProjectMock).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="project-create-only"]').trigger('click')
    expect(createProjectMock).not.toHaveBeenCalled()
  })

  it('连续点击只发一次创建请求', async () => {
    let resolveCreate!: (value: unknown) => void
    createProjectMock.mockImplementationOnce(
      () => new Promise(resolve => { resolveCreate = resolve })
    )
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-name-input"]').setValue('New Project')
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await wrapper.get('[data-testid="project-create-only"]').trigger('click')

    expect(createProjectMock).toHaveBeenCalledTimes(1)
    resolveCreate({ data: project })
    await flushPromises()
    expect(createProjectMock).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('created')).toBeUndefined()
    expect(wrapper.emitted('create-and-add-target')).toEqual([[project]])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('两条路径事件互斥：仅创建只发 created，连续录入只发 create-and-add-target', async () => {
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-name-input"]').setValue('First Project')
    await wrapper.get('[data-testid="project-create-only"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('created')).toEqual([[project]])
    expect(wrapper.emitted('create-and-add-target')).toBeUndefined()

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await wrapper.get('[data-testid="project-name-input"]').setValue('Second Project')
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('created')).toHaveLength(1)
    expect(wrapper.emitted('create-and-add-target')).toEqual([[project]])
  })

  it('创建失败优先展示后端业务原因', async () => {
    createProjectMock.mockRejectedValueOnce({ response: { data: { message: '项目名称已存在' } } })
    const wrapper = renderDialog()
    await wrapper.get('[data-testid="project-name-input"]').setValue('Existing')
    await wrapper.get('[data-testid="project-create-and-add-target"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('项目名称已存在')
    expect(wrapper.emitted('create-and-add-target')).toBeUndefined()
  })
})
