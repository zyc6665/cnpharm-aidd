import { getProtein, getTarget } from '@/api/targets'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type { ProteinDetail } from '@/types/targets'

export type OwnershipResult<T> = ({ ok: true } & T) | { ok: false; reason: string }

export interface ProteinOwnershipContext {
  protein: ProteinDetail
  targetId: string
  projectId: string
}

export interface StructureOwnershipContext extends ProteinOwnershipContext {
  proteinId: string
}

/**
 * 沿蛋白 → 靶点 → 项目核对资源归属。
 *
 * 缺关联字段统一返回归属未确认（带本地原因），接口失败保留可公开业务原因；
 * 调用方仍需在异步返回后核对请求序号，迟到结果不可写页面。
 */
export async function resolveProteinOwnership(
  proteinId: string,
  options: { incompleteReason: string; fallbackError: string }
): Promise<OwnershipResult<ProteinOwnershipContext>> {
  try {
    const proteinResponse = await getProtein(proteinId)
    const protein = proteinResponse.data
    if (!protein?.target_id) {
      return { ok: false, reason: options.incompleteReason }
    }
    const targetResponse = await getTarget(protein.target_id)
    const target = targetResponse.data
    if (!target?.project_id) {
      return { ok: false, reason: options.incompleteReason }
    }
    return {
      ok: true,
      protein,
      targetId: target.id || protein.target_id,
      projectId: target.project_id
    }
  } catch (cause) {
    return {
      ok: false,
      reason: resolveTargetErrorMessage(cause, options.fallbackError)
    }
  }
}

export async function resolveStructureOwnership(
  proteinId: string,
  options: { incompleteReason: string; fallbackError: string }
): Promise<OwnershipResult<StructureOwnershipContext>> {
  if (!proteinId) {
    return { ok: false, reason: options.incompleteReason }
  }
  const resolved = await resolveProteinOwnership(proteinId, options)
  if (!resolved.ok) {
    return resolved
  }
  return { ...resolved, proteinId }
}
