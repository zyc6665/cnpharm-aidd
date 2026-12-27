import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

import ToolInputSourceSelector from './ToolInputSourceSelector.vue'

const RadioGroup = defineComponent({
  props: ['value', 'disabled', 'size', 'buttonStyle'],
  emits: ['update:value'],
  template: '<div class="radio-group" :data-value="value" :data-disabled="String(disabled)"><slot /></div>'
})
const RadioButton = defineComponent({
  props: ['value', 'disabled'],
  template: '<button type="button" :value="value" :disabled="disabled"><slot /></button>'
})

const stubs = {
  'a-radio-group': RadioGroup,
  'a-radio-button': RadioButton
}

function mountSelector(props: Record<string, unknown>) {
  return mount(ToolInputSourceSelector, {
    props: {
      modelValue: 'upload',
      options: [
        { value: 'upload', labelKey: 'tools.inputSource.upload' },
        { value: 'project', labelKey: 'tools.inputSource.project' }
      ],
      testId: 'source-group',
      ...props
    },
    global: {
      stubs,
      mocks: { $t: (key: string) => key }
    }
  })
}

describe('ToolInputSourceSelector', () => {
  it('only renders the sources passed in and shows the active source body', () => {
    const wrapper = mountSelector({})
    const buttons = wrapper.findAll('button.radio-button, button')
    expect(buttons.map(button => button.attributes('value'))).toEqual(['upload', 'project'])
    expect(wrapper.find('[data-testid="source-group"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tool-input-source"]').attributes('data-source')).toBe('upload')
  })

  it('emits update:modelValue and change when another source is chosen', async () => {
    const wrapper = mountSelector({})
    const group = wrapper.findComponent(RadioGroup)
    group.vm.$emit('update:value', 'project')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([['project']])
    expect(wrapper.emitted('change')).toEqual([['project', 'upload']])
  })

  it('does not emit when selecting the already active source or while disabled', async () => {
    const wrapper = mountSelector({})
    wrapper.findComponent(RadioGroup).vm.$emit('update:value', 'upload')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    const disabled = mountSelector({ disabled: true })
    disabled.findComponent(RadioGroup).vm.$emit('update:value', 'project')
    await disabled.vm.$nextTick()
    expect(disabled.emitted('update:modelValue')).toBeUndefined()
  })

  it('hides the switch when only one source is supported but still renders its body', () => {
    const wrapper = mountSelector({
      options: [{ value: 'manual', labelKey: 'tools.inputSource.manual' }],
      modelValue: 'manual'
    })
    expect(wrapper.find('.radio-group').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-input-source"]').attributes('data-source')).toBe('manual')
  })

  it('falls back to the first supported source and emits when the current one is unsupported', async () => {
    const wrapper = mountSelector({ modelValue: 'smiles' })
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([['upload']])
    expect(wrapper.emitted('change')).toEqual([['upload', 'smiles']])
    expect(wrapper.find('[data-testid="tool-input-source"]').attributes('data-source')).toBe('upload')
  })

  it('keeps direct input available and shows an empty hint when the current source has no data', () => {
    const wrapper = mountSelector({
      sourceEmpty: true,
      emptyHint: 'tools.inputSource.emptyHistory'
    })
    expect(wrapper.find('[data-testid="tool-input-source-empty"]').text()).toBe(
      'tools.inputSource.emptyHistory'
    )
  })
})
