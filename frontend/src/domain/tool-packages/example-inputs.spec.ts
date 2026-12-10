import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { ToolPackage } from '@/types/tool-packages'
import {
  extractToolExampleErrorMessage,
  getToolExampleSlots,
  getToolExampleSlotsFromVersion,
  parseToolExampleParams
} from './example-inputs'
import type { ToolVersion } from '@/types/models'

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


function toolVersion(config: Record<string, unknown>): ToolVersion {
  return {
    id: 'version-1',
    tool_id: 'tool-1',
    version: '1.0.0',
    config,
    is_active: true,
    deprecated: false
  }
}

test('槽位按目标版本配置解析，而不是当前交付包', () => {
  const slots = getToolExampleSlotsFromVersion(
    toolVersion({
      tool_package_manifest: {
        artifacts: {
          inputs: [
            { name: 'receptor', type: 'protein_structure@1' },
            { name: 'ligand', type: 'ligand_structure@1', required: false }
          ]
        }
      }
    })
  )
  assert.deepEqual(slots, [
    { name: 'receptor', required: true },
    { name: 'ligand', required: false }
  ])
})

test('builtin 版本回退到参数 schema 的文件字段', () => {
  const slots = getToolExampleSlotsFromVersion(
    toolVersion({
      input_schema: {
        type: 'object',
        required: ['protein_structure'],
        properties: {
          protein_structure: { type: 'string', format: 'file' },
          ph: { type: 'number' }
        }
      }
    })
  )
  assert.deepEqual(slots, [{ name: 'protein_structure', required: true }])
})

test('错误信息优先取后端 message / detail', () => {
  assert.equal(
    extractToolExampleErrorMessage(
      { isAxiosError: true, response: { status: 409, data: { message: '同名示例已存在' } } },
      '创建失败'
    ),
    '同名示例已存在'
  )
  assert.equal(
    extractToolExampleErrorMessage(
      { isAxiosError: true, response: { status: 422, data: { detail: [{ msg: '未知槽位' }, { msg: '超过大小' }] } } },
      '上传失败'
    ),
    '未知槽位；超过大小'
  )
  assert.equal(
    extractToolExampleErrorMessage({ isAxiosError: true, response: { status: 403 } }, '失败'),
    '需要管理员权限'
  )
})
