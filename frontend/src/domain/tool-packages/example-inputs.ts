import axios from 'axios'
import { asRecord } from './manifest'

export function parseToolExampleParams(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('示例参数必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

export function formatToolExampleParams(params: Record<string, unknown> | null | undefined): string {
  return JSON.stringify(params ?? {}, null, 2)
}

/**
 * 管理端写接口多为 `silent: true`，Axios 的 message 只剩状态码。
 * 优先取后端 `message`，其次 `detail`（数组取 msg，字符串直接用）。
 */
export function extractToolExampleErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status
    const data = error.response?.data as
      | { message?: unknown; detail?: unknown }
      | undefined
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message
    }
    const detail = data?.detail
    if (Array.isArray(detail)) {
      const messages = detail
        .map(item => asRecord(item)?.msg)
        .filter((msg): msg is string => typeof msg === 'string' && Boolean(msg))
      if (messages.length) return messages.join('；')
    }
    if (typeof detail === 'string' && detail.trim()) {
      return detail
    }
    if (status === 403) return '需要管理员权限'
    if (status === 401) return '登录状态已失效，请重新登录'
    if (status === 409) return '数据冲突，请修改后重试'
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return fallback
}
