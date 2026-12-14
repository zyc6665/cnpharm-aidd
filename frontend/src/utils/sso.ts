/** 单点登录前端辅助：只允许站内跳转，避免 open redirect。 */

export const SSO_REDIRECT_KEY = 'aidd:sso:redirect'

/** 接受以单个 `/` 开头的站内路径；`//evil.com`、绝对 URL、反斜杠一律拒绝。 */
export function safeInternalPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value.startsWith('/') || value.startsWith('//')) return null
  if (value.includes('\\')) return null
  return value
}

export function saveSsoRedirect(raw: unknown): void {
  const path = safeInternalPath(raw)
  try {
    if (path) {
      sessionStorage.setItem(SSO_REDIRECT_KEY, path)
    } else {
      sessionStorage.removeItem(SSO_REDIRECT_KEY)
    }
  } catch {
    // 隐私模式/禁用存储时忽略：回调统一回工作台。
  }
}

/** 取出并清除跳转目标；登录成功后只消费一次。 */
export function consumeSsoRedirect(): string | null {
  try {
    const path = safeInternalPath(sessionStorage.getItem(SSO_REDIRECT_KEY))
    sessionStorage.removeItem(SSO_REDIRECT_KEY)
    return path
  } catch {
    return null
  }
}
