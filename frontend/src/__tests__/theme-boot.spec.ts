import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { THEME_STORAGE_KEY } from '@/stores/app'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8')

function inlineThemeScript(): string {
  const match = html.match(/<script>\s*([\s\S]*?)<\/script>/)
  if (!match?.[1]) throw new Error('index.html 缺少首屏主题内联脚本')
  return match[1]
}

function runBootScript(stored: string | null, throwOnRead = false): string | null {
  if (stored === null) {
    localStorage.removeItem(THEME_STORAGE_KEY)
  } else {
    localStorage.setItem(THEME_STORAGE_KEY, stored)
  }
  if (throwOnRead) {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
  }
  document.documentElement.removeAttribute('data-theme')
  // eslint-disable-next-line no-new-func
  new Function(inlineThemeScript())()
  return document.documentElement.getAttribute('data-theme')
}

describe('index.html 首屏主题脚本', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('首屏骨架默认浅色，仅暗色覆盖为深底', () => {
    assertDefaultLightShell(html)
  })

  it('无偏好、非法值与存储不可用时首帧为浅色', () => {
    expect(runBootScript(null)).toBe('light')
    expect(runBootScript('sepia')).toBe('light')
    expect(runBootScript('light')).toBe('light')
    expect(runBootScript(null, true)).toBe('light')
  })

  it('显式保存过暗色时首帧直接是暗色，避免闪屏', () => {
    expect(runBootScript('dark')).toBe('dark')
  })

  it('非预期值不会被执行，只回退浅色', () => {
    expect(runBootScript("dark'; document.body.innerHTML='x'")).toBe('light')
  })
})

function assertDefaultLightShell(source: string): void {
  expect(source).toContain('html {\n        background: #f8fafc;')
  expect(source).toContain("html[data-theme='dark'] {\n        background: #09090b;")
  expect(source).toContain("var theme = 'light'")
  expect(source).toContain("=== 'dark'")
  expect(source).not.toContain("=== 'light' ? 'light' : 'dark'")
}
