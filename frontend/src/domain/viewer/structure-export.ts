export type ComparisonStructureFormat = 'pdb' | 'mmcif' | 'sdf' | 'mol2' | 'other'
export type ComparisonRepresentation = 'cartoon' | 'ball-and-stick' | 'molecular-surface'
export type ComparisonColorMode = 'uniform' | 'chain-id' | 'element-symbol'

export interface PyMolColorPreset {
  name: string
  hex: string
}

/** 预设结构对比色板，按顺序自动分配给新导入的结构，确保叠合后易于区分。 */
export const PYMOL_COLOR_PRESETS: readonly PyMolColorPreset[] = [
  { name: 'green', hex: '#43a047' },
  { name: 'cyan', hex: '#00acc1' },
  { name: 'magenta', hex: '#d81b60' },
  { name: 'yellow', hex: '#fbc02d' },
  { name: 'orange', hex: '#fb8c00' },
  { name: 'slate', hex: '#5c6bc0' },
  { name: 'salmon', hex: '#ef5350' },
  { name: 'marine', hex: '#1e88e5' },
  { name: 'teal', hex: '#00897b' },
  { name: 'wheat', hex: '#d4a373' },
]

const COMPARISON_ARTIFACT_TYPES = new Set([
  'protein_structure',
  'binding_pocket',
  'ligand_structure',
])

export function detectStructureFormat(filename: string): ComparisonStructureFormat {
  const lower = String(filename || '').trim().toLowerCase()
  if (lower.endsWith('.pdb') || lower.endsWith('.ent')) return 'pdb'
  if (lower.endsWith('.cif') || lower.endsWith('.mmcif')) return 'mmcif'
  if (lower.endsWith('.sdf') || lower.endsWith('.sd')) return 'sdf'
  if (lower.endsWith('.mol2')) return 'mol2'
  return 'other'
}

export function isSupportedComparisonFile(filename: string): boolean {
  return detectStructureFormat(filename) !== 'other'
}

export function isComparisonArtifactType(artifactType?: string | null): boolean {
  if (!artifactType) return false
  const base = String(artifactType).split('@')[0]?.trim().toLowerCase() ?? ''
  return COMPARISON_ARTIFACT_TYPES.has(base)
}

export function molstarFormatFor(format: ComparisonStructureFormat): 'pdb' | 'mmcif' | 'sdf' | 'mol2' {
  if (format === 'mmcif') return 'mmcif'
  if (format === 'sdf') return 'sdf'
  if (format === 'mol2') return 'mol2'
  return 'pdb'
}

export function pickNextPyMolColor(usedHexColors: readonly string[]): string {
  const normalizedUsed = new Set(usedHexColors.map(color => color.toLowerCase()))
  const unused = PYMOL_COLOR_PRESETS.find(preset => !normalizedUsed.has(preset.hex.toLowerCase()))
  if (unused) return unused.hex
  return PYMOL_COLOR_PRESETS[usedHexColors.length % PYMOL_COLOR_PRESETS.length]!.hex
}

export function isIdentityMatrix(matrix?: readonly number[] | null, epsilon = 1e-6): boolean {
  if (!matrix || matrix.length !== 16) return true
  const identity = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]
  for (let i = 0; i < 16; i += 1) {
    if (Math.abs((matrix[i] ?? 0) - identity[i]!) > epsilon) return false
  }
  return true
}

/**
 * 对三维点应用列主序（column-major，与 Mol* Mat4 一致）的 4×4 刚体变换矩阵。
 */
export function applyMat4ToPoint(
  x: number,
  y: number,
  z: number,
  m: readonly number[],
): [number, number, number] {
  const m0 = m[0] ?? 1
  const m1 = m[1] ?? 0
  const m2 = m[2] ?? 0
  const m4 = m[4] ?? 0
  const m5 = m[5] ?? 1
  const m6 = m[6] ?? 0
  const m8 = m[8] ?? 0
  const m9 = m[9] ?? 0
  const m10 = m[10] ?? 1
  const m12 = m[12] ?? 0
  const m13 = m[13] ?? 0
  const m14 = m[14] ?? 0
  return [
    m0 * x + m4 * y + m8 * z + m12,
    m1 * x + m5 * y + m9 * z + m13,
    m2 * x + m6 * y + m10 * z + m14,
  ]
}

function formatPdbCoord(value: number): string {
  const formatted = value.toFixed(3)
  return formatted.length > 8 ? formatted.slice(0, 8) : formatted.padStart(8, ' ')
}

/**
 * 将列主序 4×4 变换矩阵应用到原始 PDB 文本中的 ATOM / HETATM 坐标列（31–54 列），
 * 完整保留链、残基、占位率、B 因子、元素符号、TER、CONECT 等其余所有记录与列。
 */
export function transformPdbCoordinates(pdbText: string, matrix?: readonly number[] | null): string {
  if (!matrix || matrix.length !== 16 || isIdentityMatrix(matrix)) {
    return pdbText
  }
  const eol = pdbText.includes('\r\n') ? '\r\n' : '\n'
  return pdbText
    .split(/\r?\n/)
    .map((line) => {
      if (!(line.startsWith('ATOM  ') || line.startsWith('HETATM')) || line.length < 54) {
        return line
      }
      const x = Number.parseFloat(line.slice(30, 38))
      const y = Number.parseFloat(line.slice(38, 46))
      const z = Number.parseFloat(line.slice(46, 54))
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        return line
      }
      const [nx, ny, nz] = applyMat4ToPoint(x, y, z, matrix)
      return (
        line.slice(0, 30) +
        formatPdbCoord(nx) +
        formatPdbCoord(ny) +
        formatPdbCoord(nz) +
        line.slice(54)
      )
    })
    .join(eol)
}

function formatSdfCoord(value: number): string {
  const formatted = value.toFixed(4)
  return formatted.length > 10 ? formatted.slice(0, 10) : formatted.padStart(10, ' ')
}

/**
 * 将列主序 4×4 变换矩阵应用到 V2000 SDF 文本的原子坐标块（支持多分子块）。
 */
export function transformSdfCoordinates(sdfText: string, matrix?: readonly number[] | null): string {
  if (!matrix || matrix.length !== 16 || isIdentityMatrix(matrix)) {
    return sdfText
  }
  const eol = sdfText.includes('\r\n') ? '\r\n' : '\n'
  const blocks = sdfText.split('$$$$')
  return blocks
    .map((block) => {
      const lines = block.split(/\r?\n/)
      const countsIdx = lines.findIndex(line => /V2000\s*$/.test(line))
      if (countsIdx < 0) return block
      const countsLine = lines[countsIdx]!
      const atomCount = Number.parseInt(countsLine.slice(0, 3).trim(), 10)
      if (!Number.isFinite(atomCount) || atomCount <= 0) return block
      for (let i = 1; i <= atomCount; i += 1) {
        const lineIdx = countsIdx + i
        const line = lines[lineIdx]
        if (!line || line.length < 30) break
        const x = Number.parseFloat(line.slice(0, 10))
        const y = Number.parseFloat(line.slice(10, 20))
        const z = Number.parseFloat(line.slice(20, 30))
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
        const [nx, ny, nz] = applyMat4ToPoint(x, y, z, matrix)
        lines[lineIdx] =
          formatSdfCoord(nx) +
          formatSdfCoord(ny) +
          formatSdfCoord(nz) +
          line.slice(30)
      }
      return lines.join(eol)
    })
    .join('$$$$')
}

export function buildAlignedExportFilename(
  originalName: string,
  extension: 'pdb' | 'cif' | 'sdf',
  aligned: boolean,
): string {
  const cleaned = String(originalName || 'structure').trim() || 'structure'
  const stem = cleaned.replace(/\.(pdb|ent|cif|mmcif|sdf|sd|mol2)$/i, '') || 'structure'
  const suffix = aligned ? '_aligned' : ''
  return `${stem}${suffix}.${extension}`
}

export function buildComponentExportFilename(
  originalName: string,
  componentTag: string,
  extension: 'pdb' | 'cif' | 'sdf',
  aligned: boolean,
): string {
  const cleaned = String(originalName || 'structure').trim() || 'structure'
  const stem = cleaned.replace(/\.(pdb|ent|cif|mmcif|sdf|sd|mol2)$/i, '') || 'structure'
  const safeTag = String(componentTag || 'part').trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'part'
  const suffix = aligned ? '_aligned' : ''
  return `${stem}_${safeTag}${suffix}.${extension}`
}

export interface StructureLigandSummary {
  key: string
  resName: string
  chainId: string
  resSeq: number
  insCode: string
  atomCount: number
  isBuffer: boolean
}

export interface PocketResidueSummary {
  key: string
  resName: string
  chainId: string
  resSeq: number
  insCode: string
  minDist: number
}

const WATER_RESNAMES = new Set(['HOH', 'WAT', 'DOD', 'SOL', 'TIP', 'TIP3'])
const BUFFER_RESNAMES = new Set([
  'SO4', 'PO4', 'GOL', 'EDO', 'DMS', 'CL', 'NA', 'MG', 'ZN', 'CA', 'K', 'MN', 'FE', 'CU',
  'ACT', 'PEG', 'MPD', 'TRS', 'MES', 'BME', 'FMT', 'CIT', 'TAR', 'EPE', 'HEPES', 'IMD',
  'ACE', 'NME', 'NH2', 'UNK', 'NAG', 'BMA', 'MAN', 'FUC',
])

export function isWaterResName(resName: string): boolean {
  return WATER_RESNAMES.has(String(resName || '').trim().toUpperCase())
}

export function isCommonBufferLigand(resName: string): boolean {
  return BUFFER_RESNAMES.has(String(resName || '').trim().toUpperCase())
}

export function makeResidueSelectionKey(resName: string, chainId: string, resSeq: number, insCode = ''): string {
  return `${resName.trim().toUpperCase()}:${chainId.trim()}:${resSeq}${insCode.trim()}`
}

/**
 * 从原始 PDB 文本中提取所有非水 HETATM 配体（按 resName + chainId + resSeq + insCode 分组）。
 * 常见缓冲盐/助溶剂排在后面并标记 isBuffer=true，确保主共晶小分子优先展示。
 */
export function extractPdbLigands(pdbText: string): StructureLigandSummary[] {
  const map = new Map<string, StructureLigandSummary>()
  for (const line of pdbText.split(/\r?\n/)) {
    if (!line.startsWith('HETATM') || line.length < 27) continue
    const resName = line.slice(17, 20).trim()
    if (!resName || isWaterResName(resName)) continue
    const chainId = line.slice(21, 22).trim() || 'A'
    const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10)
    if (!Number.isFinite(resSeq)) continue
    const insCode = line.slice(26, 27).trim()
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
  return Array.from(map.values()).sort((a, b) => {
    if (a.isBuffer !== b.isBuffer) return a.isBuffer ? 1 : -1
    if (a.atomCount !== b.atomCount) return b.atomCount - a.atomCount
    return a.key.localeCompare(b.key)
  })
}

/**
 * 按记录类型提取单个配体（HETATM）或单个氨基酸残基（ATOM）及其内部 CONECT 键，
 * 并同步应用叠合后的 4×4 刚体变换矩阵。
 */
export function extractPdbSelectionText(
  pdbText: string,
  target: Pick<StructureLigandSummary, 'resName' | 'chainId' | 'resSeq' | 'insCode'>,
  recordKind: 'HETATM' | 'ATOM',
  matrix?: readonly number[] | null,
): string {
  const transformed = transformPdbCoordinates(pdbText, matrix)
  const targetRes = target.resName.trim().toUpperCase()
  const targetChain = target.chainId.trim()
  const targetIns = (target.insCode ?? '').trim()
  const prefix = recordKind === 'ATOM' ? 'ATOM  ' : 'HETATM'
  const lines = transformed.split(/\r?\n/)
  const outAtoms: string[] = []
  const serials = new Set<number>()

  for (const line of lines) {
    if (!line.startsWith(prefix) || line.length < 54) continue
    const resName = line.slice(17, 20).trim().toUpperCase()
    const chainId = line.slice(21, 22).trim() || 'A'
    const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10)
    const insCode = line.slice(26, 27).trim()
    if (
      resName === targetRes
      && chainId === targetChain
      && resSeq === target.resSeq
      && insCode === targetIns
    ) {
      outAtoms.push(line)
      const serial = Number.parseInt(line.slice(6, 11).trim(), 10)
      if (Number.isFinite(serial)) serials.add(serial)
    }
  }

  const outConect: string[] = []
  if (serials.size > 0) {
    for (const line of lines) {
      if (!line.startsWith('CONECT')) continue
      const src = Number.parseInt(line.slice(6, 11).trim(), 10)
      if (!serials.has(src)) continue
      const neighbors: string[] = []
      for (let pos = 11; pos + 5 <= line.length; pos += 5) {
        const raw = line.slice(pos, pos + 5).trim()
        if (!raw) continue
        const nb = Number.parseInt(raw, 10)
        if (serials.has(nb)) {
          neighbors.push(String(nb).padStart(5, ' '))
        }
      }
      if (neighbors.length > 0) {
        outConect.push(`CONECT${String(src).padStart(5, ' ')}${neighbors.join('')}`)
      }
    }
  }

  const tag = recordKind === 'ATOM' ? 'RESIDUE' : 'LIGAND'
  return [
    `REMARK   1 EXTRACTED ${tag} ${targetRes} CHAIN ${targetChain} RESSEQ ${target.resSeq}`,
    ...outAtoms,
    ...outConect,
    'END',
  ].join('\n')
}

/**
 * 仅导出指定小分子（HETATM）及其内部 CONECT 键信息，并同步应用叠合后的 4×4 刚体变换矩阵。
 */
export function extractPdbLigandText(
  pdbText: string,
  target: Pick<StructureLigandSummary, 'resName' | 'chainId' | 'resSeq' | 'insCode'>,
  matrix?: readonly number[] | null,
): string {
  return extractPdbSelectionText(pdbText, target, 'HETATM', matrix)
}

/**
 * 仅导出指定氨基酸残基（ATOM），并同步应用叠合后的 4×4 刚体变换矩阵。
 */
export function extractPdbResidueText(
  pdbText: string,
  target: Pick<StructureLigandSummary, 'resName' | 'chainId' | 'resSeq' | 'insCode'>,
  matrix?: readonly number[] | null,
): string {
  return extractPdbSelectionText(pdbText, target, 'ATOM', matrix)
}

/**
 * 仅导出蛋白主体（ATOM / TER / END），剥离 HETATM 配体、缓冲盐和水分子，并应用叠合变换矩阵。
 */
export function extractPdbProteinOnlyText(
  pdbText: string,
  matrix?: readonly number[] | null,
): string {
  const transformed = transformPdbCoordinates(pdbText, matrix)
  const out: string[] = []
  for (const line of transformed.split(/\r?\n/)) {
    if (line.startsWith('ATOM  ') || line.startsWith('TER')) {
      out.push(line)
    }
  }
  out.push('END')
  return out.join('\n')
}

/**
 * 迭代离群点筛选：保留误差 <= cutoffFactor * max(rmsd, minFloor) 的残基对。
 * 当保留数量低于 minKeep 时返回 null，提示调用方提前终止迭代，避免过拟合到极少数残基。
 */
export function selectAlignmentInliers(
  distances: readonly number[],
  rmsd: number,
  options?: { cutoffFactor?: number; minFloor?: number; minKeep?: number },
): number[] | null {
  const cutoffFactor = options?.cutoffFactor ?? 2.0
  const minFloor = options?.minFloor ?? 0.5
  const minKeep = Math.min(options?.minKeep ?? 10, distances.length)
  const threshold = cutoffFactor * Math.max(rmsd, minFloor)
  const kept: number[] = []
  for (let i = 0; i < distances.length; i += 1) {
    const d = distances[i]
    if (d !== undefined && Number.isFinite(d) && d <= threshold) {
      kept.push(i)
    }
  }
  return kept.length >= minKeep && kept.length >= 3 ? kept : null
}
