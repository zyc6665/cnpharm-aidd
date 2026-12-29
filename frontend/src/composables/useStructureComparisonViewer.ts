import { ref, shallowRef } from 'vue'
import 'molstar/build/viewer/molstar.css'
import type { Viewer as MolstarViewer } from 'molstar/lib/apps/viewer/app'
import { PluginCommands } from 'molstar/lib/mol-plugin/commands'
import { setSubtreeVisibility } from 'molstar/lib/mol-plugin/behavior/static/state'
import { StateTransforms } from 'molstar/lib/mol-plugin-state/transforms'
import { OrderedSet } from 'molstar/lib/mol-data/int'
import {
  Structure,
  StructureElement,
  StructureProperties,
  Unit,
} from 'molstar/lib/mol-model/structure'
import { Mat4 } from 'molstar/lib/mol-math/linear-algebra'
import { Color } from 'molstar/lib/mol-util/color'
import {
  applyMat4ToPoint,
  buildAlignedExportFilename,
  buildComponentExportFilename,
  extractPdbLigands,
  extractPdbLigandText,
  extractPdbProteinOnlyText,
  extractPdbResidueText,
  isCommonBufferLigand,
  isIdentityMatrix,
  isWaterResName,
  makeResidueSelectionKey,
  molstarFormatFor,
  pickNextPyMolColor,
  selectAlignmentInliers,
  transformPdbCoordinates,
  transformSdfCoordinates,
  type ComparisonColorMode,
  type ComparisonRepresentation,
  type ComparisonStructureFormat,
  type PocketResidueSummary,
  type StructureLigandSummary,
} from '@/domain/viewer/structure-export'
import { AlignSequences } from 'molstar/lib/mol-model/sequence/alignment/sequence'
import { MinimizeRmsd } from 'molstar/lib/mol-math/linear-algebra/3d/minimize-rmsd'
import { alignAndSuperpose, getPositionTable } from 'molstar/lib/mol-model/structure/structure/util/superposition'
import { to_mmCIF } from 'molstar/lib/mol-model/structure/export/mmcif'
import {
  createMolstarViewer,
  disposeMolstarViewer,
  setMolstarBackgroundColor,
  type MolstarBackground,
} from '@/components/tasks/molstar-viewer-kernel'
import { saveBlobAsFile } from '@/utils/protected-file-access'

export interface ComparisonStructureObject {
  id: string
  name: string
  filename: string
  sourceLabel: string
  format: ComparisonStructureFormat
  color: string
  colorMode: ComparisonColorMode
  representation: ComparisonRepresentation
  visible: boolean
  opacity: number
  alignedTo: string | null
  rmsd: number | null
  alignmentScore: number | null
  alignedAtoms: number | null
  totalAtoms: number | null
  transformMatrix: number[] | null
  ligands: StructureLigandSummary[]
  pocketLigand: StructureLigandSummary | null
  pocketRadius: number
  pocketLabelsVisible: boolean
  pocketResidues: PocketResidueSummary[]
  pinnedResidues: PocketResidueSummary[]
  artifactId?: string
  versionId?: string
  projectId?: string
}

export interface SelectedStructurePart {
  objectId: string
  objectName: string
  objectFormat: ComparisonStructureFormat
  key: string
  resName: string
  chainId: string
  resSeq: number
  insCode: string
  isLigand: boolean
  isBuffer: boolean
  atomCount: number
  aligned: boolean
}

export interface AddComparisonStructureInput {
  name: string
  filename: string
  rawText: string
  format: ComparisonStructureFormat
  sourceLabel: string
  color?: string
  representation?: ComparisonRepresentation
  artifactId?: string
  versionId?: string
  projectId?: string
}

export interface AlignmentResultSummary {
  referenceId: string
  mobileId: string
  rmsd: number
  score: number
  alignedAtoms: number
  totalAtoms: number
}

interface InternalStructureEntry {
  rawText: string
  dataRef: string
  baseStructureRef: string
  activeStructureRef: string
  transformRef: string | null
  representationRef: string | null
  ligandComponentRef: string | null
  pocketComponentRef: string | null
  pinnedComponentRef: string | null
}

function buildSingleUnitAlignmentLoci(structure: Structure): StructureElement.Loci | null {
  let bestUnit: Unit.Atomic | null = null
  let bestCaIndices: number[] = []
  let bestFallbackUnit: Unit.Atomic | null = null
  let bestFallbackCount = 0

  const loc = StructureElement.Location.create(structure)
  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const size = OrderedSet.size(unit.elements)
    if (size > bestFallbackCount) {
      bestFallbackCount = size
      bestFallbackUnit = unit
    }
    const caIndices: number[] = []
    const seenSeqIds = new Set<number>()
    for (let i = 0; i < size; i += 1) {
      loc.element = OrderedSet.getAt(unit.elements, i)
      const atomId = StructureProperties.atom.label_atom_id(loc)
      if (atomId !== 'CA') continue
      // 跳过 altloc B/C 等次要构象，避免像 1M17 / 5UG9 这类晶体结构重复计入 CA。
      const altId = StructureProperties.atom.label_alt_id(loc)
      if (altId && altId !== 'A') continue
      const seqId = StructureProperties.residue.label_seq_id(loc)
      if (seenSeqIds.has(seqId)) continue
      seenSeqIds.add(seqId)
      caIndices.push(i)
    }
    if (caIndices.length > bestCaIndices.length) {
      bestCaIndices = caIndices
      bestUnit = unit
    }
  }

  if (bestUnit && bestCaIndices.length >= 3) {
    return StructureElement.Loci(structure, [
      {
        unit: bestUnit,
        indices: OrderedSet.ofSortedArray(bestCaIndices) as OrderedSet<StructureElement.UnitIndex>,
      },
    ])
  }

  if (bestFallbackUnit && bestFallbackCount >= 3) {
    const allIndices = Array.from({ length: bestFallbackCount }, (_, idx) => idx)
    return StructureElement.Loci(structure, [
      {
        unit: bestFallbackUnit,
        indices: OrderedSet.ofSortedArray(allIndices) as OrderedSet<StructureElement.UnitIndex>,
      },
    ])
  }

  return null
}

function extractSubsetPositions(
  positions: MinimizeRmsd.Positions,
  indices: readonly number[],
): MinimizeRmsd.Positions {
  const subset = MinimizeRmsd.Positions.empty(indices.length)
  for (let i = 0; i < indices.length; i += 1) {
    const src = indices[i]!
    subset.x[i] = positions.x[src]!
    subset.y[i] = positions.y[src]!
    subset.z[i] = positions.z[src]!
  }
  return subset
}

const PROTEIN_SUBTYPE_RE = /(polypeptide|cyclic-pseudo-peptide)/i

/**
 * 复用 Mol* 序列比对与 Kabsch 最小二乘，并引入迭代离群点剔除
 * （默认 5 轮、cutoff = 2.0 * max(RMSD, 0.5 Å)），防止晶体结构中柔性末端/无序环把核心域拉歪。
 */
function alignAndSuperposeIterative(
  refLoci: StructureElement.Loci,
  mobileLoci: StructureElement.Loci,
  cycles = 5,
): { rmsd: number; bTransform: Mat4; alignmentScore: number; alignedAtoms: number; totalAtoms: number } {
  const refElem = refLoci.elements[0]
  const mobileElem = mobileLoci.elements[0]
  if (!refElem || !mobileElem) {
    throw new Error('所选结构缺少有效的比对单元')
  }

  const firstLoc = StructureElement.Loci.getFirstLocation(refLoci)
  const subtype = firstLoc ? StructureProperties.entity.subtype(firstLoc) : ''
  const substMatrix = PROTEIN_SUBTYPE_RE.test(subtype) ? 'blosum62' : 'default'

  let aliA: StructureElement.Loci.Element | null = null
  let aliB: StructureElement.Loci.Element | null = null
  let alignmentScore = 0

  try {
    const aligned = AlignSequences.compute(
      { a: refElem, b: mobileElem },
      { substMatrix },
    )
    const countA = OrderedSet.size(aligned.a.indices)
    const countB = OrderedSet.size(aligned.b.indices)
    if (countA >= 3 && countA === countB) {
      aliA = aligned.a
      aliB = aligned.b
      alignmentScore = aligned.score
    }
  } catch {
    // 非蛋白或缺少序列信息的对象回落到 Mol* 默认 alignAndSuperpose。
  }

  if (!aliA || !aliB) {
    const fallback = alignAndSuperpose([refLoci, mobileLoci])[0]
    if (!fallback || !Number.isFinite(fallback.rmsd)) {
      throw new Error('叠合计算未能生成有效变换矩阵')
    }
    const fallbackCount = Math.min(
      StructureElement.Loci.size(refLoci),
      StructureElement.Loci.size(mobileLoci),
    )
    return {
      rmsd: fallback.rmsd,
      bTransform: fallback.bTransform,
      alignmentScore: fallback.alignmentScore,
      alignedAtoms: fallbackCount,
      totalAtoms: fallbackCount,
    }
  }

  const totalAtoms = OrderedSet.size(aliA.indices)
  const posA = getPositionTable(StructureElement.Loci(refLoci.structure, [aliA]), totalAtoms)
  const posB = getPositionTable(StructureElement.Loci(mobileLoci.structure, [aliB]), totalAtoms)

  let activeIndices = Array.from({ length: totalAtoms }, (_, idx) => idx)
  let current = MinimizeRmsd.compute({ a: posA, b: posB })

  for (let cycle = 0; cycle < cycles; cycle += 1) {
    if (!Number.isFinite(current.rmsd)) break
    const mat = Array.from(current.bTransform)
    const distances = new Array<number>(totalAtoms)
    for (let i = 0; i < totalAtoms; i += 1) {
      const [tx, ty, tz] = applyMat4ToPoint(posB.x[i]!, posB.y[i]!, posB.z[i]!, mat)
      const dx = posA.x[i]! - tx
      const dy = posA.y[i]! - ty
      const dz = posA.z[i]! - tz
      distances[i] = Math.sqrt(dx * dx + dy * dy + dz * dz)
    }
    const nextIndices = selectAlignmentInliers(distances, current.rmsd, {
      cutoffFactor: 2.0,
      minFloor: 0.5,
      minKeep: 10,
    })
    if (!nextIndices) break
    if (
      nextIndices.length === activeIndices.length
      && nextIndices.every((idx, pos) => idx === activeIndices[pos])
    ) {
      break
    }
    activeIndices = nextIndices
    current = MinimizeRmsd.compute({
      a: extractSubsetPositions(posA, activeIndices),
      b: extractSubsetPositions(posB, activeIndices),
    })
  }

  if (!Number.isFinite(current.rmsd)) {
    throw new Error('叠合计算未能生成有效变换矩阵')
  }

  return {
    rmsd: current.rmsd,
    bTransform: current.bTransform,
    alignmentScore,
    alignedAtoms: activeIndices.length,
    totalAtoms,
  }
}

function parseHexColor(hex: string): Color {
  const normalized = String(hex || '').trim().replace(/^#/, '')
  const parsed = Number.parseInt(normalized, 16)
  return Color(Number.isFinite(parsed) ? parsed : 0x43a047)
}

function buildRepresentationProps(item: ComparisonStructureObject) {
  const colorTheme =
    item.colorMode === 'uniform'
      ? { name: 'uniform' as const, params: { value: parseHexColor(item.color) } }
      : item.colorMode === 'chain-id'
        ? { name: 'chain-id' as const, params: {} }
        : { name: 'element-symbol' as const, params: {} }

  return {
    type: item.representation,
    color: colorTheme.name,
    colorParams: colorTheme.params,
    typeParams: { alpha: item.opacity },
  }
}

function extractStructureLigandsFromMolstar(structure: Structure): StructureLigandSummary[] {
  const map = new Map<string, StructureLigandSummary>()
  const loc = StructureElement.Location.create(structure)
  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const size = OrderedSet.size(unit.elements)
    for (let i = 0; i < size; i += 1) {
      loc.element = OrderedSet.getAt(unit.elements, i)
      const entityType = StructureProperties.entity.type(loc)
      if (entityType !== 'non-polymer') continue
      const resName = StructureProperties.atom.label_comp_id(loc).trim()
      if (!resName || isWaterResName(resName)) continue
      const chainId = StructureProperties.chain.auth_asym_id(loc).trim() || 'A'
      const resSeq = StructureProperties.residue.auth_seq_id(loc)
      const insCode = (StructureProperties.residue.pdbx_PDB_ins_code(loc) || '').trim()
      const key = makeResidueSelectionKey(resName, chainId, resSeq, insCode)
      const existing = map.get(key)
      if (existing) {
        existing.atomCount += 1
      } else {
        map.set(key, {
          key,
          resName,
          chainId,
          resSeq,
          insCode,
          atomCount: 1,
          isBuffer: isCommonBufferLigand(resName),
        })
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.isBuffer !== b.isBuffer) return a.isBuffer ? 1 : -1
    if (a.atomCount !== b.atomCount) return b.atomCount - a.atomCount
    return a.key.localeCompare(b.key)
  })
}

function buildResidueLoci(
  structure: Structure,
  target: Pick<StructureLigandSummary, 'resName' | 'chainId' | 'resSeq' | 'insCode'>,
): StructureElement.Loci | null {
  const targetRes = target.resName.trim().toUpperCase()
  const targetChain = target.chainId.trim()
  const targetIns = (target.insCode ?? '').trim()
  const lociElements: Array<{ unit: Unit.Atomic; indices: OrderedSet<StructureElement.UnitIndex> }> = []
  const loc = StructureElement.Location.create(structure)

  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const size = OrderedSet.size(unit.elements)
    const matched: number[] = []
    for (let i = 0; i < size; i += 1) {
      loc.element = OrderedSet.getAt(unit.elements, i)
      const resName = StructureProperties.atom.label_comp_id(loc).trim().toUpperCase()
      if (resName !== targetRes) continue
      const chainId = StructureProperties.chain.auth_asym_id(loc).trim() || 'A'
      if (chainId !== targetChain) continue
      const resSeq = StructureProperties.residue.auth_seq_id(loc)
      if (resSeq !== target.resSeq) continue
      const insCode = (StructureProperties.residue.pdbx_PDB_ins_code(loc) || '').trim()
      if (insCode !== targetIns) continue
      matched.push(i)
    }
    if (matched.length > 0) {
      lociElements.push({
        unit,
        indices: OrderedSet.ofSortedArray(matched) as OrderedSet<StructureElement.UnitIndex>,
      })
    }
  }

  return lociElements.length > 0 ? StructureElement.Loci(structure, lociElements) : null
}

function buildProteinOnlyLoci(structure: Structure): StructureElement.Loci | null {
  const lociElements: Array<{ unit: Unit.Atomic; indices: OrderedSet<StructureElement.UnitIndex> }> = []
  const loc = StructureElement.Location.create(structure)
  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const size = OrderedSet.size(unit.elements)
    const matched: number[] = []
    for (let i = 0; i < size; i += 1) {
      loc.element = OrderedSet.getAt(unit.elements, i)
      if (StructureProperties.entity.type(loc) === 'polymer') {
        matched.push(i)
      }
    }
    if (matched.length > 0) {
      lociElements.push({
        unit,
        indices: OrderedSet.ofSortedArray(matched) as OrderedSet<StructureElement.UnitIndex>,
      })
    }
  }
  return lociElements.length > 0 ? StructureElement.Loci(structure, lociElements) : null
}

/**
 * 收集与指定配体任意原子距离 <= radius Å 的全部蛋白残基（整残基扩展语义），
 * 返回按最短距离升序排列的残基清单与覆盖整条残基的 Loci。
 */
function findPocketResiduesAroundLigand(
  structure: Structure,
  ligand: Pick<StructureLigandSummary, 'resName' | 'chainId' | 'resSeq' | 'insCode'>,
  radius: number,
): { residues: PocketResidueSummary[]; loci: StructureElement.Loci | null } {
  const ligLoci = buildResidueLoci(structure, ligand)
  if (!ligLoci || StructureElement.Loci.isEmpty(ligLoci)) {
    return { residues: [], loci: null }
  }

  const ligX: number[] = []
  const ligY: number[] = []
  const ligZ: number[] = []
  for (const elem of ligLoci.elements) {
    const { unit, indices } = elem
    const { elements, conformation } = unit
    const count = OrderedSet.size(indices)
    for (let i = 0; i < count; i += 1) {
      const e = elements[OrderedSet.getAt(indices, i)]!
      ligX.push(conformation.x(e))
      ligY.push(conformation.y(e))
      ligZ.push(conformation.z(e))
    }
  }
  if (ligX.length === 0) return { residues: [], loci: null }

  const rSq = radius * radius
  const matchedResidues = new Map<string, PocketResidueSummary>()
  const loc = StructureElement.Location.create(structure)

  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const { elements, conformation } = unit
    const size = OrderedSet.size(elements)
    for (let i = 0; i < size; i += 1) {
      const e = OrderedSet.getAt(elements, i)
      loc.element = e
      if (StructureProperties.entity.type(loc) !== 'polymer') continue
      const px = conformation.x(e)
      const py = conformation.y(e)
      const pz = conformation.z(e)
      let minSq = Infinity
      for (let k = 0; k < ligX.length; k += 1) {
        const dx = px - ligX[k]!
        const dy = py - ligY[k]!
        const dz = pz - ligZ[k]!
        const dSq = dx * dx + dy * dy + dz * dz
        if (dSq < minSq) minSq = dSq
      }
      if (minSq > rSq) continue
      const resName = StructureProperties.atom.label_comp_id(loc).trim()
      const chainId = StructureProperties.chain.auth_asym_id(loc).trim() || 'A'
      const resSeq = StructureProperties.residue.auth_seq_id(loc)
      const insCode = (StructureProperties.residue.pdbx_PDB_ins_code(loc) || '').trim()
      const key = makeResidueSelectionKey(resName, chainId, resSeq, insCode)
      const dist = Math.sqrt(minSq)
      const existing = matchedResidues.get(key)
      if (!existing) {
        matchedResidues.set(key, { key, resName, chainId, resSeq, insCode, minDist: dist })
      } else if (dist < existing.minDist) {
        existing.minDist = dist
      }
    }
  }

  const residues = Array.from(matchedResidues.values()).sort((a, b) => a.minDist - b.minDist)
  if (residues.length === 0) return { residues: [], loci: null }

  const keySet = new Set(residues.map(r => r.key))
  const loci = buildMultiResidueLoci(structure, keySet)
  return { residues, loci }
}

function buildMultiResidueLoci(
  structure: Structure,
  targetKeys: Set<string>,
): StructureElement.Loci | null {
  if (targetKeys.size === 0) return null
  const lociElements: Array<{ unit: Unit.Atomic; indices: OrderedSet<StructureElement.UnitIndex> }> = []
  const loc = StructureElement.Location.create(structure)

  for (const unit of structure.units) {
    if (!Unit.isAtomic(unit)) continue
    loc.unit = unit
    const size = OrderedSet.size(unit.elements)
    const matched: number[] = []
    for (let i = 0; i < size; i += 1) {
      loc.element = OrderedSet.getAt(unit.elements, i)
      const resName = StructureProperties.atom.label_comp_id(loc).trim()
      const chainId = StructureProperties.chain.auth_asym_id(loc).trim() || 'A'
      const resSeq = StructureProperties.residue.auth_seq_id(loc)
      const insCode = (StructureProperties.residue.pdbx_PDB_ins_code(loc) || '').trim()
      const key = makeResidueSelectionKey(resName, chainId, resSeq, insCode)
      if (targetKeys.has(key)) {
        matched.push(i)
      }
    }
    if (matched.length > 0) {
      lociElements.push({
        unit,
        indices: OrderedSet.ofSortedArray(matched) as OrderedSet<StructureElement.UnitIndex>,
      })
    }
  }

  return lociElements.length > 0 ? StructureElement.Loci(structure, lociElements) : null
}

export function useStructureComparisonViewer() {
  const viewerRef = shallowRef<MolstarViewer | null>(null)
  const objects = ref<ComparisonStructureObject[]>([])
  const internals = new Map<string, InternalStructureEntry>()
  const initializing = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const spinEnabled = ref(false)
  const background = ref<MolstarBackground>('dark')
  const lastAlignment = ref<AlignmentResultSummary | null>(null)
  const selectedPart = ref<SelectedStructurePart | null>(null)
  let clickSub: { unsubscribe: () => void } | null = null

  function findObjectIdForStructure(clickedStructure: Structure): string | null {
    const plugin = viewerRef.value?.plugin
    if (!plugin) return null
    for (const [id, entry] of internals.entries()) {
      const activeStruct = getStructureData(entry.activeStructureRef)
      if (!activeStruct) continue
      if (
        clickedStructure === activeStruct
        || clickedStructure.root === activeStruct
        || clickedStructure.parent === activeStruct
        || clickedStructure.root === activeStruct.root
      ) {
        return id
      }
    }
    return null
  }

  function clearSelection(): void {
    selectedPart.value = null
    const plugin = viewerRef.value?.plugin
    if (plugin) {
      plugin.managers.interactivity.lociSelects.deselectAll()
    }
  }

  function handleCanvasClick(loci: unknown): void {
    const plugin = viewerRef.value?.plugin
    if (!plugin || !StructureElement.Loci.is(loci) || StructureElement.Loci.isEmpty(loci)) {
      selectedPart.value = null
      return
    }
    const objectId = findObjectIdForStructure(loci.structure)
    if (!objectId) {
      selectedPart.value = null
      return
    }
    const item = objects.value.find(o => o.id === objectId)
    const entry = internals.get(objectId)
    if (!item || !entry) return

    const loc = StructureElement.Loci.getFirstLocation(loci)
    if (!loc) return

    const resName = StructureProperties.atom.label_comp_id(loc).trim()
    const chainId = StructureProperties.chain.auth_asym_id(loc).trim() || 'A'
    const resSeq = StructureProperties.residue.auth_seq_id(loc)
    const insCode = (StructureProperties.residue.pdbx_PDB_ins_code(loc) || '').trim()
    const entityType = StructureProperties.entity.type(loc)
    const isLigand = entityType === 'non-polymer' && !isWaterResName(resName)
    const key = makeResidueSelectionKey(resName, chainId, resSeq, insCode)

    const activeStruct = getStructureData(entry.activeStructureRef)
    const wholeLoci = activeStruct
      ? buildResidueLoci(activeStruct, { resName, chainId, resSeq, insCode })
      : loci
    const atomCount = wholeLoci ? StructureElement.Loci.size(wholeLoci) : StructureElement.Loci.size(loci)

    if (wholeLoci) {
      plugin.managers.interactivity.lociSelects.selectOnly({ loci: wholeLoci })
    }

    selectedPart.value = {
      objectId,
      objectName: item.name,
      objectFormat: item.format,
      key,
      resName,
      chainId,
      resSeq,
      insCode,
      isLigand,
      isBuffer: isCommonBufferLigand(resName),
      atomCount,
      aligned: Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix)),
    }
  }

  async function init(host: HTMLElement): Promise<void> {
    if (viewerRef.value) return
    initializing.value = true
    error.value = null
    try {
      const viewer = await createMolstarViewer(host, {
        allowNativeFullscreen: false,
        showControls: false,
        backgroundColor: 0x0b1a2e,
      })
      viewerRef.value = viewer
      clickSub = viewer.plugin.behaviors.interaction.click.subscribe((event) => {
        handleCanvasClick(event?.current?.loci)
      })
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      initializing.value = false
    }
  }

  function dispose(): void {
    clickSub?.unsubscribe()
    clickSub = null
    selectedPart.value = null
    internals.clear()
    objects.value = []
    lastAlignment.value = null
    if (viewerRef.value) {
      disposeMolstarViewer(viewerRef.value)
      viewerRef.value = null
    }
  }

  function getStructureData(refKey: string): Structure | null {
    const plugin = viewerRef.value?.plugin
    if (!plugin) return null
    const cell = plugin.state.data.select(refKey)[0]
    const data = cell?.obj?.data
    return data instanceof Object && 'units' in data ? (data as Structure) : null
  }

  async function rebuildRepresentation(item: ComparisonStructureObject): Promise<void> {
    const plugin = viewerRef.value?.plugin
    const entry = internals.get(item.id)
    if (!plugin || !entry) return

    if (entry.representationRef) {
      try {
        await plugin.build().delete(entry.representationRef).commit()
      } catch {
        // Ignore stale ref cleanup errors.
      }
      entry.representationRef = null
    }
    if (entry.ligandComponentRef) {
      try {
        await plugin.build().delete(entry.ligandComponentRef).commit()
      } catch {
        // Ignore stale ligand ref cleanup errors.
      }
      entry.ligandComponentRef = null
    }
    if (entry.pocketComponentRef) {
      try {
        await plugin.build().delete(entry.pocketComponentRef).commit()
      } catch {
        // Ignore stale pocket ref cleanup errors.
      }
      entry.pocketComponentRef = null
    }
    if (entry.pinnedComponentRef) {
      try {
        await plugin.build().delete(entry.pinnedComponentRef).commit()
      } catch {
        // Ignore stale pinned ref cleanup errors.
      }
      entry.pinnedComponentRef = null
    }

    const structureCell = plugin.state.data.select(entry.activeStructureRef)[0]
    if (!structureCell) return

    const repr = await plugin.builders.structure.representation.addRepresentation(
      structureCell,
      buildRepresentationProps(item) as never,
    )
    entry.representationRef = repr.ref
    setSubtreeVisibility(plugin.state.data, entry.representationRef, !item.visible)

    // 复合物在 Cartoon / Surface 模式下默认同步渲染共晶小分子配体（棒状），便于叠合后直接对比口袋内结合模式。
    const shouldOverlayLigand =
      (item.format === 'pdb' || item.format === 'mmcif')
      && item.representation !== 'ball-and-stick'
    if (shouldOverlayLigand) {
      try {
        const ligandComp = await plugin.builders.structure.tryCreateComponentStatic(structureCell, 'ligand')
        if (ligandComp) {
          const ligandColor =
            item.colorMode === 'uniform'
              ? {
                  name: 'element-symbol' as const,
                  params: {
                    carbonColor: {
                      name: 'uniform' as const,
                      params: { value: parseHexColor(item.color) },
                    },
                  },
                }
              : { name: 'element-symbol' as const, params: {} }
          await plugin.builders.structure.representation.addRepresentation(ligandComp, {
            type: 'ball-and-stick',
            color: ligandColor.name,
            colorParams: ligandColor.params,
            typeParams: { alpha: item.opacity },
          } as never)
          entry.ligandComponentRef = ligandComp.ref
          setSubtreeVisibility(plugin.state.data, ligandComp.ref, !item.visible)
        }
      } catch {
        // 无配体或解析为空时静默跳过。
      }
    }

    await rebuildPocketAndPinnedRepresentations(item, entry)
  }

  async function renderResidueGroup(
    structureCellRef: string,
    loci: StructureElement.Loci,
    item: ComparisonStructureObject,
    label: string,
    showLabels: boolean,
  ): Promise<string | null> {
    const plugin = viewerRef.value?.plugin
    if (!plugin || StructureElement.Loci.isEmpty(loci)) return null
    const bundle = StructureElement.Bundle.fromLoci(loci)
    const comp = await plugin
      .build()
      .to(structureCellRef)
      .apply(StateTransforms.Model.StructureSelectionFromBundle, {
        bundle,
        label,
      })
      .commit()

    const colorParams =
      item.colorMode === 'uniform'
        ? {
            carbonColor: {
              name: 'uniform' as const,
              params: { value: parseHexColor(item.color) },
            },
          }
        : {}

    await plugin.builders.structure.representation.addRepresentation(comp, {
      type: 'ball-and-stick',
      color: 'element-symbol',
      colorParams,
      typeParams: { sizeFactor: 0.16, sizeAspectRatio: 0.75, alpha: 1 },
    } as never)

    if (showLabels) {
      const textColor = background.value === 'dark' ? Color(0xf8fafc) : Color(0x0f172a)
      const borderColor = background.value === 'dark' ? Color(0x0b1a2e) : Color(0xffffff)
      await plugin.builders.structure.representation.addRepresentation(comp, {
        type: 'label',
        color: 'uniform',
        colorParams: { value: textColor },
        typeParams: {
          level: 'residue',
          sizeFactor: 0.72,
          borderWidth: 0.18,
          borderColor,
        },
      } as never)
    }

    setSubtreeVisibility(plugin.state.data, comp.ref, !item.visible)
    return comp.ref
  }

  async function rebuildPocketAndPinnedRepresentations(
    item: ComparisonStructureObject,
    entry: InternalStructureEntry,
  ): Promise<void> {
    const plugin = viewerRef.value?.plugin
    if (!plugin) return

    if (entry.pocketComponentRef) {
      try {
        await plugin.build().delete(entry.pocketComponentRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.pocketComponentRef = null
    }
    if (entry.pinnedComponentRef) {
      try {
        await plugin.build().delete(entry.pinnedComponentRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.pinnedComponentRef = null
    }

    const activeStruct = getStructureData(entry.activeStructureRef)
    if (!activeStruct) return

    if (item.pocketLigand) {
      const { residues, loci } = findPocketResiduesAroundLigand(
        activeStruct,
        item.pocketLigand,
        item.pocketRadius,
      )
      if (loci) {
        entry.pocketComponentRef = await renderResidueGroup(
          entry.activeStructureRef,
          loci,
          item,
          `pocket-${item.pocketLigand.resName}`,
          item.pocketLabelsVisible,
        )
      }
      updateObjectState(item.id, { pocketResidues: residues })
    } else if (item.pocketResidues.length > 0) {
      updateObjectState(item.id, { pocketResidues: [] })
    }

    if (item.pinnedResidues.length > 0) {
      const pinnedKeys = new Set(item.pinnedResidues.map(r => r.key))
      const pinnedLoci = buildMultiResidueLoci(activeStruct, pinnedKeys)
      if (pinnedLoci) {
        entry.pinnedComponentRef = await renderResidueGroup(
          entry.activeStructureRef,
          pinnedLoci,
          item,
          `pinned-${item.id}`,
          true,
        )
      }
    }
  }

  async function addStructure(input: AddComparisonStructureInput): Promise<ComparisonStructureObject | null> {
    const plugin = viewerRef.value?.plugin
    if (!plugin) {
      error.value = '3D 查看器尚未就绪'
      return null
    }
    busy.value = true
    error.value = null
    try {
      const id = `obj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const defaultRep: ComparisonRepresentation =
        input.representation ?? (input.format === 'sdf' || input.format === 'mol2' ? 'ball-and-stick' : 'cartoon')
      const color = input.color ?? pickNextPyMolColor(objects.value.map(o => o.color))
      const colorMode: ComparisonColorMode =
        input.format === 'sdf' || input.format === 'mol2' ? 'element-symbol' : 'uniform'

      const data = await plugin.builders.data.rawData(
        { data: input.rawText, label: input.name },
        { state: { isGhost: false } },
      )
      const trajectory = await plugin.builders.structure.parseTrajectory(
        data,
        molstarFormatFor(input.format),
      )
      const model = await plugin.builders.structure.createModel(trajectory)
      const baseStructure = await plugin.builders.structure.createStructure(model)

      const parsedStruct = getStructureData(baseStructure.ref)
      const ligands: StructureLigandSummary[] =
        input.format === 'pdb'
          ? extractPdbLigands(input.rawText)
          : input.format === 'mmcif' && parsedStruct
            ? extractStructureLigandsFromMolstar(parsedStruct)
            : []

      const item: ComparisonStructureObject = {
        id,
        name: input.name,
        filename: input.filename,
        sourceLabel: input.sourceLabel,
        format: input.format,
        color,
        colorMode,
        representation: defaultRep,
        visible: true,
        opacity: 1,
        alignedTo: null,
        rmsd: null,
        alignmentScore: null,
        alignedAtoms: null,
        totalAtoms: null,
        transformMatrix: null,
        ligands,
        pocketLigand: null,
        pocketRadius: 5,
        pocketLabelsVisible: true,
        pocketResidues: [],
        pinnedResidues: [],
        artifactId: input.artifactId,
        versionId: input.versionId,
        projectId: input.projectId,
      }

      internals.set(id, {
        rawText: input.rawText,
        dataRef: data.ref,
        baseStructureRef: baseStructure.ref,
        activeStructureRef: baseStructure.ref,
        transformRef: null,
        representationRef: null,
        ligandComponentRef: null,
        pocketComponentRef: null,
        pinnedComponentRef: null,
      })

      await rebuildRepresentation(item)
      objects.value = [...objects.value, item]
      await resetCamera()
      return item
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      throw cause
    } finally {
      busy.value = false
    }
  }

  function updateObjectState(id: string, patch: Partial<ComparisonStructureObject>): ComparisonStructureObject | null {
    const idx = objects.value.findIndex(item => item.id === id)
    if (idx < 0) return null
    const updated: ComparisonStructureObject = { ...objects.value[idx]!, ...patch }
    const next = [...objects.value]
    next[idx] = updated
    objects.value = next
    return updated
  }

  async function setObjectVisibility(id: string, visible: boolean): Promise<void> {
    const plugin = viewerRef.value?.plugin
    const entry = internals.get(id)
    const updated = updateObjectState(id, { visible })
    if (!plugin || !entry || !updated) return
    if (entry.representationRef) {
      setSubtreeVisibility(plugin.state.data, entry.representationRef, !visible)
    }
    if (entry.ligandComponentRef) {
      setSubtreeVisibility(plugin.state.data, entry.ligandComponentRef, !visible)
    }
    if (entry.pocketComponentRef) {
      setSubtreeVisibility(plugin.state.data, entry.pocketComponentRef, !visible)
    }
    if (entry.pinnedComponentRef) {
      setSubtreeVisibility(plugin.state.data, entry.pinnedComponentRef, !visible)
    }
  }

  async function setObjectColor(id: string, color: string): Promise<void> {
    const updated = updateObjectState(id, { color, colorMode: 'uniform' })
    if (!updated) return
    await rebuildRepresentation(updated)
  }

  async function setObjectColorMode(id: string, colorMode: ComparisonColorMode): Promise<void> {
    const updated = updateObjectState(id, { colorMode })
    if (!updated) return
    await rebuildRepresentation(updated)
  }

  async function setObjectRepresentation(id: string, representation: ComparisonRepresentation): Promise<void> {
    const updated = updateObjectState(id, { representation })
    if (!updated) return
    await rebuildRepresentation(updated)
  }

  async function setObjectOpacity(id: string, opacity: number): Promise<void> {
    const clamped = Math.max(0.15, Math.min(1, Number(opacity.toFixed(2))))
    const updated = updateObjectState(id, { opacity: clamped })
    if (!updated) return
    await rebuildRepresentation(updated)
  }

  async function focusObject(id: string): Promise<void> {
    const plugin = viewerRef.value?.plugin
    const entry = internals.get(id)
    if (!plugin || !entry) return
    const structure = getStructureData(entry.activeStructureRef)
    if (!structure) return
    const loci = Structure.toStructureElementLoci(structure)
    plugin.managers.camera.focusLoci(loci, { durationMs: 250 })
  }

  async function removeObject(id: string): Promise<void> {
    const plugin = viewerRef.value?.plugin
    const entry = internals.get(id)
    if (plugin && entry) {
      try {
        await plugin.build().delete(entry.dataRef).commit()
      } catch {
        // Ignore already-deleted nodes.
      }
    }
    internals.delete(id)
    objects.value = objects.value.filter(item => item.id !== id)
    if (selectedPart.value?.objectId === id) {
      clearSelection()
    }
    if (lastAlignment.value?.referenceId === id || lastAlignment.value?.mobileId === id) {
      lastAlignment.value = null
    }
  }

  async function clearAll(): Promise<void> {
    const ids = objects.value.map(item => item.id)
    for (const id of ids) {
      await removeObject(id)
    }
    lastAlignment.value = null
  }

  async function applyTransformToMobile(
    item: ComparisonStructureObject,
    entry: InternalStructureEntry,
    matrix: Mat4 | null,
  ): Promise<void> {
    const plugin = viewerRef.value?.plugin
    if (!plugin) return

    // 先移除旧的 representation 与 transform，再从 baseStructure 重建，避免重复叠合累计误差。
    if (entry.representationRef) {
      try {
        await plugin.build().delete(entry.representationRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.representationRef = null
    }
    if (entry.ligandComponentRef) {
      try {
        await plugin.build().delete(entry.ligandComponentRef).commit()
      } catch {
        // Ignore stale ligand ref.
      }
      entry.ligandComponentRef = null
    }
    if (entry.pocketComponentRef) {
      try {
        await plugin.build().delete(entry.pocketComponentRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.pocketComponentRef = null
    }
    if (entry.pinnedComponentRef) {
      try {
        await plugin.build().delete(entry.pinnedComponentRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.pinnedComponentRef = null
    }
    if (entry.transformRef) {
      try {
        await plugin.build().delete(entry.transformRef).commit()
      } catch {
        // Ignore stale ref.
      }
      entry.transformRef = null
    }

    if (matrix) {
      const transformed = await plugin
        .build()
        .to(entry.baseStructureRef)
        .apply(StateTransforms.Model.TransformStructureConformation, {
          transform: {
            name: 'matrix',
            params: { data: matrix, transpose: false },
          },
        })
        .commit()
      entry.transformRef = transformed.ref
      entry.activeStructureRef = transformed.ref
    } else {
      entry.activeStructureRef = entry.baseStructureRef
    }

    await rebuildRepresentation(item)
  }

  async function alignObjects(referenceId: string, mobileId: string): Promise<AlignmentResultSummary> {
    if (referenceId === mobileId) {
      throw new Error('请选择两个不同的结构进行叠合')
    }
    const refEntry = internals.get(referenceId)
    const mobileEntry = internals.get(mobileId)
    const mobileItem = objects.value.find(item => item.id === mobileId)
    if (!refEntry || !mobileEntry || !mobileItem) {
      throw new Error('所选结构不存在或已被移除')
    }
    const refStruct = getStructureData(refEntry.activeStructureRef)
    const mobileStruct = getStructureData(mobileEntry.baseStructureRef)
    if (!refStruct || !mobileStruct) {
      throw new Error('无法读取结构原子数据')
    }

    const refLoci = buildSingleUnitAlignmentLoci(refStruct)
    const mobileLoci = buildSingleUnitAlignmentLoci(mobileStruct)
    if (!refLoci || !mobileLoci) {
      throw new Error('所选结构缺少足够的原子/Cα 残基用于叠合')
    }

    busy.value = true
    error.value = null
    try {
      const match = alignAndSuperposeIterative(refLoci, mobileLoci, 5)
      const matrixArray = Array.from(match.bTransform)
      const updated = updateObjectState(mobileId, {
        alignedTo: referenceId,
        rmsd: match.rmsd,
        alignmentScore: match.alignmentScore,
        alignedAtoms: match.alignedAtoms,
        totalAtoms: match.totalAtoms,
        transformMatrix: matrixArray,
      })
      if (!updated) {
        throw new Error('更新叠合状态失败')
      }

      await applyTransformToMobile(updated, mobileEntry, match.bTransform)
      if (selectedPart.value?.objectId === mobileId) {
        selectedPart.value = { ...selectedPart.value, aligned: true }
      }
      const summary: AlignmentResultSummary = {
        referenceId,
        mobileId,
        rmsd: match.rmsd,
        score: match.alignmentScore,
        alignedAtoms: match.alignedAtoms,
        totalAtoms: match.totalAtoms,
      }
      lastAlignment.value = summary
      await resetCamera()
      return summary
    } finally {
      busy.value = false
    }
  }

  async function resetObjectAlignment(id: string): Promise<void> {
    const entry = internals.get(id)
    const updated = updateObjectState(id, {
      alignedTo: null,
      rmsd: null,
      alignmentScore: null,
      alignedAtoms: null,
      totalAtoms: null,
      transformMatrix: null,
    })
    if (!entry || !updated) return
    busy.value = true
    try {
      await applyTransformToMobile(updated, entry, null)
      if (selectedPart.value?.objectId === id) {
        selectedPart.value = { ...selectedPart.value, aligned: false }
      }
      if (lastAlignment.value?.mobileId === id) {
        lastAlignment.value = null
      }
    } finally {
      busy.value = false
    }
  }

  function buildExportContent(
    id: string,
    requestedFormat: 'pdb' | 'cif',
  ): { filename: string; content: string; mimeType: string; actualFormat: 'pdb' | 'cif' | 'sdf' } {
    const item = objects.value.find(o => o.id === id)
    const entry = internals.get(id)
    if (!item || !entry) {
      throw new Error('结构对象不存在')
    }
    const aligned = Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix))

    if (requestedFormat === 'pdb' && item.format === 'pdb') {
      return {
        filename: buildAlignedExportFilename(item.filename, 'pdb', aligned),
        content: transformPdbCoordinates(entry.rawText, item.transformMatrix),
        mimeType: 'chemical/x-pdb;charset=utf-8',
        actualFormat: 'pdb',
      }
    }

    if (requestedFormat === 'pdb' && item.format === 'sdf') {
      return {
        filename: buildAlignedExportFilename(item.filename, 'sdf', aligned),
        content: transformSdfCoordinates(entry.rawText, item.transformMatrix),
        mimeType: 'chemical/x-mdl-sdfile;charset=utf-8',
        actualFormat: 'sdf',
      }
    }

    const baseStruct = getStructureData(entry.baseStructureRef)
    if (!baseStruct) {
      throw new Error('无法读取结构数据用于导出')
    }
    const exportStruct =
      aligned && item.transformMatrix
        ? Structure.transform(baseStruct, Mat4.fromArray(Mat4.zero(), item.transformMatrix, 0))
        : baseStruct
    const cifText = to_mmCIF(item.name.replace(/\s+/g, '_') || 'structure', exportStruct)
    const content = typeof cifText === 'string' ? cifText : new TextDecoder().decode(cifText)
    return {
      filename: buildAlignedExportFilename(item.filename, 'cif', aligned),
      content,
      mimeType: 'chemical/x-mmcif;charset=utf-8',
      actualFormat: 'cif',
    }
  }

  async function exportObject(id: string, requestedFormat: 'pdb' | 'cif'): Promise<string> {
    const payload = buildExportContent(id, requestedFormat)
    await saveBlobAsFile(payload.content, payload.filename, payload.mimeType)
    return payload.filename
  }

  function selectPartByResidue(objectId: string, part: StructureLigandSummary): void {
    const plugin = viewerRef.value?.plugin
    const item = objects.value.find(o => o.id === objectId)
    const entry = internals.get(objectId)
    if (!plugin || !item || !entry) return
    const activeStruct = getStructureData(entry.activeStructureRef)
    if (!activeStruct) return
    const loci = buildResidueLoci(activeStruct, part)
    if (loci) {
      plugin.managers.interactivity.lociSelects.selectOnly({ loci })
      plugin.managers.camera.focusLoci(loci, { durationMs: 250 })
    }
    selectedPart.value = {
      objectId,
      objectName: item.name,
      objectFormat: item.format,
      key: part.key,
      resName: part.resName,
      chainId: part.chainId,
      resSeq: part.resSeq,
      insCode: part.insCode,
      isLigand: true,
      isBuffer: part.isBuffer,
      atomCount: part.atomCount,
      aligned: Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix)),
    }
  }

  function focusSelectedPart(): void {
    const plugin = viewerRef.value?.plugin
    const sel = selectedPart.value
    if (!plugin || !sel) return
    const entry = internals.get(sel.objectId)
    if (!entry) return
    const activeStruct = getStructureData(entry.activeStructureRef)
    if (!activeStruct) return
    const loci = buildResidueLoci(activeStruct, sel)
    if (loci) {
      plugin.managers.camera.focusLoci(loci, { durationMs: 250 })
    }
  }

  function buildSelectedPartExportContent(
    requestedFormat: 'pdb' | 'cif',
  ): { filename: string; content: string; mimeType: string } {
    const sel = selectedPart.value
    if (!sel) throw new Error('当前未选中任何小分子或残基')
    const item = objects.value.find(o => o.id === sel.objectId)
    const entry = internals.get(sel.objectId)
    if (!item || !entry) throw new Error('所选结构对象不存在')
    const aligned = Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix))

    if (requestedFormat === 'pdb' && item.format === 'pdb') {
      const content = sel.isLigand
        ? extractPdbLigandText(entry.rawText, sel, item.transformMatrix)
        : extractPdbResidueText(entry.rawText, sel, item.transformMatrix)
      return {
        filename: buildComponentExportFilename(item.filename, sel.resName, 'pdb', aligned),
        content,
        mimeType: 'chemical/x-pdb;charset=utf-8',
      }
    }

    const baseStruct = getStructureData(entry.baseStructureRef)
    if (!baseStruct) throw new Error('无法读取结构数据用于导出')
    const exportStruct =
      aligned && item.transformMatrix
        ? Structure.transform(baseStruct, Mat4.fromArray(Mat4.zero(), item.transformMatrix, 0))
        : baseStruct
    const partLoci = buildResidueLoci(exportStruct, sel)
    if (!partLoci) throw new Error('未找到对应的选中原子集合')
    const subStruct = StructureElement.Loci.toStructure(partLoci)
    const cifText = to_mmCIF(`${item.name}_${sel.resName}`.replace(/\s+/g, '_'), subStruct)
    const content = typeof cifText === 'string' ? cifText : new TextDecoder().decode(cifText)
    return {
      filename: buildComponentExportFilename(item.filename, sel.resName, 'cif', aligned),
      content,
      mimeType: 'chemical/x-mmcif;charset=utf-8',
    }
  }

  async function exportSelectedPart(requestedFormat: 'pdb' | 'cif'): Promise<string> {
    const payload = buildSelectedPartExportContent(requestedFormat)
    await saveBlobAsFile(payload.content, payload.filename, payload.mimeType)
    return payload.filename
  }

  function exportSelectedPartAsFile(requestedFormat: 'pdb' | 'cif'): File {
    const payload = buildSelectedPartExportContent(requestedFormat)
    return new File([payload.content], payload.filename, { type: payload.mimeType })
  }

  async function exportProteinOnly(id: string, requestedFormat: 'pdb' | 'cif' = 'pdb'): Promise<string> {
    const item = objects.value.find(o => o.id === id)
    const entry = internals.get(id)
    if (!item || !entry) throw new Error('结构对象不存在')
    const aligned = Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix))

    if (requestedFormat === 'pdb' && item.format === 'pdb') {
      const content = extractPdbProteinOnlyText(entry.rawText, item.transformMatrix)
      const filename = buildComponentExportFilename(item.filename, 'protein', 'pdb', aligned)
      await saveBlobAsFile(content, filename, 'chemical/x-pdb;charset=utf-8')
      return filename
    }

    const baseStruct = getStructureData(entry.baseStructureRef)
    if (!baseStruct) throw new Error('无法读取结构数据用于导出')
    const exportStruct =
      aligned && item.transformMatrix
        ? Structure.transform(baseStruct, Mat4.fromArray(Mat4.zero(), item.transformMatrix, 0))
        : baseStruct
    const proteinLoci = buildProteinOnlyLoci(exportStruct)
    if (!proteinLoci) throw new Error('该结构不包含可导出的蛋白链')
    const subStruct = StructureElement.Loci.toStructure(proteinLoci)
    const cifText = to_mmCIF(`${item.name}_protein`.replace(/\s+/g, '_'), subStruct)
    const content = typeof cifText === 'string' ? cifText : new TextDecoder().decode(cifText)
    const filename = buildComponentExportFilename(item.filename, 'protein', 'cif', aligned)
    await saveBlobAsFile(content, filename, 'chemical/x-mmcif;charset=utf-8')
    return filename
  }

  function exportObjectAsFile(id: string, requestedFormat: 'pdb' | 'cif'): File {
    const payload = buildExportContent(id, requestedFormat)
    return new File([payload.content], payload.filename, { type: payload.mimeType })
  }

  async function resetCamera(): Promise<void> {
    const plugin = viewerRef.value?.plugin
    if (!plugin) return
    await PluginCommands.Camera.Reset(plugin, {})
  }

  function toggleSpin(): void {
    const plugin = viewerRef.value?.plugin
    spinEnabled.value = !spinEnabled.value
    if (!plugin?.canvas3d) return
    plugin.canvas3d.setProps({
      trackball: {
        animate: spinEnabled.value
          ? { name: 'spin', params: { speed: 1 } }
          : { name: 'off', params: {} },
      },
    })
  }

  async function showPocketAroundLigand(
    objectId: string,
    ligand: StructureLigandSummary,
    radius = 5,
  ): Promise<number> {
    const entry = internals.get(objectId)
    if (!entry) return 0
    const updated = updateObjectState(objectId, {
      pocketLigand: ligand,
      pocketRadius: radius,
    })
    if (!updated) return 0
    await rebuildPocketAndPinnedRepresentations(updated, entry)
    const refreshed = objects.value.find(o => o.id === objectId)
    const plugin = viewerRef.value?.plugin
    const activeStruct = getStructureData(entry.activeStructureRef)
    if (plugin && activeStruct && refreshed && refreshed.pocketResidues.length > 0) {
      const keys = new Set(refreshed.pocketResidues.map(r => r.key))
      keys.add(ligand.key)
      const focusLoci = buildMultiResidueLoci(activeStruct, keys)
      if (focusLoci) {
        plugin.managers.camera.focusLoci(focusLoci, { durationMs: 300 })
      }
    }
    return refreshed?.pocketResidues.length ?? 0
  }

  async function clearPocket(objectId: string): Promise<void> {
    const entry = internals.get(objectId)
    const updated = updateObjectState(objectId, { pocketLigand: null, pocketResidues: [] })
    if (entry && updated) {
      await rebuildPocketAndPinnedRepresentations(updated, entry)
    }
  }

  async function setPocketRadius(objectId: string, radius: number): Promise<void> {
    const entry = internals.get(objectId)
    const item = objects.value.find(o => o.id === objectId)
    if (!entry || !item?.pocketLigand) return
    await showPocketAroundLigand(objectId, item.pocketLigand, radius)
  }

  async function togglePocketLabels(objectId: string): Promise<void> {
    const entry = internals.get(objectId)
    const item = objects.value.find(o => o.id === objectId)
    if (!entry || !item?.pocketLigand) return
    const updated = updateObjectState(objectId, { pocketLabelsVisible: !item.pocketLabelsVisible })
    if (updated) {
      await rebuildPocketAndPinnedRepresentations(updated, entry)
    }
  }

  async function togglePinnedResidue(
    objectId: string,
    residue: Pick<PocketResidueSummary, 'key' | 'resName' | 'chainId' | 'resSeq' | 'insCode'> & { minDist?: number },
  ): Promise<boolean> {
    const entry = internals.get(objectId)
    const item = objects.value.find(o => o.id === objectId)
    if (!entry || !item) return false
    const exists = item.pinnedResidues.some(r => r.key === residue.key)
    const next = exists
      ? item.pinnedResidues.filter(r => r.key !== residue.key)
      : [
          ...item.pinnedResidues,
          {
            key: residue.key,
            resName: residue.resName,
            chainId: residue.chainId,
            resSeq: residue.resSeq,
            insCode: residue.insCode,
            minDist: residue.minDist ?? 0,
          },
        ]
    const updated = updateObjectState(objectId, { pinnedResidues: next })
    if (updated) {
      await rebuildPocketAndPinnedRepresentations(updated, entry)
    }
    return !exists
  }

  function selectResidue(objectId: string, residue: PocketResidueSummary): void {
    const plugin = viewerRef.value?.plugin
    const item = objects.value.find(o => o.id === objectId)
    const entry = internals.get(objectId)
    if (!plugin || !item || !entry) return
    const activeStruct = getStructureData(entry.activeStructureRef)
    if (!activeStruct) return
    const loci = buildResidueLoci(activeStruct, residue)
    if (loci) {
      plugin.managers.interactivity.lociSelects.selectOnly({ loci })
      plugin.managers.camera.focusLoci(loci, { durationMs: 250 })
    }
    selectedPart.value = {
      objectId,
      objectName: item.name,
      objectFormat: item.format,
      key: residue.key,
      resName: residue.resName,
      chainId: residue.chainId,
      resSeq: residue.resSeq,
      insCode: residue.insCode,
      isLigand: false,
      isBuffer: false,
      atomCount: loci ? StructureElement.Loci.size(loci) : 0,
      aligned: Boolean(item.transformMatrix && !isIdentityMatrix(item.transformMatrix)),
    }
  }

  function toggleBackground(): void {
    background.value = background.value === 'dark' ? 'white' : 'dark'
    setMolstarBackgroundColor(viewerRef.value, background.value)
    // 切换深浅背景后刷新口袋/残基标签文字颜色，保证可读性。
    for (const item of objects.value) {
      if (item.pocketLigand || item.pinnedResidues.length > 0) {
        const entry = internals.get(item.id)
        if (entry) void rebuildPocketAndPinnedRepresentations(item, entry)
      }
    }
  }

  return {
    viewerRef,
    objects,
    initializing,
    busy,
    error,
    spinEnabled,
    background,
    lastAlignment,
    selectedPart,
    init,
    dispose,
    addStructure,
    setObjectVisibility,
    setObjectColor,
    setObjectColorMode,
    setObjectRepresentation,
    setObjectOpacity,
    focusObject,
    removeObject,
    clearAll,
    alignObjects,
    resetObjectAlignment,
    selectPartByResidue,
    selectResidue,
    clearSelection,
    focusSelectedPart,
    showPocketAroundLigand,
    clearPocket,
    setPocketRadius,
    togglePocketLabels,
    togglePinnedResidue,
    buildExportContent,
    exportObject,
    exportObjectAsFile,
    exportSelectedPart,
    exportSelectedPartAsFile,
    exportProteinOnly,
    resetCamera,
    toggleSpin,
    toggleBackground,
  }
}
