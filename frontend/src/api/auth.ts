import { get, post, patch, type RequestOptions } from './request'
import type { ApiResponse } from '@/types/api'
import type {
  UserInfo,
  LoginParams,
  LoginResponse,
  AuthTokens
} from '@/types/models'

/** 后端 /auth/config 的公开开关；只含是否启用，不含任何密钥。 */
export interface SsoProviderStatus {
  enabled: boolean
  configured?: boolean
}

export interface AuthConfig {
  password_login_enabled: boolean
  oidc: SsoProviderStatus
  portal: SsoProviderStatus
}

export interface SsoAuthorizeResult {
  authorize_url: string
  state: string
}

export interface SsoCallbackParams {
  code: string
  state: string
}

// 登录方式开关：生产可只开统一认证，此时账号密码表单不展示。
export const getAuthConfig = (
  config?: RequestOptions
): Promise<ApiResponse<AuthConfig>> => {
  return get<AuthConfig>('/auth/config', undefined, config)
}

// 标准 OIDC：后端生成 state 并下发绑定 Cookie，再由浏览器整页跳转。
export const startOidcLogin = (): Promise<ApiResponse<SsoAuthorizeResult>> => {
  return get<SsoAuthorizeResult>('/auth/oidc/authorize')
}

export const completeOidcLogin = (
  params: SsoCallbackParams
): Promise<ApiResponse<LoginResponse>> => {
  return post<LoginResponse>('/auth/oidc/callback', params)
}

// 甲方统一认证门户（UAA OAuth2 变体，appId/clientSecret 协议）。
export const startPortalLogin = (): Promise<ApiResponse<SsoAuthorizeResult>> => {
  return get<SsoAuthorizeResult>('/auth/portal/authorize')
}

export const completePortalLogin = (
  params: SsoCallbackParams
): Promise<ApiResponse<LoginResponse>> => {
  return post<LoginResponse>('/auth/portal/callback', params)
}

// 用户登录（企业内网：账号 + 口令，后端按账号解析本地/LDAP 认证源）。
// 认证信息由后端通过 httpOnly Cookie 下发，响应里即使带 token 前端也忽略。
export const login = (params: LoginParams): Promise<ApiResponse<LoginResponse>> => {
  return post<LoginResponse>('/auth/login', params)
}

// 刷新会话：读取 refresh Cookie 并重设 Cookie，前端不接触 token。
export const refreshToken = (): Promise<ApiResponse<AuthTokens | { access_token?: string }>> => {
  return post<AuthTokens | { access_token?: string }>('/auth/refresh')
}

// 登出（后端清除 Cookie）
// 失败由 user store / AppShell 统一给出可理解提示（401 按已退出，超时或 5xx 提示会话可能仍有效），
// 这里静默是为了避免再弹一条通用错误干扰用户判断。
export const logout = (): Promise<ApiResponse<null>> => {
  return post<null>('/auth/logout', undefined, { silent: true })
}

// 获取当前用户信息（Cookie 会话有效即可返回，无需前端持有 token）
export const getCurrentUser = (config?: RequestOptions): Promise<ApiResponse<UserInfo>> => {
  return get<UserInfo>('/users/me', undefined, config)
}

// 更新当前用户信息
export const updateCurrentUser = (data: Partial<UserInfo>): Promise<ApiResponse<UserInfo>> => {
  return patch<UserInfo>('/users/me', data)
}
