import { test } from 'vitest'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(rootDir, relativePath), 'utf8')
}

test('认证页应复用统一 AuthShell 页面外壳', () => {
  assert.equal(existsSync(resolve(rootDir, 'src/components/auth/AuthShell.vue')), true)

  // 自助注册与找回密码已下线，仅保留登录页
  assert.equal(existsSync(resolve(rootDir, 'src/views/auth/Register.vue')), false)
  assert.equal(existsSync(resolve(rootDir, 'src/views/auth/ForgotPassword.vue')), false)

  for (const relativePath of ['src/views/auth/Login.vue']) {
    const source = readSource(relativePath)

    assert.equal(source.includes('AuthShell'), true, relativePath)
    assert.equal(source.includes('class="auth-page"'), false, relativePath)
    assert.equal(source.includes('class="auth-container"'), false, relativePath)
    assert.equal(source.includes('class="auth-card"'), false, relativePath)
    assert.equal(source.includes('class="auth-title"'), false, relativePath)
  }
})

test('AuthShell 应提供品牌视觉区和表单卡片区', () => {
  const source = readSource('src/components/auth/AuthShell.vue')

  assert.equal(source.includes('auth-shell'), true)
  assert.equal(source.includes('auth-shell__brand'), true)
  assert.equal(source.includes('auth-shell__card'), true)
  assert.equal(source.includes('<slot />'), true)
})

test('AuthShell 品牌区应跟随主题 token，避免浅色主题下深底深字', () => {
  const source = readSource('src/components/auth/AuthShell.vue')

  // 背景、标题、说明与局部底色必须走主题变量，不能再硬编码暗色渐变/半透明白。
  assert.equal(source.includes('@bg-body'), true)
  assert.equal(source.includes('@bg-surface'), true)
  assert.equal(source.includes('@text-primary'), true)
  assert.equal(source.includes('@text-secondary'), true)
  assert.equal(source.includes('#07080f'), false)
  assert.equal(source.includes('rgba(255, 255, 255, 0.08)'), false)
  assert.equal(source.includes('rgba(203, 213, 225'), false)
  assert.equal(source.includes('rgba(148, 163, 184'), false)
})
