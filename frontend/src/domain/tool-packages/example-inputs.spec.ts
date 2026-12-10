import { test } from 'vitest'
import assert from 'node:assert/strict'
import {
  extractToolExampleErrorMessage,
  parseToolExampleParams
} from './example-inputs'

test('示例参数只接受 JSON 对象', () => {
  assert.deepEqual(parseToolExampleParams('{"ph": 7.4}'), { ph: 7.4 })
  assert.throws(() => parseToolExampleParams('[1, 2]'), /JSON 对象/)
  assert.throws(() => parseToolExampleParams('null'), /JSON 对象/)
  assert.throws(() => parseToolExampleParams('not-json'))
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
  assert.equal(
    extractToolExampleErrorMessage(new Error('network down'), '失败'),
    'network down'
  )
})
