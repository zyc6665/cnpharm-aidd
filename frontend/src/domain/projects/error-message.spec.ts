import { describe, expect, it } from 'vitest'
import { resolveProjectErrorMessage } from './error-message'

describe('resolveProjectErrorMessage', () => {
  it('prefers the backend business message', () => {
    expect(
      resolveProjectErrorMessage(
        { response: { data: { message: '无权访问该项目' } } },
        '项目列表加载失败'
      )
    ).toBe('无权访问该项目')
  })

  it('falls back to the local business message instead of exposing transport errors', () => {
    expect(resolveProjectErrorMessage(new Error('Request failed with status code 503'), '暂时无法加载')).toBe('暂时无法加载')
    expect(resolveProjectErrorMessage({ response: { data: { message: '   ' } } }, '兜底提示')).toBe('兜底提示')
    expect(resolveProjectErrorMessage(null, '兜底提示')).toBe('兜底提示')
  })
})
