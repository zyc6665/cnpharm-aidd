import { afterEach, describe, expect, it } from 'vitest'
import {
  SSO_REDIRECT_KEY,
  consumeSsoRedirect,
  safeInternalPath,
  saveSsoRedirect
} from './sso'

describe('utils/sso', () => {
  afterEach(() => {
    sessionStorage.clear()
  })

  it('只接受站内路径', () => {
    expect(safeInternalPath('/tasks?x=1')).toBe('/tasks?x=1')
    expect(safeInternalPath('//evil.example')).toBeNull()
    expect(safeInternalPath('https://evil.example')).toBeNull()
    expect(safeInternalPath('/\\evil.example')).toBeNull()
    expect(safeInternalPath(undefined)).toBeNull()
  })

  it('保存后只能消费一次', () => {
    saveSsoRedirect('/projects/1')
    expect(sessionStorage.getItem(SSO_REDIRECT_KEY)).toBe('/projects/1')
    expect(consumeSsoRedirect()).toBe('/projects/1')
    expect(consumeSsoRedirect()).toBeNull()
  })

  it('非法目标直接清空，避免 open redirect', () => {
    saveSsoRedirect('//evil.example')
    expect(sessionStorage.getItem(SSO_REDIRECT_KEY)).toBeNull()
  })
})
