import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { ToolPackage } from '@/types/tool-packages'
import { getToolExampleSlots, parseToolExampleParams } from './example-inputs'

function toolPackage(manifest: Record<string, unknown>): ToolPackage {
  return {
    id: 'package-1',
    slug: 'example-tool',
    name: 'Example Tool',
    status: 'published',
    owner_id: 'user-1',
    current_version: {
      id: 'version-1',
      version: '1.0.0',
      manifest,
      manifest_digest: 'sha256:abc',
      signature: 'cosign:abc',
      is_signed: true,
      validation_status: 'valid',
      validation_errors: []
    },
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z'
  }
}

test('从 manifest 输入槽提取示例槽位，默认必填', () => {
  const slots = getToolExampleSlots(
    toolPackage({
      artifacts: {
        inputs: [
          { name: 'protein_pdb', type: 'protein_structure@1' },
          { name: 'ligand_sdf', type: 'ligand_structure@1', required: false },
          { type: 'no-name' }
        ]
      }
    })
  )
  assert.deepEqual(slots, [
    { name: 'protein_pdb', required: true },
    { name: 'ligand_sdf', required: false }
  ])
})

test('没有 manifest 时返回空槽位', () => {
  assert.deepEqual(getToolExampleSlots(null), [])
  assert.deepEqual(getToolExampleSlots(toolPackage({})), [])
})

test('示例参数只接受 JSON 对象', () => {
  assert.deepEqual(parseToolExampleParams('{"ph": 7.4}'), { ph: 7.4 })
  assert.throws(() => parseToolExampleParams('[1, 2]'), /JSON 对象/)
  assert.throws(() => parseToolExampleParams('null'), /JSON 对象/)
  assert.throws(() => parseToolExampleParams('not-json'))
})
