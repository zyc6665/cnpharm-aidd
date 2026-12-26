/**
 * 退出登录结果分类。
 *
 * - `completed`：服务端已注销当前 refresh 会话并清理 Cookie。
 * - `already_invalid`：服务端返回 401，说明会话本已失效，按退出成功处理。
 * - `local_only`：超时/网络中断/5xx 等，本地登录态必须清掉，但服务端 Cookie
 *   可能仍然有效，不能向用户展示「退出成功」。
 */
export type LogoutOutcome = 'completed' | 'already_invalid' | 'local_only'

export function classifyLogoutError(error: unknown): LogoutOutcome {
  const status = (
    error as { response?: { status?: unknown } } | null | undefined
  )?.response?.status
  return status === 401 ? 'already_invalid' : 'local_only'
}

export function logoutFeedbackKey(
  outcome: LogoutOutcome
): 'auth.logoutSuccess' | 'auth.logoutLocalOnly' {
  return outcome === 'local_only' ? 'auth.logoutLocalOnly' : 'auth.logoutSuccess'
}
