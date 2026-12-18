import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'vitest'
import assert from 'node:assert/strict'

test('vite config keeps Molstar in a single async chunk to avoid circular TDZ crashes', () => {
  const source = readFileSync(resolve('vite.config.ts'), 'utf8')

  assert.equal(source.includes("return 'molstar'"), true, 'missing unified molstar chunk')

  for (const forbiddenSplit of [
    'molstar-viewer',
    'molstar-rendering',
    'molstar-model',
    'molstar-core',
    'molstar-extensions'
  ]) {
    assert.equal(
      source.includes(`return '${forbiddenSplit}'`),
      false,
      `must not split molstar into ${forbiddenSplit} (causes circular chunk TDZ crash)`
    )
  }
})
