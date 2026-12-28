import { createPinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createApp, nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '../app'

function installPersistedPinia() {
  const app = createApp({ render: () => null })
  const pinia = createPinia()
  // Pinia 只有在 app.use(pinia) 之后才会启用已注册插件，持久化才会真正生效。
  app.use(pinia)
  pinia.use(createPersistedState())
  setActivePinia(pinia)
  return pinia
}

function persistedCollapsed(): boolean | undefined {
  const raw = localStorage.getItem('app')
  if (!raw) return undefined
  return (JSON.parse(raw) as { collapsed?: boolean }).collapsed
}

function flushPersist(store: ReturnType<typeof useAppStore>) {
  ;(store as unknown as { $persist: () => void }).$persist()
}

/** 显式写入并落盘偏好，确保断言读到的是用户真实保存的 collapsed。 */
async function setCollapsedPreference(value: boolean) {
  const store = useAppStore()
  if (store.collapsed === value) {
    store.setCollapsed(!value)
    await nextTick()
  }
  store.setCollapsed(value)
  flushPersist(store)
  return store
}

describe('管理后台自动收起全局导航（U25）', () => {
  beforeEach(() => {
    localStorage.clear()
    installPersistedPinia()
  })

  it('进入管理区自动折叠，但不改写持久化的 collapsed 偏好', async () => {
    const store = await setCollapsedPreference(false)
    expect(persistedCollapsed()).toBe(false)

    store.enterAdminLayout()
    await nextTick()
    flushPersist(store)
    expect(store.isCollapsed).toBe(true)
    // 有效折叠态为 true，但持久化的用户偏好仍是 false
    expect(store.collapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)
  })

  it('离开管理区清空覆盖态，恢复进入前的持久化状态', async () => {
    const store = await setCollapsedPreference(false)

    store.enterAdminLayout()
    expect(store.isCollapsed).toBe(true)

    store.exitAdminLayout()
    await nextTick()
    expect(store.isCollapsed).toBe(false)
    expect(store.collapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)
  })

  it('用户原本已折叠时，进入与离开管理区都保持折叠', async () => {
    const store = await setCollapsedPreference(true)
    expect(persistedCollapsed()).toBe(true)

    store.enterAdminLayout()
    expect(store.isCollapsed).toBe(true)
    expect(store.collapsed).toBe(true)
    expect(persistedCollapsed()).toBe(true)

    store.exitAdminLayout()
    await nextTick()
    expect(store.isCollapsed).toBe(true)
    expect(persistedCollapsed()).toBe(true)
  })

  it('在 /admin 内手动展开只更新覆盖态，离开后恢复原来的折叠偏好', async () => {
    const store = await setCollapsedPreference(false)

    store.enterAdminLayout()
    expect(store.isCollapsed).toBe(true)

    // 在管理区点击折叠按钮：展开，但不得写入持久化的 collapsed
    store.toggleCollapsed()
    await nextTick()
    flushPersist(store)
    expect(store.isCollapsed).toBe(false)
    expect(store.collapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)

    store.exitAdminLayout()
    expect(store.isCollapsed).toBe(false)
    expect(store.collapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)
  })

  it('在 /admin 内刷新/重新进入后不会把临时折叠态写进用户偏好', async () => {
    const store = await setCollapsedPreference(false)
    store.enterAdminLayout()
    await nextTick()
    flushPersist(store)
    expect(store.isCollapsed).toBe(true)
    expect(persistedCollapsed()).toBe(false)

    // 模拟在 /admin 页面刷新：用同一份 localStorage 重新建 store
    installPersistedPinia()
    const refreshed = useAppStore()
    expect(refreshed.collapsed).toBe(false)
    refreshed.enterAdminLayout()
    await nextTick()
    flushPersist(refreshed)
    expect(refreshed.isCollapsed).toBe(true)
    expect(refreshed.collapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)

    refreshed.exitAdminLayout()
    expect(refreshed.isCollapsed).toBe(false)
    expect(persistedCollapsed()).toBe(false)
  })

  it('未进入管理区时调用退出不改变普通工作区的折叠状态', async () => {
    const store = await setCollapsedPreference(false)
    store.exitAdminLayout()
    expect(store.isCollapsed).toBe(false)
    expect(store.collapsed).toBe(false)
  })
})
