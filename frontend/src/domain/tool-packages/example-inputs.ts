import axios from 'axios'
import { getToolPackageArtifactSlots, asRecord } from './manifest'
import type { ToolPackage } from '@/types/tool-packages'
import type { ToolVersion } from '@/types/models'

export interface ToolExampleSlot {
  name: string
  required: boolean
}

export function getToolExampleSlots(
  packageItem: ToolPackage | null | undefined
): ToolExampleSlot[] {
  return getToolPackageArtifactSlots(packageItem, 'inputs')
    .map(slot => ({
      name: String(slot.name ?? '').trim(),
      required: slot.required !== false
    }))
    .filter(slot => Boolean(slot.name))
}

function isFileSchema(fieldSchema: Record<string, unknown>): boolean {
  if (fieldSchema.format === 'file' || fieldSchema.type === 'file') {
    return true
  }
  return ['anyOf', 'oneOf', 'allOf'].some(key => {
    const branches = fieldSchema[key]
    return Array.isArray(branches) && branches.some(branch => {
      const record = asRecord(branch)
      return record ? isFileSchema(record) : false
    })
  })
}

/**
 * 槽位必须按**目标版本**取：历史版本可能声明了与当前交付包不同的输入槽。
 * 优先版本 config 的 tool_package_manifest.artifacts.inputs，其次参数 schema
 * 里的文件字段（兼容 builtin 工具）。
 */
export function getToolExampleSlotsFromVersion(
  version: ToolVersion | null | undefined
): ToolExampleSlot[] {
  const config = asRecord(version?.config)
  if (!config) return []
  const manifest =
    asRecord(config.tool_package_manifest) ??
    asRecord(asRecord(config.tool_package)?.manifest)
  const inputs = asRecord(manifest?.artifacts)?.inputs
  if (Array.isArray(inputs)) {
    const slots = inputs
      .map(item => asRecord(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .map(item => ({
        name: String(item.name ?? '').trim(),
        required: item.required !== false
      }))
      .filter(slot => Boolean(slot.name))
    if (slots.length) return slots
  }

  const schema =
    asRecord(config.parameters_schema) ?? asRecord(config.input_schema)
  const properties = asRecord(schema?.properties)
  if (!properties) return []
  const required = new Set(Array.isArray(schema?.required) ? schema?.required : [])
  return Object.entries(properties)
    .filter(([, fieldSchema]) => {
      const record = asRecord(fieldSchema)
      return record ? isFileSchema(record) : false
    })
    .map(([name]) => ({ name, required: required.has(name) }))
}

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
