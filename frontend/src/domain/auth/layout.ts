/**
 * 哪些路由不套 AppShell（业务侧栏 + 下载入口）。
 *
 * 品牌首页、登录页、统一认证回调与错误页都不该出现业务侧栏：
 * 未登录用户点不动侧栏里的工作台/任务，认证失败时更不该露出下载入口。
 * 回调页面（/auth/oidc/callback、/auth/portal/callback）缺参或换会话失败时
 * 沿用登录页的 AuthShell 布局，只保留重新认证动作。
 */
export const SHELL_LESS_PREFIXES = ['/login', '/auth', '/403', '/404'] as const

export function isShellLessPath(path: string): boolean {
  if (!path || path === '/') return true
  return SHELL_LESS_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`)
  )
}
