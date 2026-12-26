import { test } from 'vitest'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(rootDir, relativePath), 'utf8')
}

test('个人资料与账户自助设置页已移除，不再暴露在路由与导航中', () => {
  assert.equal(existsSync(resolve(rootDir, 'src/views/user/index.vue')), false)
  assert.equal(existsSync(resolve(rootDir, 'src/views/user/Profile.vue')), false)
  assert.equal(existsSync(resolve(rootDir, 'src/views/user/Settings.vue')), false)

  const routerSource = readSource('src/router/index.ts')
  for (const name of ['UserCenter', 'UserProfile', 'UserSettings']) {
    assert.equal(routerSource.includes(`name: '${name}'`), false, `路由不应再注册 ${name}`)
  }
  assert.equal(routerSource.includes("path: '/user/settings'"), true)
  assert.equal(routerSource.includes("redirect: '/user/favorites'"), true)
})

test('侧栏与命令面板不再提供账户设置，保留主题、退出与收藏', () => {
  const shellSource = readSource('src/components/layout/AppShell.vue')
  const paletteSource = readSource('src/components/common/CommandPalette.vue')

  assert.equal(shellSource.includes("to=\"/user/settings\""), false)
  assert.equal(shellSource.includes("t('user.settings')"), false)
  assert.equal(shellSource.includes('SettingOutlined'), false)
  // 主题切换与退出登录保留在侧栏底部
  assert.equal(shellSource.includes('toggleTheme'), true)
  assert.equal(shellSource.includes("t('nav.logout')"), true)
  assert.equal(shellSource.includes('handleLogout'), true)

  assert.equal(paletteSource.includes("'/user/settings'"), false)
  assert.equal(paletteSource.includes("t('user.settings')"), false)
  assert.equal(paletteSource.includes('SettingOutlined'), false)
  assert.equal(paletteSource.includes("'/user/favorites'"), true)
})

test('收藏旧链保留为受保护路由，收藏迁至工具页签', () => {
  const routerSource = readSource('src/router/index.ts')
  const toolsSource = readSource('src/views/tools/List.vue')

  assert.equal(routerSource.includes("path: '/user/favorites'"), true)
  assert.equal(routerSource.includes("name: 'UserFavorites'"), true)
  assert.equal(existsSync(resolve(rootDir, 'src/views/user/Favorites.vue')), true)
  assert.equal(toolsSource.includes('value="favorites"'), true)
})
