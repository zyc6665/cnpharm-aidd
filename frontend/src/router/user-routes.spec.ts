import { describe, expect, it } from 'vitest'
import router from '@/router'

describe('个人中心旧链接与保留能力', () => {
  const routes = router.getRoutes()

  it('/user 与 /user/settings 旧地址重定向到收藏页', () => {
    const user = routes.find((route) => route.path === '/user')
    const settings = routes.find((route) => route.path === '/user/settings')

    expect(user?.redirect).toBe('/user/favorites')
    expect(settings?.redirect).toBe('/user/favorites')
  })

  it('不再注册个人资料与账户设置路由', () => {
    const names = routes.map((route) => route.name)

    expect(names).not.toContain('UserCenter')
    expect(names).not.toContain('UserProfile')
    expect(names).not.toContain('UserSettings')
  })

  it('收藏旧链保留为受保护的独立路由', () => {
    const favorites = routes.find((route) => route.path === '/user/favorites')

    expect(favorites?.name).toBe('UserFavorites')
    expect(router.resolve('/user/favorites').meta.requiresAuth).toBe(true)
    expect(favorites).toBeTruthy()
  })

  it('项目设置与管理员权限路由不受影响', () => {
    const projectSettings = router.resolve('/projects/project-1/settings')
    const admin = router.resolve('/admin/users')

    expect(projectSettings.name).toBe('ProjectSettings')
    expect(projectSettings.meta.requiresAuth).toBe(true)
    expect(admin.meta.requiresAdmin).toBe(true)
  })
})
