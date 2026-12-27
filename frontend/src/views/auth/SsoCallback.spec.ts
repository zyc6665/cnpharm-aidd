import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const {
  replaceMock,
  applySsoLoginMock,
  completePortalLoginMock,
  completeOidcLoginMock,
  consumeSsoRedirectMock,
  routeState
} = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  applySsoLoginMock: vi.fn(),
  completePortalLoginMock: vi.fn(),
  completeOidcLoginMock: vi.fn(),
  consumeSsoRedirectMock: vi.fn(),
  routeState: {
    query: {} as Record<string, unknown>,
    meta: { ssoProvider: 'portal' } as Record<string, unknown>
  }
}))

vi.mock('@/stores', () => ({
  useUserStore: () => ({ applySsoLogin: applySsoLoginMock })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useRoute: () => routeState
}))

vi.mock('@/api/auth', () => ({
  completePortalLogin: completePortalLoginMock,
  completeOidcLogin: completeOidcLoginMock
}))

vi.mock('@/utils/sso', () => ({
  consumeSsoRedirect: consumeSsoRedirectMock
}))

vi.mock('ant-design-vue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ant-design-vue')>()
  return {
    ...actual,
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
  }
})

import SsoCallback from './SsoCallback.vue'

function mountCallback() {
  return mount(SsoCallback, {
    global: {
      plugins: [i18n],
      stubs: {
        AuthShell: { props: ['title', 'description'], template: '<div><slot /></div>' },
        'a-spin': true,
        'a-alert': {
          props: ['message', 'description'],
          template: '<div class="alert">{{ message }} {{ description }}</div>'
        },
        'a-button': {
          emits: ['click'],
          template: '<button @click="$emit(\'click\')"><slot /></button>'
        }
      }
    }
  })
}

describe('SsoCallback.vue', () => {
  beforeEach(() => {
    replaceMock.mockReset()
    applySsoLoginMock.mockReset()
    completePortalLoginMock.mockReset()
    completeOidcLoginMock.mockReset()
    consumeSsoRedirectMock.mockReset()
    routeState.query = { code: 'auth-code', state: 'state-1' }
    routeState.meta = { ssoProvider: 'portal' }
  })

  it('门户回调成功后落会话并回跳暂存目标', async () => {
    const user = { id: 'u1', username: 'zhangsan', auth_source: 'portal' }
    completePortalLoginMock.mockResolvedValue({ data: { user } })
    consumeSsoRedirectMock.mockReturnValue('/tasks')

    mountCallback()
    await flushPromises()

    expect(completePortalLoginMock).toHaveBeenCalledWith({
      code: 'auth-code',
      state: 'state-1'
    })
    expect(applySsoLoginMock).toHaveBeenCalledWith({ user })
    expect(replaceMock).toHaveBeenCalledWith('/tasks')
  })

  it('缺少 code/state 时不调用后端并显示失败', async () => {
    routeState.query = {}
    const wrapper = mountCallback()
    await flushPromises()

    expect(completePortalLoginMock).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('统一认证登录失败')
    expect(wrapper.text()).toContain('重新认证')
  })

  it('失败页点击重新认证回到登录页', async () => {
    routeState.query = {}
    const wrapper = mountCallback()
    await flushPromises()

    await wrapper.find('button').trigger('click')
    expect(replaceMock).toHaveBeenCalledWith({ name: 'Login' })
  })

  it('后端拒绝时不写入会话', async () => {
    completePortalLoginMock.mockRejectedValue(new Error('401'))
    const wrapper = mountCallback()
    await flushPromises()

    expect(applySsoLoginMock).not.toHaveBeenCalled()
    expect(replaceMock).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('统一认证登录失败')
  })

  it('后端拒绝时展示后端返回的原因', async () => {
    completePortalLoginMock.mockRejectedValue({
      response: { status: 401, data: { detail: '门户令牌校验失败（9002）' } }
    })
    const wrapper = mountCallback()
    await flushPromises()

    expect(wrapper.text()).toContain('门户令牌校验失败（9002）')
  })

  it('OIDC 路由调用标准 OIDC 回调', async () => {
    routeState.meta = { ssoProvider: 'oidc' }
    completeOidcLoginMock.mockResolvedValue({ data: { user: { id: 'u2' } } })

    mountCallback()
    await flushPromises()

    expect(completeOidcLoginMock).toHaveBeenCalledWith({
      code: 'auth-code',
      state: 'state-1'
    })
    expect(completePortalLoginMock).not.toHaveBeenCalled()
  })
})
