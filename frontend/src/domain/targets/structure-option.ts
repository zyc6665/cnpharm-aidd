import { formatDateTimeMinutes, parseServerDate } from '@/utils/datetime'
import type { ProteinStructureDetail } from '@/types/targets'

/**
 * 结构下拉的显示文案。
 *
 * 同一蛋白经常有多个结构（重复预测、导入的复合物、准备后的结构），
 * 它们的 `id` 是 UUID，直接给用户看没有任何区分度。这里按「来源 · 模型 · pLDDT ·
 * 是否已准备 · 创建时间」拼一行，最后附 id 前 8 位，便于在日志与工单里对齐。
 */
const SOURCE_LABELS: Record<string, string> = {
  PREDICTED: '预测结构',
  IMPORTED: '导入结构',
  PREPARED: '准备结构'
}

const SOURCE_SHORT_LABELS: Record<string, string> = {
  PREDICTED: '预测',
  IMPORTED: '导入',
  PREPARED: '准备'
}

export function structureSourceLabel(sourceType: string | null | undefined): string {
  if (!sourceType) return '结构'
  return SOURCE_LABELS[sourceType] ?? sourceType
}

export function structureOptionLabel(structure: ProteinStructureDetail): string {
  const customName = structure.display_name?.trim() || ''
  const filename = structure.filename?.trim() || ''
  const primary = customName || filename

  if (primary) {
    const meta: string[] = []
    if (structure.source_type) {
      meta.push(SOURCE_SHORT_LABELS[structure.source_type] ?? structure.source_type)
    }
    if (structure.prepared_urn || structure.prepared_file_id) {
      meta.push('已准备')
    }
    if (typeof structure.plddt_mean === 'number' && Number.isFinite(structure.plddt_mean)) {
      meta.push(`pLDDT ${structure.plddt_mean.toFixed(1)}`)
    }
    const suffix = meta.length ? `（${meta.join(' · ')}）` : ''
    return `${primary}${suffix}`
  }

  const parts: string[] = []
  const source = structureSourceLabel(structure.source_type)
  const model = structure.model?.name || structure.tool?.name || ''
  parts.push(model ? `${source} · ${model}` : source)
  if (typeof structure.plddt_mean === 'number' && Number.isFinite(structure.plddt_mean)) {
    parts.push(`pLDDT ${structure.plddt_mean.toFixed(1)}`)
  }
  if (structure.prepared_urn || structure.prepared_file_id) {
    parts.push('已准备')
  }
  const created = formatDateTimeMinutes(structure.created_at)
  if (created) {
    parts.push(created)
  }
  return `${parts.join(' · ')}（${structure.id.slice(0, 8)}）`
}

/**
 * 按创建时间倒序，最新的排在最前。
 *
 * 「默认看最新」本身没错，错的是**只能**看最新：多结构时用户必须能切回去，
 * 否则早先那个结构上的口袋与残基就永远看不到（它们挂在旧结构 id 上）。
 */
export function sortStructuresByNewest(
  structures: ProteinStructureDetail[]
): ProteinStructureDetail[] {
  return [...structures].sort((left, right) => {
    const leftTime = parseServerDate(left.created_at)?.getTime() ?? 0
    const rightTime = parseServerDate(right.created_at)?.getTime() ?? 0
    if (leftTime === rightTime) return left.id.localeCompare(right.id)
    return rightTime - leftTime
  })
}
