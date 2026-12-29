/**
 * 结果产物的三态口径：可下载 / 可预览 / 仅有记录。
 *
 * 结果列表只有任务级摘要（`ProjectResultSummary`），没有产物字段；要判断
 * 「这条结果到底能下载什么」，唯一可信的来源是结果详情 `GET /results/{task_id}`
 * 的 `outputs[]` 与 `output_data`。本模块只做纯函数映射，不替后端猜：
 *
 * - `outputs[]` 里有带 `version_id` 的产物 → 可下载（能拼出版本下载地址）；
 * - 没有可下载产物、但 `output_data` 有键 → 可预览（详情页的原始输出 JSON）；
 * - 两者都没有 → 仅有记录（只保留执行记录，没有可用产物）。
 *
 * 字段缺失（尚未加载成功）时返回 `null`，页面显示占位而不是硬标成「仅有记录」。
 */

import type { ProjectResultDetail } from '@/types/compounds'

export type ResultArtifactAvailability = 'downloadable' | 'previewable' | 'record_only'

type ResultAvailabilitySource = Pick<ProjectResultDetail, 'outputs' | 'output_data'>

function hasOutputData(outputData: Record<string, unknown> | null | undefined): boolean {
  return Boolean(outputData) && Object.keys(outputData ?? {}).length > 0
}

/**
 * 判定一条结果的产物可用性。返回 `null` 表示「依据不足」——调用方应展示
 * 未检测 / 加载失败，而不是把它当成「仅有记录」。
 */
export function classifyResultAvailability(
  detail: ResultAvailabilitySource | null | undefined
): ResultArtifactAvailability | null {
  if (!detail) {
    return null
  }

  const outputs = Array.isArray(detail.outputs) ? detail.outputs : []
  if (outputs.some((output) => Boolean(output?.version_id))) {
    return 'downloadable'
  }
  if (hasOutputData(detail.output_data)) {
    return 'previewable'
  }
  return 'record_only'
}

export function resultAvailabilityLabelKey(state: ResultArtifactAvailability): string {
  return `results.availability.${state}`
}

export function resultAvailabilityHintKey(state: ResultArtifactAvailability): string {
  return `results.availability.${state}Hint`
}

/** 三态徽标颜色：与状态标签体系保持一致（绿=可用，蓝=可看，灰=只有记录）。 */
export function resultAvailabilityColor(state: ResultArtifactAvailability): string {
  if (state === 'downloadable') return 'green'
  if (state === 'previewable') return 'blue'
  return 'default'
}
