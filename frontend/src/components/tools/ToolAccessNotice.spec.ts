import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

import ToolAccessNotice from './ToolAccessNotice.vue'

const stubs = {
  'a-button': {
    props: ['loading'],
    emits: ['click'],
    template: '<button class="a-button" @click="$emit(\'click\')"><slot /></button>'
  }
}

describe('ToolAccessNotice', () => {
  it('renders the translated reason and allows retry when retryable', async () => {
    const wrapper = mount(ToolAccessNotice, {
      props: { reasonKey: 'tools.access.projectUnknown', retryable: true, testId: 'form-access' },
      global: { stubs }
    })
    expect(wrapper.find('[data-testid="form-access"]').text()).toContain('tools.access.projectUnknown')
    await wrapper.find('[data-testid="tool-access-retry"]').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('renders nothing without a reason and hides retry when not retryable', () => {
    const empty = mount(ToolAccessNotice, { props: {}, global: { stubs } })
    expect(empty.find('[data-testid="tool-access-notice"]').exists()).toBe(false)

    const forbidden = mount(ToolAccessNotice, {
      props: { message: 'blocked' },
      global: { stubs }
    })
    expect(forbidden.text()).toContain('blocked')
    expect(forbidden.find('[data-testid="tool-access-retry"]').exists()).toBe(false)
  })
})
