import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ModelGuide from './ModelGuide.vue'
import i18n from '@/locales'

const routerPush = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
}))

const slotStub = { template: '<div><slot /><slot name="actions" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  AAlert: slotStub,
  ARow: slotStub,
  ACol: slotStub,
  ACard: slotStub,
  ATable: { props: ['columns', 'dataSource'], template: '<div />' },
  ASteps: slotStub,
  AStep: slotStub,
}

describe('模型接入指南目录与快捷入口（U35）', () => {
  const scrollIntoView = vi.fn()
  const scrollTo = vi.fn()

  beforeEach(() => {
    routerPush.mockReset()
    scrollIntoView.mockReset()
    scrollTo.mockReset()
    Element.prototype.scrollIntoView = scrollIntoView
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo
  })

  it('吸顶目录可点击定位并高亮当前章节', async () => {
    const wrapper = mount(ModelGuide, {
      global: { plugins: [i18n], stubs },
      attachTo: document.body,
    })

    const tocItems = wrapper.findAll('.model-guide__toc-item')
    expect(tocItems).toHaveLength(7)
    expect(wrapper.find('[data-testid="guide-jumpbar"]').exists()).toBe(true)
    expect(wrapper.find('.model-guide__toc').classes()).toContain('model-guide__toc')

    await tocItems[1]!.trigger('click')

    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect((scrollIntoView.mock.contexts[0] as HTMLElement | undefined)?.id).toBe('image')
    expect(tocItems[1]!.classes()).toContain('active')
    expect(wrapper.find('[data-testid="guide-jumpbar"]').text()).toContain('构建镜像')

    wrapper.unmount()
  })

  it('提供返回当前步骤与回到顶部快捷入口', async () => {
    const wrapper = mount(ModelGuide, {
      global: { plugins: [i18n], stubs },
      attachTo: document.body,
    })

    await wrapper.findAll('.model-guide__toc-item')[2]!.trigger('click')
    scrollIntoView.mockClear()

    await wrapper.find('[data-testid="guide-back-current"]').trigger('click')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect((scrollIntoView.mock.contexts[0] as HTMLElement | undefined)?.id).toBe('contract')

    await wrapper.find('[data-testid="guide-back-top"]').trigger('click')
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    expect(wrapper.findAll('.model-guide__toc-item')[0]!.classes()).toContain('active')

    wrapper.unmount()
  })
})
