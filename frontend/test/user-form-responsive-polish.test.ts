import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(rootDir, relativePath), 'utf8')
}

test('收藏页搜索框应使用响应式样式类', () => {
  const source = readSource('src/views/user/Favorites.vue')

  assert.equal(source.includes('favorites-search-input'), true)
  assert.equal(source.includes('style="width: 200px"'), false)
})
