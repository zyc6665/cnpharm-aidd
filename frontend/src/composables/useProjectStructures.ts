import { getTarget, listStructures, listTargets } from '@/api/targets'
import type {
  ProteinDetail,
  ProteinStructureDetail,
  TargetSummary
} from '@/types/targets'

export interface TargetStructureTreeProtein {
  protein: ProteinDetail
  structures: ProteinStructureDetail[]
  loadFailed: boolean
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

export interface ProjectStructureInventory {
  entries: ProjectStructureEntry[]
  importableProteins: ProjectImportableProtein[]
  failedTargets: Array<{ id: string; name: string }>
  failedProteinIds: string[]
  targetCount: number
  proteinCount: number
}

const MAX_TARGET_PAGES = 20
const TARGET_PAGE_SIZE = 100

function assertTargetBelongsToProject(projectId: string, target: TargetSummary): void {
  if (projectId && target.project_id && target.project_id !== projectId) {
    throw new Error('target does not belong to project')
  }
}

/** 展开行加载：靶点详情（含蛋白）+ 每个蛋白的结构列表，允许部分蛋白失败。 */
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
    return { protein, structures: [], loadFailed: true }
  })

  return { target, proteins: treeProteins, failedProteinIds }
}

async function listAllProjectTargets(projectId: string): Promise<TargetSummary[]> {
  const targets: TargetSummary[] = []
  let page = 1
  let seen = 0
  while (page <= MAX_TARGET_PAGES) {
    const response = await listTargets(projectId, {
      page,
      page_size: TARGET_PAGE_SIZE
    })
    const items = response.data.items ?? []
    seen += items.length
    targets.push(
      ...items.filter(item => !item.project_id || item.project_id === projectId)
    )
    const total = response.data.total ?? seen
    if (items.length === 0 || seen >= total) {
      break
    }
    page += 1
  }
  return targets
}

/**
 * 项目级结构清单（结构准备弹窗用）：逐靶点拉取蛋白与结构并记录部分失败，
 * 不把加载失败的靶点/蛋白当成「没有结构」。
 */
export async function loadProjectStructureInventory(
  projectId: string
): Promise<ProjectStructureInventory> {
  const targets = await listAllProjectTargets(projectId)
  const settled = await Promise.allSettled(
    targets.map(target => loadTargetStructureTree(projectId, target.id))
  )

  const entries: ProjectStructureEntry[] = []
  const importableProteins: ProjectImportableProtein[] = []
  const failedTargets: Array<{ id: string; name: string }> = []
  const failedProteinIds: string[] = []
  let proteinCount = 0

  settled.forEach((result, index) => {
    const fallbackTarget = targets[index]
    if (!result || result.status === 'rejected') {
      if (fallbackTarget) {
        failedTargets.push({ id: fallbackTarget.id, name: fallbackTarget.name })
      }
      return
    }
    const tree = result.value
    for (const treeProtein of tree.proteins) {
      proteinCount += 1
      if (treeProtein.loadFailed) {
        failedProteinIds.push(treeProtein.protein.id)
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
    failedTargets,
    failedProteinIds,
    targetCount: targets.length,
    proteinCount
  }
}
