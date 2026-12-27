/**
 * 从项目相关请求异常里取可以展示给用户的业务原因。
 *
 * 只使用后端 `ApiResponse.message`；没有后端文案时回退到调用方提供的本地业务兜底，
 * 不把 axios 的 “Request failed with status code …” 或网络库技术信息透给用户。
 */
export function resolveProjectErrorMessage(cause: unknown, fallback: string): string {
  const responseMessage = (cause as { response?: { data?: { message?: unknown } } })?.response?.data
    ?.message
  if (typeof responseMessage === 'string' && responseMessage.trim()) {
    return responseMessage.trim()
  }
  return fallback
}
