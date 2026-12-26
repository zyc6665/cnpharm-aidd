import { effectScope } from 'vue'
import { describe, expect, it } from 'vitest'
import { useOperationGuard } from './useOperationGuard'

describe('useOperationGuard', () => {
  it('keeps the latest operation current and drops earlier or unstarted tokens', () => {
    const guard = useOperationGuard()
    expect(guard.isCurrent(0)).toBe(false)
    const first = guard.begin()
    expect(guard.isCurrent(first)).toBe(true)
    const second = guard.begin()
    expect(guard.isCurrent(first)).toBe(false)
    expect(guard.isCurrent(second)).toBe(true)
  })

  it('invalidates pending operations on any switch, including A -> B -> A', () => {
    const guard = useOperationGuard()
    const token = guard.begin()
    guard.invalidate()
    expect(guard.isCurrent(token)).toBe(false)
    // 即使切回同一上下文（A→B→A），旧令牌仍然失效。
    guard.invalidate()
    expect(guard.isCurrent(token)).toBe(false)
  })

  it('invalidates automatically when the owning scope is disposed', () => {
    const scope = effectScope()
    const guard = scope.run(() => useOperationGuard())!
    const token = guard.begin()
    expect(guard.isCurrent(token)).toBe(true)
    scope.stop()
    expect(guard.isCurrent(token)).toBe(false)
  })
})
