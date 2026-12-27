import { getTarget, listStructures, listTargets } from '@/api/targets'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type {
  ProteinDetail,
  ProteinStructureDetail,
  TargetSummary
} from '@/types/targets'

export const TARGET_PAGE_SIZE = 100
export const MAX_TARGET_PAGE_SIZE = 200

export interface TargetStructureTreeProtein {
  protein: ProteinDetail
  structures: ProteinStructureDetail[]
  loadFailed: boolean
  error?: string
}

export interface TargetStructureTree {
  target: TargetSummary
  proteins: TargetStructureTreeProtein[]
  failedProteinIds: string[]
}

export interface ProjectStructureEntry {
  targetId: string
  targetName: string
  proteinId: string
  proteinName: string
  structure: ProteinStructureDetail
}

export interface ProjectImportableProtein {
  targetId: string
  targetName: string
  proteinId: string
  proteinName: string
  /** `null` 表示该蛋白的结构列表加载失败，不能断言「没有结构」。 */
  structureCount: number | null
}

export interface ProjectTargetWithoutProteins {
  targetId: string
  targetName: string
}

export interface ProjectTargetFailure {
  id: string
  name: string
  reason: string
}

export interface ProjectProteinFailure {
  targetId: string
  targetName: string
  proteinId: string
  proteinName: string
  reason: string
}

export interface ProjectStructureInventory {
  entries: ProjectStructureEntry[]
  importableProteins: ProjectImportableProtein[]
  targetsWithoutProteins: ProjectTargetWithoutProteins[]
  failedTargets: ProjectTargetFailure[]
  failedProteinIds: string[]
  failedProteins: ProjectProteinFailure[]
  loadedTargetIds: string[]
  targetCount: number
  proteinCount: number
  /** 本次加载的分页游标与总数（供“加载更多”与覆盖范围提示使用）。 */
  page: number
  pageSize: number
  totalTargets: number
  hasMoreTargets: boolean
  nextPage: number | null
  /** 靶点列表分页是否已全部取完。 */
  listComplete: boolean
  /** 列表取完且所有靶点/蛋白结构都加载成功，才能断言“项目确实没有结构”。 */
  complete: boolean
}

export interface ProjectStructureInventoryLoadOptions {
  page?: number
  pageSize?: number
}

function assertTargetBelongsToProject(projectId: string, target: TargetSummary): void {
  if (projectId && target.project_id && target.project_id !== projectId) {
    throw new Error('target does not belong to project')
  }
}

function failureReason(cause: unknown): string {
  return resolveTargetErrorMessage(cause, '')
}

/** 展开行加载：靶点详情（含蛋白）+ 每个蛋白的结构列表，允许部分蛋白失败并保留原因。 */
export async function loadTargetStructureTree(
  projectId: string,
  targetId: string
): Promise<TargetStructureTree> {
  const targetResponse = await getTarget(targetId)
  const target = targetResponse.data
  assertTargetBelongsToProject(projectId, target)

  const proteins = target.proteins ?? []
  const settled = await Promise.allSettled(
    proteins.map(async protein => ({
      protein,
      response: await listStructures(protein.id)
    }))
  )

  const failedProteinIds: string[] = []
  const treeProteins: TargetStructureTreeProtein[] = proteins.map((protein, index) => {
    const result = settled[index]
    if (result && result.status === 'fulfilled') {
      return {
        protein,
        structures: result.value.response.data.items ?? [],
        loadFailed: false
      }
    }
    failedProteinIds.push(protein.id)
    return {
      protein,
      structures: [],
      loadFailed: true,
      error: failureReason(result?.status === 'rejected' ? result.reason : undefined)
    }
  })

  return { target, proteins: treeProteins, failedProteinIds }
}

function normalizePageOptions(options: ProjectStructureInventoryLoadOptions): {
  page: number
  pageSize: number
} {
  const rawPage = Number.isFinite(options.page) ? Math.floor(options.page as number) : 1
  const rawSize = Number.isFinite(options.pageSize)
    ? Math.floor(options.pageSize as number)
    : TARGET_PAGE_SIZE
  return {
    page: Math.max(1, rawPage),
    pageSize: Math.min(MAX_TARGET_PAGE_SIZE, Math.max(1, rawSize))
  }
}

/**
 * 项目级结构清单（结构准备弹窗用）：每次只取一个靶点分页并逐靶点拉取蛋白与结构。
 * 明确返回分页总数/是否还有下一页与失败原因；只有 `complete` 为真且无条目时才能
 * 展示“项目中还没有结构”，避免 2000+ 靶点被静默截断或部分失败被当成空项目。
 */
export async function loadProjectStructureInventory(
  projectId: string,
  options: ProjectStructureInventoryLoadOptions = {}
): Promise<ProjectStructureInventory> {
  const { page, pageSize } = normalizePageOptions(options)
  const response = await listTargets(projectId, {
    page,
    page_size: pageSize
  })
  const rawItems = response.data.items ?? []
  const ownTargets = rawItems.filter(
    item => !item.project_id || item.project_id === projectId
  )
  const totalTargets = Math.max(response.data.total ?? rawItems.length, rawItems.length)
  const listComplete = rawItems.length === 0 || page * pageSize >= totalTargets
  const hasMoreTargets = !listComplete
  const nextPage = hasMoreTargets ? page + 1 : null

  const settled = await Promise.allSettled(
    ownTargets.map(target => loadTargetStructureTree(projectId, target.id))
  )

  const entries: ProjectStructureEntry[] = []
  const importableProteins: ProjectImportableProtein[] = []
  const targetsWithoutProteins: ProjectTargetWithoutProteins[] = []
  const failedTargets: ProjectTargetFailure[] = []
  const failedProteins: ProjectProteinFailure[] = []
  const failedProteinIds: string[] = []
  const loadedTargetIds: string[] = []

  settled.forEach((result, index) => {
    const fallbackTarget = ownTargets[index]
    if (!fallbackTarget) {
      return
    }
    loadedTargetIds.push(fallbackTarget.id)
    if (!result || result.status === 'rejected') {
      failedTargets.push({
        id: fallbackTarget.id,
        name: fallbackTarget.name,
        reason: failureReason(result?.status === 'rejected' ? result.reason : undefined)
      })
      return
    }
    const tree = result.value
    if (tree.proteins.length === 0) {
      targetsWithoutProteins.push({
        targetId: tree.target.id,
        targetName: tree.target.name
      })
      return
    }
    for (const treeProtein of tree.proteins) {
      if (treeProtein.loadFailed) {
        failedProteinIds.push(treeProtein.protein.id)
        failedProteins.push({
          targetId: tree.target.id,
          targetName: tree.target.name,
          proteinId: treeProtein.protein.id,
          proteinName: treeProtein.protein.name,
          reason: treeProtein.error ?? ''
        })
        importableProteins.push({
          targetId: tree.target.id,
          targetName: tree.target.name,
          proteinId: treeProtein.protein.id,
          proteinName: treeProtein.protein.name,
          structureCount: null
        })
        continue
      }
      importableProteins.push({
        targetId: tree.target.id,
        targetName: tree.target.name,
        proteinId: treeProtein.protein.id,
        proteinName: treeProtein.protein.name,
        structureCount: treeProtein.structures.length
      })
      for (const structure of treeProtein.structures) {
        entries.push({
          targetId: tree.target.id,
          targetName: tree.target.name,
          proteinId: treeProtein.protein.id,
          proteinName: treeProtein.protein.name,
          structure
        })
      }
    }
  })

  entries.sort((a, b) => {
    const targetOrder = a.targetName.localeCompare(b.targetName)
    if (targetOrder !== 0) return targetOrder
    const proteinOrder = a.proteinName.localeCompare(b.proteinName)
    if (proteinOrder !== 0) return proteinOrder
    const aTime = a.structure.created_at ?? ''
    const bTime = b.structure.created_at ?? ''
    return bTime.localeCompare(aTime)
  })

  return {
    entries,
    importableProteins,
    targetsWithoutProteins,
    failedTargets,
    failedProteinIds,
    failedProteins,
    loadedTargetIds,
    targetCount: loadedTargetIds.length,
    proteinCount: importableProteins.length,
    page,
    pageSize,
    totalTargets,
    hasMoreTargets,
    nextPage,
    listComplete,
    complete:
      listComplete &&
      loadedTargetIds.length >= totalTargets &&
      failedTargets.length === 0 &&
      failedProteins.length === 0
  }
}

function dedupeBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const map = new Map<string, T>()
  for (const item of items) {
    map.set(keyOf(item), item)
  }
  return [...map.values()]
}

/** 合并“加载更多”的分页结果：去重条目与失败项，保留最新分页状态。 */
export function mergeProjectStructureInventories(
  previous: ProjectStructureInventory,
  next: ProjectStructureInventory
): ProjectStructureInventory {
  const entries = dedupeBy(
    [...previous.entries, ...next.entries],
    entry => `${entry.targetId}:${entry.proteinId}:${entry.structure.id}`
  )
  const importableProteins = dedupeBy(
    [...previous.importableProteins, ...next.importableProteins],
    protein => `${protein.targetId}:${protein.proteinId}`
  )
  const targetsWithoutProteins = dedupeBy(
    [...previous.targetsWithoutProteins, ...next.targetsWithoutProteins],
    target => target.targetId
  )
  const failedTargets = dedupeBy([...previous.failedTargets, ...next.failedTargets], target => target.id)
  const failedProteins = dedupeBy(
    [...previous.failedProteins, ...next.failedProteins],
    protein => protein.proteinId
  )
  const loadedTargetIds = [...new Set([...previous.loadedTargetIds, ...next.loadedTargetIds])]
  const listComplete = next.listComplete
  return {
    entries,
    importableProteins,
    targetsWithoutProteins,
    failedTargets,
    failedProteinIds: failedProteins.map(protein => protein.proteinId),
    failedProteins,
    loadedTargetIds,
    targetCount: loadedTargetIds.length,
    proteinCount: importableProteins.length,
    page: next.page,
    pageSize: next.pageSize,
    totalTargets: Math.max(previous.totalTargets, next.totalTargets),
    hasMoreTargets: next.hasMoreTargets,
    nextPage: next.nextPage,
    listComplete,
    complete:
      listComplete &&
      loadedTargetIds.length >= Math.max(previous.totalTargets, next.totalTargets) &&
      failedTargets.length === 0 &&
      failedProteins.length === 0
  }
}
