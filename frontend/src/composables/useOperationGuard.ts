import { getCurrentScope, onScopeDispose } from 'vue'

/**
 * 异步写操作（提交、上传、回执写入、跳转）的作用域令牌。
 *
 * 用法：
 *   const opId = guard.begin()        // 提交/上传开始时
 *   const res = await api(...)
 *   if (!guard.isCurrent(opId)) return // 切项目/切来源/卸载后丢弃这次回执
 *   ...
 *   guard.invalidate()                // 任何上下文变化：切项目、切来源、重置、卸载
 *
 * 注意：
 * - 只要发生切换就 `invalidate()`（包括 A→B→A），不能只比较项目 id；
 * - 已经发出的请求无法撤回，但旧回执不能再写状态、再发下一请求或跳转；
 * - `finally` 里也必须先判 `isCurrent(opId)` 才能清 busy，避免旧操作清掉新操作的加载态；
 * - 在组件 setup 中创建时，组件卸载自动作废。
 */
export interface OperationGuard {
  begin(): number
  invalidate(): void
  isCurrent(token: number): boolean
}

export function useOperationGuard(): OperationGuard {
  let epoch = 0
  const api: OperationGuard = {
    begin(): number {
      epoch += 1
      return epoch
    },
    invalidate(): void {
      epoch += 1
    },
    isCurrent(token: number): boolean {
      return token === epoch && token > 0
    }
  }
  if (getCurrentScope()) {
    onScopeDispose(() => {
      epoch += 1
    })
  }
  return api
}
