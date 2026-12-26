import { describe, expect, it } from 'vitest'
import type { ResearchProject } from '@/types/projects'
import {
  PROJECT_ACCESS_REASON_KEYS,
  isProjectRole,
  projectRoleAllows,
  resolveProjectAccessState
} from './access'

const baseInput = {
  projectId: 'p1',
  project: null as Pick<ResearchProject, 'id' | 'role' | 'status'> | null,
  loading: false,
  loadFailed: false,
  loaded: false
}

describe('project access contract', () => {
  it('matches backend RBAC ranks: viewer < runner < editor < owner', () => {
    expect(isProjectRole('owner')).toBe(true)
    expect(isProjectRole('admin')).toBe(false)
    expect(isProjectRole(undefined)).toBe(false)

    expect(projectRoleAllows('viewer', 'read')).toBe(true)
    expect(projectRoleAllows('viewer', 'run')).toBe(false)
    expect(projectRoleAllows('runner', 'run')).toBe(true)
    expect(projectRoleAllows('runner', 'write')).toBe(false)
    expect(projectRoleAllows('editor', 'run')).toBe(true)
    expect(projectRoleAllows('editor', 'write')).toBe(true)
    expect(projectRoleAllows('owner', 'write')).toBe(true)
    expect(projectRoleAllows('owner', 'admin')).toBe(true)
    expect(projectRoleAllows('editor', 'admin')).toBe(false)
    // `admin` 是平台角色，项目成员校验会当「无成员行」拒绝，不能算可运行。
    expect(projectRoleAllows('admin', 'run')).toBe(false)
    expect(projectRoleAllows('unknown', 'read')).toBe(false)
  })

  it('requires a project when the form needs one, and allows none when not required', () => {
    expect(
      resolveProjectAccessState({ ...baseInput, projectId: '', required: true })
    ).toMatchObject({ status: 'missing', allowed: false, reasonKey: PROJECT_ACCESS_REASON_KEYS.missing })
    expect(
      resolveProjectAccessState({ ...baseInput, projectId: '', required: false })
    ).toMatchObject({ status: 'not_required', allowed: true, reasonKey: '' })
  })

  it('treats loading, failed and not-found projects as unknown (blocked + retryable)', () => {
    expect(resolveProjectAccessState({ ...baseInput, loading: true })).toMatchObject({
      status: 'pending',
      allowed: false,
      retryable: true,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.pending
    })
    expect(resolveProjectAccessState({ ...baseInput, loadFailed: true })).toMatchObject({
      status: 'unknown',
      allowed: false,
      retryable: true
    })
    expect(resolveProjectAccessState({ ...baseInput, loaded: true })).toMatchObject({
      status: 'unknown',
      allowed: false,
      retryable: true,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.unknown
    })
  })

  it('allows confirmed roles and blocks insufficient or missing roles', () => {
    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'runner', status: 'active' }
      })
    ).toMatchObject({ status: 'allowed', allowed: true, reasonKey: '' })

    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'viewer', status: 'active' }
      })
    ).toMatchObject({
      status: 'forbidden',
      allowed: false,
      retryable: true,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.forbiddenRun
    })

    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'runner', status: 'active' },
        action: 'write'
      })
    ).toMatchObject({
      status: 'forbidden',
      allowed: false,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.forbiddenWrite
    })

    // 角色字段缺失/未知：不能当作合法用户放行。
    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'admin', status: 'active' }
      })
    ).toMatchObject({ status: 'unknown', allowed: false, retryable: true })
  })

  it('never authorizes from cached role while refreshing or after a refresh failure', () => {
    // 缓存保留旧角色仅用于展示；重新校验中或刷新失败时都不能据此授予提交权限。
    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'owner', status: 'active' },
        loading: true,
        loaded: true
      })
    ).toMatchObject({
      status: 'pending',
      allowed: false,
      retryable: true,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.pending
    })
    expect(
      resolveProjectAccessState({
        ...baseInput,
        project: { id: 'p1', role: 'owner', status: 'active' },
        loadFailed: true,
        loaded: true
      })
    ).toMatchObject({
      status: 'unknown',
      allowed: false,
      retryable: true,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.unknown
    })
  })

  it('rejects a project record whose id does not match the selected project', () => {
    expect(
      resolveProjectAccessState({
        ...baseInput,
        projectId: 'p2',
        project: { id: 'p1', role: 'owner', status: 'active' }
      })
    ).toMatchObject({ status: 'unknown', allowed: false, retryable: true })
  })
})
