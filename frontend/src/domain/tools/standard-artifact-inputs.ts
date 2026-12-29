import type { ArtifactVersion, ArtifactVersionFile, TypedArtifact } from '@/types/artifacts'
import type { ArtifactFile, Tool, ToolContract, ToolSchema } from '@/types/models'
import {
  deriveArtifactSlotsFromToolContract,
  type ArtifactInputSlot,
} from '@/workflow/contract-bindings'
import {
  isWorkflowSemanticType,
  normalizeWorkflowSemanticType,
} from '@/workflow/semantic-types'
import { isFileSchemaProperty, type UploadedToolFile } from './detail-schema'
import { isToolPackageApiVersion } from '@/domain/contract-versions'

export type StandardArtifactInputSlot = ArtifactInputSlot

export interface StandardInputFileFieldProjection {
  inputBindings: Record<string, string>
  boundFieldKeys: string[]
}

export interface StandardInputUploadFieldProjection {
  standardInputUploads: Record<string, string>
  boundFieldKeys: string[]
}

export interface ConcreteStandardInputUploadSelectionInput {
  slotName: string
  fileFieldBindings: Record<string, string | null | undefined>
  fileList?: Record<string, readonly unknown[] | undefined>
  selectedArtifacts: Record<string, ArtifactFile | null | undefined>
  exampleFiles?: Record<string, unknown>
  convertedFiles?: Record<string, unknown>
}

type UnknownRecord = Record<string, unknown>

const STANDARD_TYPE_FILE_FIELD_TOKENS: Record<string, readonly string[]> = {
  'protein_structure@1': ['protein_pdb', 'receptor_pdb', 'protein', 'receptor', 'structure_file'],
  'binding_pocket@1': ['pocket_pdb', 'binding_pocket', 'pocket', 'pocket_file'],
  'ligand_structure@1': ['ligand_pdb', 'ligand_sdf', 'ligand', 'structure_file'],
  'molecule_table@1': ['molecules', 'molecule_table', 'smiles_csv', 'ranking_csv', 'table_file'],
  'run_report@1': ['report_json', 'report', 'run_report'],
}
const STANDARD_ARTIFACT_TYPE_LABEL_KEYS: Record<string, string> = {
  'protein_structure@1': 'tools.standardArtifactTypes.proteinStructure',
  'binding_pocket@1': 'tools.standardArtifactTypes.bindingPocket',
  'ligand_structure@1': 'tools.standardArtifactTypes.ligandStructure',
  'molecule_table@1': 'tools.standardArtifactTypes.moleculeTable',
  'run_report@1': 'tools.standardArtifactTypes.runReport',
}

export function getStandardArtifactTypeLabelKey(type: string): string | undefined {
  return STANDARD_ARTIFACT_TYPE_LABEL_KEYS[type]
}

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStandardType(value: unknown): StandardArtifactInputSlot['type'] | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  const normalized = normalizeWorkflowSemanticType(value.trim())
  return isWorkflowSemanticType(normalized) ? normalized : null
}

function normalizeFieldToken(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function candidateFieldTokens(key: string, prop: { _originalKey?: string }): string[] {
  return Array.from(
    new Set(
      [key, key.split('.').pop(), prop._originalKey]
        .map(normalizeFieldToken)
        .filter(Boolean)
    )
  )
}

function fieldConfigString(prop: unknown, keys: readonly string[]): string {
  if (!prop || typeof prop !== 'object' || Array.isArray(prop)) {
    return ''
  }

  const record = prop as Record<string, unknown>
  const value = keys.map(key => record[key]).find(item => typeof item === 'string' && item.trim())
  return typeof value === 'string' ? value.trim() : ''
}

function standardTypeFileFieldTokens(slot: StandardArtifactInputSlot): string[] {
  const standardBase = normalizeFieldToken(String(slot.type).split('@')[0])
  return Array.from(
    new Set(
      [slot.name, standardBase, ...(STANDARD_TYPE_FILE_FIELD_TOKENS[slot.type] ?? [])]
        .map(normalizeFieldToken)
        .filter(Boolean)
    )
  )
}

function scoreStandardInputFileField(
  slot: StandardArtifactInputSlot,
  key: string,
  prop: { _originalKey?: string }
): number {
  const explicitInput = normalizeFieldToken(
    fieldConfigString(prop, ['x-standard-input', 'x_standard_input', 'standardInput', 'standard_input'])
  )
  if (explicitInput && explicitInput === normalizeFieldToken(slot.name)) {
    return 1000
  }

  const explicitType = normalizeStandardType(
    fieldConfigString(prop, ['x-standard-type', 'x_standard_type', 'standardType', 'standard_type', 'semantic_type'])
  )
  if (explicitType && explicitType === slot.type) {
    return 950
  }

  const fieldTokens = candidateFieldTokens(key, prop)
  const slotName = normalizeFieldToken(slot.name)
  const standardTokens = standardTypeFileFieldTokens(slot)

  if (fieldTokens.includes(slotName)) {
    return 100
  }
  if (fieldTokens.some(field => field.includes(slotName))) {
    return 90
  }
  if (standardTokens.some(token => fieldTokens.includes(token))) {
    return 80
  }
  if (standardTokens.some(token => fieldTokens.some(field => field.includes(token)))) {
    return 70
  }
  return 0
}

function resolveToolContract(tool?: Tool | null): ToolContract | null {
  const candidate = (tool as (Tool & { contract?: ToolContract | null }) | null | undefined)?.contract
  return candidate && typeof candidate === 'object' ? candidate : null
}

function resolveEmbeddedManifest(tool?: Tool | null): UnknownRecord | null {
  const config = tool?.current_version?.config
  if (!isRecord(config)) {
    return null
  }

  if (isRecord(config.tool_package_manifest)) {
    return config.tool_package_manifest
  }

  if (isRecord(config.tool_package) && isRecord(config.tool_package.manifest)) {
    return config.tool_package.manifest
  }

  return null
}

function resolveSlotsFromManifest(manifest: UnknownRecord | null): StandardArtifactInputSlot[] {
  if (!manifest || !isToolPackageApiVersion(manifest.api_version)) {
    return []
  }

  const artifacts = isRecord(manifest.artifacts) ? manifest.artifacts : null
  const inputs = Array.isArray(artifacts?.inputs) ? artifacts.inputs : []

  return inputs
    .map((slot) => {
      if (!isRecord(slot) || typeof slot.name !== 'string' || !slot.name.trim()) {
        return null
      }

      const type = normalizeStandardType(slot.type)
      if (!type) {
        return null
      }

      return {
        name: slot.name.trim(),
        ...(typeof slot.title === 'string' && slot.title.trim()
          ? { title: slot.title.trim() }
          : {}),
        ...(typeof slot.description === 'string' && slot.description.trim()
          ? { description: slot.description.trim() }
          : {}),
        type,
        required: typeof slot.required === 'boolean' ? slot.required : true,
      }
    })
    .filter((slot): slot is StandardArtifactInputSlot => slot !== null)
}

export function resolveToolStandardInputSlots(tool?: Tool | null): StandardArtifactInputSlot[] {
  const contractSlots = deriveArtifactSlotsFromToolContract(resolveToolContract(tool)).inputs
  if (contractSlots.length) {
    return [...contractSlots]
  }

  return resolveSlotsFromManifest(resolveEmbeddedManifest(tool))
}

export function resolveStandardInputFileFieldBindings(input: {
  slots: readonly StandardArtifactInputSlot[]
  flattenedSchema?: ToolSchema | null
}): Record<string, string> {
  const properties = input.flattenedSchema?.properties
  if (!properties) {
    return {}
  }

  const bindings: Record<string, string> = {}
  const usedFieldKeys = new Set<string>()

  for (const slot of input.slots) {
    let bestMatch: { key: string; score: number } | undefined
    for (const [key, prop] of Object.entries(properties)) {
      if (usedFieldKeys.has(key) || !isFileSchemaProperty(prop)) {
        continue
      }

      const score = scoreStandardInputFileField(slot, key, prop)
      if (score > (bestMatch?.score ?? 0)) {
        bestMatch = { key, score }
      }
    }

    if (bestMatch) {
      bindings[slot.name] = bestMatch.key
      usedFieldKeys.add(bestMatch.key)
    }
  }

  return bindings
}

export function buildStandardInputBindingsFromFileFields(input: {
  slots: readonly StandardArtifactInputSlot[]
  fileFieldBindings: Record<string, string>
  selectedArtifacts: Record<string, ArtifactFile | null | undefined>
}): StandardInputFileFieldProjection {
  const inputBindings: Record<string, string> = {}
  const boundFieldKeys = new Set<string>()

  for (const slot of input.slots) {
    const fieldKey = input.fileFieldBindings[slot.name]
    const versionId = fieldKey ? input.selectedArtifacts[fieldKey]?.artifact_version_id?.trim() : ''
    if (!fieldKey || !versionId) {
      continue
    }

    inputBindings[slot.name] = versionId
    boundFieldKeys.add(fieldKey)
  }

  return { inputBindings, boundFieldKeys: Array.from(boundFieldKeys) }
}

export function hasStandardInputFileFieldBindings(
  fileFieldBindings: Record<string, string | null | undefined>,
): boolean {
  return Object.values(fileFieldBindings).some(value => Boolean(value?.trim()))
}

export function hasConcreteStandardInputUploadSelection(
  input: ConcreteStandardInputUploadSelectionInput,
): boolean {
  const fieldKey = input.fileFieldBindings[input.slotName]
  if (!fieldKey || input.selectedArtifacts[fieldKey]?.artifact_version_id?.trim()) {
    return false
  }

  return Boolean(
    input.fileList?.[fieldKey]?.length ||
    input.exampleFiles?.[fieldKey] ||
    input.convertedFiles?.[fieldKey] ||
    input.selectedArtifacts[fieldKey]?.id
  )
}

export function buildStandardInputUploadsFromFileFields(input: {
  slots: readonly StandardArtifactInputSlot[]
  fileFieldBindings: Record<string, string>
  uploadedFiles: Record<string, UploadedToolFile | undefined>
  selectedArtifacts: Record<string, ArtifactFile | null | undefined>
  inputBindings: Record<string, string | null | undefined>
}): StandardInputUploadFieldProjection {
  const standardInputUploads: Record<string, string> = {}
  const boundFieldKeys = new Set<string>()

  for (const slot of input.slots) {
    if (input.inputBindings[slot.name]?.trim()) {
      continue
    }

    const fieldKey = input.fileFieldBindings[slot.name]
    if (!fieldKey) {
      continue
    }

    const fileId =
      input.selectedArtifacts[fieldKey]?.id?.trim() || input.uploadedFiles[fieldKey]?.fileId?.trim()
    if (!fileId) {
      continue
    }

    standardInputUploads[slot.name] = fileId
    boundFieldKeys.add(fieldKey)
  }

  return { standardInputUploads, boundFieldKeys: Array.from(boundFieldKeys) }
}

export function resolveToolPackageParameterSchema(tool?: Tool | null): ToolSchema | null {
  const contract = resolveToolContract(tool)
  if (contract?.executor.type === 'tool_package') {
    const schema = contract.schema.input
    if (schema?.type === 'object' && isRecord(schema.properties)) {
      return schema
    }
  }

  const manifest = resolveEmbeddedManifest(tool)
  if (!manifest || !isToolPackageApiVersion(manifest.api_version)) {
    return null
  }

  const schema = manifest.parameters_schema
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties)) {
    return null
  }

  return schema as unknown as ToolSchema
}

function artifactStandardTypes(artifact: TypedArtifact): StandardArtifactInputSlot['type'][] {
  const candidates = [
    artifact.standard_type,
    artifact.semantic_type,
    artifact.artifact_type,
  ]

  return Array.from(
    new Set(
      candidates
        .map(normalizeStandardType)
        .filter((value): value is StandardArtifactInputSlot['type'] => value !== null)
    )
  )
}

export type ArtifactVersionEligibilityReason =
  | 'status_unavailable'
  | 'expired'
  | 'file_missing'
  | 'file_expired'
  | 'file_unavailable'
  | 'files_missing'
  | 'no_readable_files'
  | 'missing_source_task'
  | 'type_mismatch'
  | 'artifact_not_found'
  | 'version_not_found'
  | 'input_slot_not_found'

export interface ArtifactVersionEligibility {
  available: boolean
  reasons: ArtifactVersionEligibilityReason[]
  warnings: ArtifactVersionEligibilityReason[]
  isLatest: boolean
  sourceTaskId?: string
  fileStatus?: string
}

export interface ArtifactVersionEligibilityOptions {
  artifact?: TypedArtifact | null
  version: ArtifactVersion
  now?: number
  /**
   * 强制要求来源任务存在。即便不开启，只要同一产物里存在带来源任务的版本，
   * 来自任务版本的「来源任务为空」也会被判定为断开关联而阻断。
   */
  requireSourceTask?: boolean
}

const UNAVAILABLE_FILE_STATUSES = new Set(['missing', 'expired', 'unavailable', 'deleted', 'removed'])
const PRIMARY_FILE_FLAG_KEYS = [
  'has_primary_file',
  'primary_file_available',
  'has_file',
  'file_available',
  'files_available',
  'has_readable_file',
] as const

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readFieldString(
  records: ReadonlyArray<Record<string, unknown> | undefined>,
  keys: readonly string[],
): string | undefined {
  for (const record of records) {
    if (!record) continue
    for (const key of keys) {
      const value = nonEmptyString(record[key])
      if (value) return value
    }
  }
  return undefined
}

function readFieldNumber(
  records: ReadonlyArray<Record<string, unknown> | undefined>,
  keys: readonly string[],
): number | undefined {
  for (const record of records) {
    if (!record) continue
    for (const key of keys) {
      const value = record[key]
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (typeof value === 'string' && value.trim() && !Number.isNaN(Number(value))) {
        return Number(value)
      }
    }
  }
  return undefined
}

function hasPrimaryFileFlag(
  records: ReadonlyArray<Record<string, unknown> | undefined>,
): boolean {
  return records.some(record =>
    Boolean(record) && PRIMARY_FILE_FLAG_KEYS.some(key => record?.[key] === true)
  )
}

function versionRecord(version: ArtifactVersion): Record<string, unknown> | undefined {
  return asRecord(version)
}

function artifactRecord(artifact: TypedArtifact | null | undefined): Record<string, unknown> | undefined {
  return asRecord(artifact)
}

function versionFiles(value: ArtifactVersion): ArtifactVersionFile[] | undefined {
  const files = (value as unknown as Record<string, unknown>).files
  return Array.isArray(files) ? (files as ArtifactVersionFile[]) : undefined
}

function isReadableVersionFile(file: unknown): boolean {
  const record = asRecord(file)
  if (!record) return false
  if (record.available === false) return false
  const status = readFieldString([record], ['file_status', 'fileStatus', 'status'])?.toLowerCase()
  if (status && UNAVAILABLE_FILE_STATUSES.has(status)) return false
  return true
}

function isExpiredAt(expiresAt: unknown, now: number): boolean {
  const raw = nonEmptyString(expiresAt)
  if (!raw) return false
  const timestamp = Date.parse(raw)
  return !Number.isNaN(timestamp) && timestamp <= now
}

/**
 * 最新版本只认 `latest_version_id` 指针（缺失时退回 `latest_version.id`），
 * 绝不按 `max(version)` 推断：去重命中时指针可能指向版本号较小的 v1。
 */
export function resolveArtifactLatestVersionId(
  artifact: Pick<TypedArtifact, 'latest_version'> & { latest_version_id?: unknown },
): string | undefined {
  const pointer = nonEmptyString((artifact as unknown as Record<string, unknown>).latest_version_id)
  return pointer ?? nonEmptyString(artifact.latest_version?.id)
}

export function isArtifactVersionLatest(
  artifact: Pick<TypedArtifact, 'latest_version'> & { latest_version_id?: unknown },
  version: Pick<ArtifactVersion, 'id'>,
): boolean {
  const latestVersionId = resolveArtifactLatestVersionId(artifact)
  return Boolean(latestVersionId) && version.id === latestVersionId
}

/**
 * 返回产物的全部可展示版本（含 latest 指针目标），按版本号倒序排列。
 * 旧接口没有 `versions` 时退回只包含 `latest_version` 的单版本列表。
 */
export function getArtifactVersions(artifact: TypedArtifact): ArtifactVersion[] {
  const candidates: ArtifactVersion[] = []
  const seen = new Set<string>()
  const push = (version: ArtifactVersion | null | undefined) => {
    if (!version || !nonEmptyString(version.id) || seen.has(version.id)) return
    seen.add(version.id)
    candidates.push(version)
  }

  if (Array.isArray(artifact.versions)) {
    for (const version of artifact.versions) push(version)
  }
  push(artifact.latest_version)

  return candidates.sort((left, right) => {
    const versionDiff = (Number(right.version) || 0) - (Number(left.version) || 0)
    if (versionDiff !== 0) return versionDiff
    return String(right.created_at ?? '').localeCompare(String(left.created_at ?? ''))
  })
}

export function findArtifactVersion(
  artifact: TypedArtifact,
  versionId: string | null | undefined,
): ArtifactVersion | undefined {
  const normalized = nonEmptyString(versionId)
  if (!normalized) return undefined
  return getArtifactVersions(artifact).find(version => version.id === normalized)
}

export function getArtifactLatestVersion(artifact: TypedArtifact): ArtifactVersion | undefined {
  const latestVersionId = resolveArtifactLatestVersionId(artifact)
  if (latestVersionId) {
    const matched = findArtifactVersion(artifact, latestVersionId)
    if (matched) return matched
  }
  return artifact.latest_version
}

/**
 * 统一封装版本可用性判定：
 * - status 必须为 available；
 * - 版本自身 expires_at 未过期；
 * - file_status 不得为 missing / expired / unavailable；
 * - missing_file_count 为 0；
 * - files 明确为空数组且无主文件可用标志时不可选；files 非空时必须至少有一个可读文件；
 * - 来源任务为空：当产物存在任务来源版本（或显式 requireSourceTask）时视为断开关联而阻断，
 *   上传类产物（全部版本都无来源任务）不阻断。
 */
export function evaluateArtifactVersionEligibility(
  options: ArtifactVersionEligibilityOptions,
): ArtifactVersionEligibility {
  const { artifact, version } = options
  const now = options.now ?? Date.now()
  const vRecord = versionRecord(version)
  const aRecord = artifactRecord(artifact)
  const reasons: ArtifactVersionEligibilityReason[] = []
  const warnings: ArtifactVersionEligibilityReason[] = []
  const pushReason = (reason: ArtifactVersionEligibilityReason) => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }

  const status = nonEmptyString(vRecord?.status)
  if ((status ?? '').toLowerCase() !== 'available') {
    pushReason('status_unavailable')
  }

  if (isExpiredAt(vRecord?.expires_at, now)) {
    pushReason('expired')
  }

  const fileStatus = readFieldString(
    [vRecord, aRecord],
    ['file_status', 'fileStatus'],
  )?.toLowerCase()
  if (fileStatus && UNAVAILABLE_FILE_STATUSES.has(fileStatus)) {
    if (fileStatus === 'missing') pushReason('file_missing')
    else if (fileStatus === 'expired') pushReason('file_expired')
    else pushReason('file_unavailable')
  }

  const missingFileCount = readFieldNumber(
    [vRecord, aRecord],
    ['missing_file_count', 'missingFileCount'],
  )
  if (missingFileCount !== undefined && missingFileCount > 0) {
    pushReason('files_missing')
  }

  const files = versionFiles(version)
  if (files) {
    if (files.length === 0) {
      // w2-be G10 契约（acea1899）：直传/旧主文件版本没有 ArtifactVersionFile 关联行，
      // 后端返回 files: [] 且显式下发 file_status: 'available'、missing_file_count: 0，
      // 不再依赖 has_primary_file 字段。此时视为合法主文件可用。
      const explicitAvailablePrimary =
        fileStatus === 'available' && (missingFileCount ?? 0) === 0
      if (!explicitAvailablePrimary && !hasPrimaryFileFlag([vRecord, aRecord])) {
        pushReason('no_readable_files')
      }
    } else if (!files.some(isReadableVersionFile)) {
      pushReason('no_readable_files')
    }
  }

  const sourceTaskId = nonEmptyString(vRecord?.source_task_id ?? vRecord?.sourceTaskId)
  if (!sourceTaskId) {
    const siblingHasTaskProvenance = Boolean(
      artifact &&
      getArtifactVersions(artifact).some(candidate =>
        Boolean(nonEmptyString((candidate as unknown as Record<string, unknown>).source_task_id))
      )
    )
    if (options.requireSourceTask || siblingHasTaskProvenance) {
      pushReason('missing_source_task')
    } else {
      warnings.push('missing_source_task')
    }
  }

  return {
    available: reasons.length === 0,
    reasons,
    warnings,
    isLatest: artifact ? isArtifactVersionLatest(artifact, version) : false,
    ...(sourceTaskId ? { sourceTaskId } : {}),
    ...(fileStatus ? { fileStatus } : {}),
  }
}

export interface EligibleArtifactVersionEntry {
  artifact: TypedArtifact
  version: ArtifactVersion
  eligibility: ArtifactVersionEligibility
}

/** 列出产物的全部版本及各自的可用性判定，供版本选择器与项目总览复用。 */
export function listArtifactVersionEligibility(input: {
  artifact: TypedArtifact
  now?: number
  requireSourceTask?: boolean
}): EligibleArtifactVersionEntry[] {
  return getArtifactVersions(input.artifact).map(version => ({
    artifact: input.artifact,
    version,
    eligibility: evaluateArtifactVersionEligibility({
      artifact: input.artifact,
      version,
      now: input.now,
      requireSourceTask: input.requireSourceTask,
    }),
  }))
}

export function isArtifactCompatibleWithSlot(
  slot: StandardArtifactInputSlot,
  artifact: TypedArtifact,
): boolean {
  return artifactStandardTypes(artifact).includes(slot.type)
}

/** 深链接/总览查询里的版本上下文（兼容 snake_case 与 camelCase）。 */
export interface ArtifactVersionQueryInput {
  artifactId?: string
  versionId?: string
  inputSlot?: string
}

function readQueryValue(query: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const raw = query[key]
    const value = Array.isArray(raw) ? raw[0] : raw
    const normalized = nonEmptyString(value)
    if (normalized) return normalized
  }
  return undefined
}

export function parseArtifactVersionQuery(
  query: Record<string, unknown> | null | undefined,
): ArtifactVersionQueryInput {
  if (!query) return {}
  const artifactId = readQueryValue(query, ['artifact_id', 'artifactId'])
  const versionId = readQueryValue(query, ['version_id', 'versionId'])
  const inputSlot = readQueryValue(query, ['input_slot', 'inputSlot'])
  return {
    ...(artifactId ? { artifactId } : {}),
    ...(versionId ? { versionId } : {}),
    ...(inputSlot ? { inputSlot } : {}),
  }
}

export interface ArtifactVersionPrefillResolution {
  status: 'none' | 'eligible' | 'blocked'
  slotName?: string
  slot?: StandardArtifactInputSlot
  artifact?: TypedArtifact
  version?: ArtifactVersion
  eligibility?: ArtifactVersionEligibility
  reasons: ArtifactVersionEligibilityReason[]
  query: ArtifactVersionQueryInput
}

/**
 * 解析 URL 预填的产物/版本：只做精确匹配。
 * 任何一步失败都会返回 blocked 与明确原因，绝不静默回退到 latest_version 或其他版本。
 */
export function resolveArtifactVersionPrefill(input: {
  query: ArtifactVersionQueryInput
  artifacts: readonly TypedArtifact[]
  slots: readonly StandardArtifactInputSlot[]
  now?: number
  requireSourceTask?: boolean
}): ArtifactVersionPrefillResolution {
  const { query, artifacts, slots } = input
  const hasQuery = Boolean(query.artifactId || query.versionId)
  if (!hasQuery) {
    return { status: 'none', reasons: [], query }
  }

  const reasons: ArtifactVersionEligibilityReason[] = []
  const pushReason = (reason: ArtifactVersionEligibilityReason) => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }

  let artifact: TypedArtifact | undefined
  if (query.artifactId) {
    artifact = artifacts.find(candidate => candidate.id === query.artifactId)
  } else if (query.versionId) {
    artifact = artifacts.find(candidate =>
      getArtifactVersions(candidate).some(version => version.id === query.versionId)
    )
  }

  if (!artifact) {
    pushReason('artifact_not_found')
    const slot = query.inputSlot
      ? slots.find(candidate => candidate.name === query.inputSlot)
      : undefined
    if (query.inputSlot && !slot) pushReason('input_slot_not_found')
    return {
      status: 'blocked',
      ...(slot ? { slotName: slot.name, slot } : {}),
      reasons,
      query,
    }
  }

  let slot: StandardArtifactInputSlot | undefined
  if (query.inputSlot) {
    slot = slots.find(candidate => candidate.name === query.inputSlot)
    if (!slot) pushReason('input_slot_not_found')
  } else if (slots.length === 1) {
    slot = slots[0]
  } else {
    slot = slots.find(candidate => isArtifactCompatibleWithSlot(candidate, artifact!))
    if (!slot && slots.length > 0) pushReason('input_slot_not_found')
  }

  if (slot && !isArtifactCompatibleWithSlot(slot, artifact)) {
    pushReason('type_mismatch')
  }

  let version: ArtifactVersion | undefined
  if (query.versionId) {
    version = findArtifactVersion(artifact, query.versionId)
    if (!version) pushReason('version_not_found')
  } else {
    version = getArtifactLatestVersion(artifact)
    if (!version) pushReason('version_not_found')
  }

  let eligibility: ArtifactVersionEligibility | undefined
  if (version) {
    eligibility = evaluateArtifactVersionEligibility({
      artifact,
      version,
      now: input.now,
      requireSourceTask: input.requireSourceTask,
    })
    for (const reason of eligibility.reasons) pushReason(reason)
  }

  return {
    status: reasons.length === 0 && version ? 'eligible' : 'blocked',
    ...(slot ? { slotName: slot.name, slot } : {}),
    artifact,
    ...(version ? { version } : {}),
    ...(eligibility ? { eligibility } : {}),
    reasons,
    query,
  }
}

/** 来源任务短 ID：仅用于展示，不参与任何判定。 */
export function formatSourceTaskShortId(sourceTaskId: string | null | undefined): string | undefined {
  const normalized = nonEmptyString(sourceTaskId)
  if (!normalized) return undefined
  return normalized.length > 8 ? normalized.slice(0, 8) : normalized
}

export function filterCompatibleProjectArtifacts(
  slot: StandardArtifactInputSlot,
  artifacts: readonly TypedArtifact[]
): TypedArtifact[] {
  return artifacts.filter((artifact) => {
    if (!artifactStandardTypes(artifact).includes(slot.type)) return false
    return getArtifactVersions(artifact).some(version =>
      evaluateArtifactVersionEligibility({ artifact, version }).available
    )
  })
}

export function buildStandardInputBindings(
  selectedArtifacts: Record<string, TypedArtifact | null | undefined>,
  selectedVersionIds?: Record<string, string | null | undefined>
): Record<string, string> {
  const bindings: Record<string, string> = {}

  for (const [slotName, artifact] of Object.entries(selectedArtifacts)) {
    if (!artifact) continue
    const explicitVersionId = nonEmptyString(selectedVersionIds?.[slotName])
    const versionId = explicitVersionId ?? nonEmptyString(artifact.latest_version?.id)
    if (versionId) {
      bindings[slotName] = versionId
    }
  }

  return bindings
}

export function getStandardInputAccept(slot: StandardArtifactInputSlot): string | undefined {
  switch (slot.type) {
    case 'protein_structure@1':
    case 'binding_pocket@1':
      return '.pdb'
    case 'ligand_structure@1':
      return '.sdf'
    case 'molecule_table@1':
      return '.csv,.json,.smi,.txt'
    default:
      return undefined
  }
}

export function missingRequiredStandardInputSlots(input: {
  slots: readonly StandardArtifactInputSlot[]
  inputBindings: Record<string, string | null | undefined>
  hasUpload: (slotName: string) => boolean
}): StandardArtifactInputSlot[] {
  return input.slots.filter((slot) => {
    return slot.required && !input.inputBindings[slot.name]?.trim() && !input.hasUpload(slot.name)
  })
}

export interface StandardInputUploadContext {
  usesConcreteStandardInputFields: boolean
}

export interface StandardInputRunState {
  usesConcreteStandardInputFields: boolean
  inputBindings: Record<string, string>
  missingRequiredSlots: StandardArtifactInputSlot[]
}

export function resolveStandardInputRunState(input: {
  slots: readonly StandardArtifactInputSlot[]
  fileFieldBindings: Record<string, string>
  selectedArtifacts: Record<string, ArtifactFile | null | undefined>
  selectedStandardArtifacts: Record<string, TypedArtifact | null | undefined>
  /** 选中了非最新历史版本时的版本覆盖表（slot -> version.id）。 */
  selectedStandardVersionIds?: Record<string, string | null | undefined>
  hasUpload: (slotName: string, context: StandardInputUploadContext) => boolean
}): StandardInputRunState {
  const usesConcreteStandardInputFields = hasStandardInputFileFieldBindings(input.fileFieldBindings)
  const inputBindings = usesConcreteStandardInputFields
    ? buildStandardInputBindingsFromFileFields({
        slots: input.slots,
        fileFieldBindings: input.fileFieldBindings,
        selectedArtifacts: input.selectedArtifacts,
      }).inputBindings
    : buildStandardInputBindings(
        input.selectedStandardArtifacts,
        input.selectedStandardVersionIds,
      )
  const context = { usesConcreteStandardInputFields }

  return {
    usesConcreteStandardInputFields,
    inputBindings,
    missingRequiredSlots: missingRequiredStandardInputSlots({
      slots: input.slots,
      inputBindings,
      hasUpload: slotName => input.hasUpload(slotName, context),
    }),
  }
}
