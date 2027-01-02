import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const pocketViewerSource = readFileSync(
  resolve(__dirname, './PocketViewer.vue'),
  'utf8',
)

describe('PocketViewer toolbar layout (#715)', () => {
  it('右上角 .pocket-controls 右侧偏移 >= 48px，避免与 Molstar 原生控制条重叠', () => {
    const match = pocketViewerSource.match(/\.pocket-controls\s*\{([^}]+)\}/)
    expect(match).not.toBeNull()
    const ruleBody = match![1] ?? ''
    const rightMatch = ruleBody.match(/\bright\s*:\s*(\d+)px/)
    expect(rightMatch).not.toBeNull()
    expect(Number(rightMatch![1])).toBeGreaterThanOrEqual(48)
    expect(ruleBody).toMatch(/flex-wrap\s*:\s*wrap/)
  })
})
