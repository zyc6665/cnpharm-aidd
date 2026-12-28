import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NotFoundPage from './404.vue'

const state = vi.hoisted(() => ({ loggedIn: false }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/stores', () => ({
  useUserStore: () => ({ isLoggedIn: state.loggedIn }),
}))

const AppErrorStateStub = defineComponent({
  props: ['code', 'title', 'description', 'actionText', 'to'],
  template:
    '<div class="error-state-stub" :data-code="code" :data-to="to" :data-action="actionText">{{ description }}</div>',
})

function mountPage() {
  return mount(NotFoundPage, { global: { stubs: { AppErrorState: AppErrorStateStub } } })
}

describe('404 页面不存在 (U36)', () => {
  beforeEach(() => {
    state.loggedIn = false
  })

  it('未登录时引导前往登录页，并说明链接可能已失效', () => {
    state.loggedIn = false
    const wrapper = mountPage()
    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/login')
    expect(stub.attributes('data-action')).toBe('error.goToLogin')
    expect(stub.text()).toContain('error.404.description')
  })

  it('已登录时引导返回工作台', () => {
    state.loggedIn = true
    const wrapper = mountPage()
    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/workspace')
    expect(stub.attributes('data-action')).toBe('error.backToWorkspace')
  })
})
