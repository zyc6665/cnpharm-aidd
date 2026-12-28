import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { SchemaProperty } from '@/types/models'
import ModelParameterField from './ModelParameterField.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, te: () => false }),
}))

const NumberInputStub = {
  name: 'AInputNumber',
  props: ['value', 'min', 'max', 'step', 'precision', 'disabled'],
  template: '<input class="number-input" type="number" />',
}

const TextInputStub = {
  name: 'AInput',
  props: ['value', 'maxlength', 'placeholder', 'disabled'],
  template: '<input class="text-input" type="text" />',
}

const AFormItemStub = {
  props: ['label', 'required', 'extra', 'validateStatus', 'help'],
  template: '<div class="form-item" :data-status="validateStatus" :data-help="help"><slot /></div>',
}

const stubs = {
  AFormItem: AFormItemStub,
  AInputNumber: NumberInputStub,
  AInput: TextInputStub,
  ATextarea: { template: '<textarea class="textarea-input" />' },
  ASelect: { template: '<select class="select-input" />' },
  ASwitch: { template: '<button class="switch-input" />' },
}

function mountField(property: SchemaProperty, value?: unknown, fieldKey = 'num_samples', extraProps: Record<string, unknown> = {}) {
  return mount(ModelParameterField, {
    props: { fieldKey, property, value: value as never, ...extraProps },
    global: { stubs },
  })
}

describe('ModelParameterField', () => {
  it('renders integer parameters as numeric inputs with step 1 and precision 0', () => {
    const wrapper = mountField({ type: 'integer', minimum: 1, maximum: 1000 }, 100)

    expect(wrapper.find('.text-input').exists()).toBe(false)
    const input = wrapper.findComponent(NumberInputStub)
    expect(input.exists()).toBe(true)
    expect(input.props('step')).toBe(1)
    expect(input.props('precision')).toBe(0)
    expect(input.props('min')).toBe(1)
    expect(input.props('max')).toBe(1000)
  })

  it('keeps decimal parameters on the numeric input with fractional precision', () => {
    const wrapper = mountField({ type: 'number' }, 1.5, 'temperature')

    const input = wrapper.findComponent(NumberInputStub)
    expect(input.exists()).toBe(true)
    expect(input.props('precision')).toBe(3)
  })

  it('renders string parameters as text inputs', () => {
    const wrapper = mountField({ type: 'string' }, 'value', 'label')

    expect(wrapper.findComponent(NumberInputStub).exists()).toBe(false)
    expect(wrapper.find('.text-input').exists()).toBe(true)
  })

  it('U27 validateOnBlur 首次不报错，失焦空字段后才显示错误', async () => {
    const wrapper = mountField(
      { type: 'string' },
      '',
      'sequence',
      { required: true, validateOnBlur: true }
    )
    const formItem = wrapper.findComponent(AFormItemStub)
    expect(formItem.props('help')).toBeUndefined()

    wrapper.findComponent(TextInputStub).vm.$emit('blur')
    await wrapper.vm.$nextTick()
    expect(wrapper.findComponent(AFormItemStub).props('help')).toBeTruthy()
  })

  it('U27 forceValidate 在提交尝试后立即显示错误', () => {
    const wrapper = mountField(
      { type: 'string' },
      '',
      'sequence',
      { required: true, validateOnBlur: true, forceValidate: true }
    )
    expect(wrapper.findComponent(AFormItemStub).props('help')).toBeTruthy()
  })
})
