import { getToolPackageArtifactSlots } from './manifest'
import type { ToolPackage } from '@/types/tool-packages'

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
