import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ToolParameterForm from '@/components/tools/ToolParameterForm.vue'
import type { ToolSchema } from '@/types/models'
import i18n from '@/locales'

function makeSchema(overrides: Partial<ToolSchema> = {}): ToolSchema {
  return {
    type: 'object',
    properties: {},
    required: [],
    ...overrides,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const noopProps: Record<string, any> = {}

describe('ToolParameterForm', () => {
  const globalStubs = {
    AFormItem: { props: ['label'], template: '<div class="stub-form-item"><span class="stub-label">{{ label }}</span><slot /></div>' },
    AInput: { template: '<input class="stub-input" />' },
    ATextarea: { template: '<textarea class="stub-textarea" />' },
    AInputNumber: { template: '<input class="stub-number" type="number" />' },
    ASwitch: { template: '<button class="stub-switch" />' },
    ASelect: { template: '<select class="stub-select"><slot /></select>' },
    ASelectOption: { template: '<option class="stub-option"><slot /></option>' },
    AAlert: { props: ['message'], template: '<div class="stub-alert">{{ message }}</div>' },
    AButton: { emits: ['click'], template: '<button type="button" class="stub-button" @click="$emit(\'click\')"><slot /></button>' },
    ArtifactFilePicker: { template: '<div class="stub-artifact-picker" />' },
  }

  it('渲染 string 输入字段', () => {
    const schema = makeSchema({
      properties: { smiles: { type: 'string', title: 'SMILES' } },
    })
    const wrapper = mount(ToolParameterForm, {
      props: { schema, formState: noopProps, fileList: noopProps, selectedArtifacts: noopProps },
      global: { plugins: [i18n], stubs: globalStubs },
    })
    expect(wrapper.find('.stub-form-item').exists()).toBe(true)
    expect(wrapper.find('.stub-input').exists()).toBe(true)
  })

  it('渲染 number 输入字段', () => {
    const schema = makeSchema({
      properties: { iterations: { type: 'number', title: 'Iterations' } },
    })
    const wrapper = mount(ToolParameterForm, {
      props: { schema, formState: noopProps, fileList: noopProps, selectedArtifacts: noopProps },
      global: { plugins: [i18n], stubs: globalStubs },
    })
    expect(wrapper.find('.stub-form-item').exists()).toBe(true)
    expect(wrapper.find('.stub-number').exists()).toBe(true)
  })

  it('渲染 boolean 开关字段', () => {
    const schema = makeSchema({
      properties: { verbose: { type: 'boolean', title: 'Verbose' } },
    })
    const wrapper = mount(ToolParameterForm, {
      props: { schema, formState: noopProps, fileList: noopProps, selectedArtifacts: noopProps },
      global: { plugins: [i18n], stubs: globalStubs },
    })
    expect(wrapper.find('.stub-form-item').exists()).toBe(true)
    expect(wrapper.find('.stub-switch').exists()).toBe(true)
  })

  it('渲染 select 枚举字段', () => {
    const schema = makeSchema({
      properties: { mode: { type: 'string', title: 'Mode', enum: ['fast', 'accurate'] } },
    })
    const wrapper = mount(ToolParameterForm, {
      props: { schema, formState: noopProps, fileList: noopProps, selectedArtifacts: noopProps },
      global: { plugins: [i18n], stubs: globalStubs },
    })
    expect(wrapper.find('.stub-form-item').exists()).toBe(true)
    expect(wrapper.find('.stub-select').exists()).toBe(true)
  })

  it('空 schema 不渲染内容', () => {
    const schema = makeSchema()
    const wrapper = mount(ToolParameterForm, {
      props: { schema, formState: noopProps, fileList: noopProps, selectedArtifacts: noopProps },
      global: { plugins: [i18n], stubs: globalStubs },
    })
    expect(wrapper.find('.stub-form-item').exists()).toBe(false)
  })

  it('已提供模板配体且未填坐标时默认折叠盒子中心并显示自动开盒提示，点击可展开覆盖', async () => {
    const schema = makeSchema({
      properties: {
        exhaustiveness: { type: 'integer', title: 'Exhaustiveness' },
        center_x: { type: 'number', title: '盒子中心 X' },
        center_y: { type: 'number', title: '盒子中心 Y' },
        center_z: { type: 'number', title: '盒子中心 Z' },
      },
    })
    const wrapper = mount(ToolParameterForm, {
      props: {
        schema,
        formState: {},
        fileList: noopProps,
        selectedArtifacts: noopProps,
        autoBoxSource: 'template_ligand',
      },
      global: { plugins: [i18n], stubs: globalStubs },
    })

    expect(wrapper.find('[data-testid="docking-autobox-banner"]').exists()).toBe(true)
    expect(wrapper.find('.stub-alert').text()).toContain('自动')
    expect(wrapper.findAll('.stub-form-item')).toHaveLength(1)

    await wrapper.find('[data-testid="docking-autobox-toggle"]').trigger('click')
    expect(wrapper.findAll('.stub-form-item')).toHaveLength(4)

    await wrapper.find('[data-testid="docking-autobox-toggle"]').trigger('click')
    expect(wrapper.findAll('.stub-form-item')).toHaveLength(1)
  })

  it('已有显式盒子中心坐标时保持展开且不隐藏覆盖值', () => {
    const schema = makeSchema({
      properties: {
        center_x: { type: 'number', title: '盒子中心 X' },
        center_y: { type: 'number', title: '盒子中心 Y' },
        center_z: { type: 'number', title: '盒子中心 Z' },
      },
    })
    const wrapper = mount(ToolParameterForm, {
      props: {
        schema,
        formState: { center_x: 12.5 },
        fileList: noopProps,
        selectedArtifacts: noopProps,
        autoBoxSource: 'binding_pocket',
      },
      global: { plugins: [i18n], stubs: globalStubs },
    })

    expect(wrapper.find('[data-testid="docking-autobox-banner"]').exists()).toBe(true)
    expect(wrapper.findAll('.stub-form-item')).toHaveLength(3)
    expect(wrapper.find('[data-testid="docking-autobox-toggle"]').exists()).toBe(false)
  })
})
