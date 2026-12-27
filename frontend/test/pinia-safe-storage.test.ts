import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test('pinia 持久化插件使用容错 storage，避免 localStorage getter 抛错导致启动白屏', () => {
  const source = readFileSync(resolve('src/stores/index.ts'), 'utf8')

  assert.equal(source.includes('createPersistedState'), true)
  assert.equal(source.includes('createSafeStorage'), true)
  assert.equal(source.includes('piniaPluginPersistedstate'), false)
  // 不能使用默认插件实例（或其等价的无 storage 配置），否则初始化时直接读 window.localStorage。
  assert.equal(/createPersistedState\(\s*\)/.test(source), false)
  assert.equal(source.includes('createPersistedState({ storage: createSafeStorage() })'), true)
})
