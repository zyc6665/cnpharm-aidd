import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test('locale initialization goes through the safe storage wrapper', () => {
  const source = readFileSync(resolve('src/locales/index.ts'), 'utf8')

  // 直接访问 localStorage（包括 typeof localStorage）会在 getter 抛 SecurityError 时
  // 让整个模块导入失败，必须统一走 safeLocalStorage。
  assert.equal(source.includes("from '@/utils/safe-storage'"), true)
  assert.equal(source.includes('safeLocalStorage.getItem'), true)
  assert.equal(source.includes('safeLocalStorage.setItem'), true)
  assert.equal(source.includes('localStorage'), false)
  assert.equal(source.includes('typeof localStorage'), false)
})
