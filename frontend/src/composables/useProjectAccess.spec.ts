import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResearchProject } from '@/types/projects'
import { useProjectAccess } from './useProjectAccess'

function project(id: string, role: ResearchProject['role'], status: ResearchProject['status'] = 'active'): ResearchProject {
  return {
    id,
    organization_id: 'org',
    created_by: 'u1',
    name: id,
    status,
    model_policy: {},
    data_policy: {},
    role,
    membership: role === 'admin' ? null : { id: `m-${id}`, role },
    created_at: '',
    updated_at: ''
  }
}

const disposers: Array<() => void> = []
afterEach(() => {
  while (disposers.length) disposers.pop()!()
})

describe('useProjectAccess', () => {
  it('confirms role from the loaded project list and exposes blocked reasons', async () => {
    const loader = vi.fn().mockResolvedValue([
      project('p-owner', 'owner'),
      project('p-viewer', 'viewer')
    ])
    const projectId = ref('p-owner')
    const access = useProjectAccess({ projectId, loader })
    await flushPromises()

    expect(loader).toHaveBeenCalledTimes(1)
    expect(access.status.value).toBe('allowed')
    expect(access.allowed.value).toBe(true)
    expect(access.blockedReasonKey.value).toBe('')

    projectId.value = 'p-viewer'
    await flushPromises()
    expect(access.status.value).toBe('forbidden')
    expect(access.allowed.value).toBe(false)
    expect(access.blockedReasonKey.value).toBe('tools.access.runForbidden')
    expect(access.retryable.value).toBe(true)

    projectId.value = 'p-missing'
    await flushPromises()
    // 新项目不在已知列表里 → 重新拉取项目列表确认权限；仍找不到则按未知处理。
    expect(loader).toHaveBeenCalledTimes(2)
    expect(access.status.value).toBe('unknown')
    expect(access.allowed.value).toBe(false)
  })

  it('blocks unknown access when loading fails and recovers on retry', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([project('p1', 'editor')])
    const access = useProjectAccess({ projectId: 'p1', loader })
    await flushPromises()

    expect(access.loadFailed.value).toBe(true)
    expect(access.status.value).toBe('unknown')
    expect(access.allowed.value).toBe(false)
    expect(access.retryable.value).toBe(true)

    await access.retry()
    await flushPromises()
    expect(access.loadFailed.value).toBe(false)
    expect(access.status.value).toBe('allowed')
    expect(access.allowed.value).toBe(true)
  })

  it('requires write role when action is write', async () => {
    const loader = vi.fn().mockResolvedValue([project('p1', 'runner'), project('p2', 'editor')])
    const projectId = ref('p1')
    const access = useProjectAccess({ projectId, action: 'write', loader })
    await flushPromises()

    expect(access.status.value).toBe('forbidden')
    expect(access.blockedReasonKey.value).toBe('tools.access.writeForbidden')

    projectId.value = 'p2'
    await flushPromises()
    expect(access.status.value).toBe('allowed')
  })

  it('allows missing project when not required (standalone tool entry)', async () => {
    const loader = vi.fn().mockResolvedValue([])
    const access = useProjectAccess({ projectId: '', required: false, loader })
    await flushPromises()

    expect(access.status.value).toBe('not_required')
    expect(access.allowed.value).toBe(true)
  })

  it('revokes authorization when a refresh fails, then follows viewer and recovers after retry', async () => {
    const loader = vi
      .fn()
      .mockResolvedValueOnce([project('p1', 'owner')])
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce([project('p1', 'viewer')])
      .mockResolvedValueOnce([project('p1', 'owner')])
    const access = useProjectAccess({ projectId: 'p1', loader })
    await flushPromises()
    expect(access.status.value).toBe('allowed')

    // 刷新失败（例如 503）：缓存仍保留旧项目用于展示，但不得继续授权提交。
    await access.retry()
    await flushPromises()
    expect(access.projects.value.map(item => item.id)).toEqual(['p1'])
    expect(access.loadFailed.value).toBe(true)
    expect(access.status.value).toBe('unknown')
    expect(access.allowed.value).toBe(false)
    expect(access.retryable.value).toBe(true)

    // 重试返回降级后的 viewer：明确不足，仍禁止提交。
    await access.retry()
    await flushPromises()
    expect(access.loadFailed.value).toBe(false)
    expect(access.status.value).toBe('forbidden')
    expect(access.allowed.value).toBe(false)

    // 再次重试确认恢复 owner 后才重新放行。
    await access.retry()
    await flushPromises()
    expect(access.status.value).toBe('allowed')
    expect(access.allowed.value).toBe(true)
  })

  it('ignores stale list responses when a newer load has started', async () => {
    let resolveFirst: (items: ResearchProject[]) => void = () => undefined
    let resolveSecond: (items: ResearchProject[]) => void = () => undefined
    const loader = vi
      .fn()
      .mockImplementationOnce(() => new Promise<ResearchProject[]>(resolve => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise<ResearchProject[]>(resolve => { resolveSecond = resolve }))

    const access = useProjectAccess({ projectId: 'p1', loader })
    const retryPromise = access.retry()
    await Promise.resolve()
    resolveSecond([project('p1', 'owner')])
    await retryPromise
    await flushPromises()
    expect(access.status.value).toBe('allowed')

    resolveFirst([project('p1', 'viewer')])
    await flushPromises()
    expect(access.status.value).toBe('allowed')
  })

  it('splits run and write roles for project-scoped uploads (runner run-only vs editor/owner)', async () => {
    const loader = vi.fn().mockResolvedValue([
      project('p-runner', 'runner'),
      project('p-editor', 'editor'),
      project('p-viewer', 'viewer')
    ])
    const projectId = ref('p-runner')
    const access = useProjectAccess({ projectId, loader })
    await flushPromises()

    expect(access.status.value).toBe('allowed')
    expect(access.allowed.value).toBe(true)
    expect(access.canWrite.value).toBe(false)
    expect(access.writeStatus.value).toBe('forbidden')
    expect(access.uploadWriteBlockedReasonKey.value).toBe('tools.access.uploadWriteForbidden')
    expect(access.uploadWriteRetryable.value).toBe(true)

    projectId.value = 'p-editor'
    await flushPromises()
    expect(access.canWrite.value).toBe(true)
    expect(access.uploadWriteBlockedReasonKey.value).toBe('')

    projectId.value = 'p-viewer'
    await flushPromises()
    expect(access.allowed.value).toBe(false)
    expect(access.canWrite.value).toBe(false)
    expect(access.uploadWriteBlockedReasonKey.value).toBe('tools.access.uploadWriteForbidden')
  })

  it('blocks project-scoped uploads while loading/after failure but leaves no-project usage alone', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce([project('p1', 'runner')])
    const access = useProjectAccess({ projectId: 'p1', loader })
    await flushPromises()
    expect(access.canWrite.value).toBe(false)
    expect(access.uploadWriteBlockedReasonKey.value).toBe('tools.access.projectUnknown')

    await Promise.all([access.retry()])
    await flushPromises()
    expect(access.uploadWriteBlockedReasonKey.value).toBe('tools.access.uploadWriteForbidden')

    const noProject = useProjectAccess({
      projectId: '',
      required: false,
      loader: vi.fn().mockResolvedValue([])
    })
    await flushPromises()
    expect(noProject.canWrite.value).toBe(true)
    expect(noProject.uploadWriteBlockedReasonKey.value).toBe('')
  })

  it('skips project loading when disabled (unauthenticated public view) and loads once enabled', async () => {
    const loader = vi.fn().mockResolvedValue([project('p1', 'owner')])
    const enabled = ref(false)
    const projectId = ref('')
    const access = useProjectAccess({
      projectId,
      required: false,
      enabled,
      loader
    })
    await flushPromises()

    expect(loader).not.toHaveBeenCalled()
    expect(access.allowed.value).toBe(true)

    projectId.value = 'p1'
    await flushPromises()
    expect(loader).not.toHaveBeenCalled()

    enabled.value = true
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(access.status.value).toBe('allowed')
  })
})
