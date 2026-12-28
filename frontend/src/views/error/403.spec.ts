import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ForbiddenPage from './403.vue'

const state = vi.hoisted(() => ({
  loggedIn: true,
  route: { fullPath: '/403', query: {} as Record<string, unknown> },
}))

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key}:${Object.values(params).join('|')}` : key,
  }),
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
  return mount(ForbiddenPage, { global: { stubs: { AppErrorState: AppErrorStateStub } } })
}

describe('403 无权限页面 (U36)', () => {
  beforeEach(() => {
    state.loggedIn = true
    state.route = { fullPath: '/403', query: {} }
    window.history.replaceState({}, '')
  })

  it('保留来源上下文并提供安全返回上一页与联系管理员指引', () => {
    state.route = { fullPath: '/403', query: { from: '/projects/p-1/settings' } }
    window.history.replaceState({ back: '/projects/p-1' }, '')
    const wrapper = mountPage()

    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/projects/p-1')
    expect(stub.attributes('data-action')).toBe('error.backToPrevious')
    expect(stub.text()).toContain('error.403.description')
    expect(stub.text()).toContain('error.403.source:/projects/p-1/settings')
    expect(stub.text()).toContain('error.403.contactAdmin')
  })

  it('历史与当前同路径时回退工作台，避免死循环', () => {
    state.loggedIn = true
    window.history.replaceState({ back: '/403' }, '')
    const wrapper = mountPage()

    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/workspace')
    expect(stub.attributes('data-action')).toBe('error.backToWorkspace')
  })

  it('未登录且无法返回时回退首页，外链来源路径被忽略', () => {
    state.loggedIn = false
    state.route = { fullPath: '/403', query: { redirect: '//evil.example/path' } }
    window.history.replaceState({ back: '/403' }, '')
    const wrapper = mountPage()

    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/')
    expect(stub.attributes('data-action')).toBe('error.backHome')
    expect(stub.text()).not.toContain('evil.example')
  })

  it('过滤指向 /403 自身的来源路径，既不展示也不作为返回目标', () => {
    for (const from of ['/403', '/403?redirect=/projects/p-1']) {
      state.loggedIn = true
      state.route = { fullPath: '/403', query: { from } }
      window.history.replaceState({}, '')
      const wrapper = mountPage()

      const stub = wrapper.get('.error-state-stub')
      expect(stub.attributes('data-to')).toBe('/workspace')
      expect(stub.attributes('data-action')).toBe('error.backToWorkspace')
      expect(stub.text()).not.toContain('error.403.source')
      wrapper.unmount()
    }
  })

  it('无历史记录但存在合法来源路径时安全返回来源页并显示返回上一页', () => {
    state.loggedIn = true
    state.route = { fullPath: '/403', query: { from: '/projects/p-1' } }
    window.history.replaceState({}, '')
    const wrapper = mountPage()

    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/projects/p-1')
    expect(stub.attributes('data-action')).toBe('error.backToPrevious')
    expect(stub.text()).toContain('error.403.source:/projects/p-1')
  })

  it('历史指向 /403 自身时忽略它，改用合法来源路径', () => {
    state.loggedIn = true
    state.route = { fullPath: '/403?from=/projects/p-1', query: { from: '/projects/p-1' } }
    window.history.replaceState({ back: '/403' }, '')
    const wrapper = mountPage()

    const stub = wrapper.get('.error-state-stub')
    expect(stub.attributes('data-to')).toBe('/projects/p-1')
    expect(stub.attributes('data-action')).toBe('error.backToPrevious')
  })
})
