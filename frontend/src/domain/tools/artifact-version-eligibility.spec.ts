import { describe, expect, it } from 'vitest'
import type { ArtifactVersion, TypedArtifact } from '@/types/artifacts'
import { buildArtifactVersionDownloadUrl } from '@/api/artifacts'
import {
  buildStandardInputBindings,
  evaluateArtifactVersionEligibility,
  formatSourceTaskShortId,
  getArtifactVersions,
  isArtifactVersionLatest,
  resolveArtifactVersionPrefill,
} from './standard-artifact-inputs'

function makeVersion(
  id: string,
  version: number,
  overrides: Partial<ArtifactVersion> & Record<string, unknown> = {}
): ArtifactVersion {
  return {
    id,
    version,
    filename: `run-${version}.sdf`,
    content_type: 'chemical/x-mdl-sdfile',
    size_bytes: 100 + version,
    sha256: `${version}`.repeat(64),
    status: 'available',
    created_at: `2026-11-0${version}T08:00:00Z`,
    source_task_id: `task-${version}`,
    files: [
      {
        id: `file-${version}`,
        role: 'primary',
        file_id: `file-${version}`,
        is_primary: true,
        sort_order: 0,
        filename: `run-${version}.sdf`,
        download_url: `/api/v1/artifacts/artifact-1/versions/${id}/files/primary/download`,
      },
    ],
    ...overrides,
  }
}

function makeTwoVersionArtifact(
  overrides: Partial<TypedArtifact> = {}
): TypedArtifact & { latest_version_id: string } {
  const v1 = makeVersion('ver-1', 1, { source_task_id: 'task-A' })
  const v2 = makeVersion('ver-2', 2, { source_task_id: 'task-B' })
  return {
    id: 'artifact-1',
    project_id: 'project-1',
    artifact_type: 'ligand_structure',
    semantic_type: 'ligand_structure@1',
    standard_type: 'ligand_structure',
    standard_version: 1,
    name: 'generated ligands',
    latest_version: v1,
    latest_version_id: 'ver-1',
    versions: [v2, v1],
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
    ...overrides,
  } as TypedArtifact & { latest_version_id: string }
}

describe('U24 版本追溯与下载一致性（本地模拟单测）', () => {
  it('latest_version_id 指针指向 v1（去重命中）时，v1 标为最新而非版本号更大的 v2', () => {
    const artifact = makeTwoVersionArtifact()
    const versions = getArtifactVersions(artifact)
    const v1 = versions.find(version => version.id === 'ver-1')!
    const v2 = versions.find(version => version.id === 'ver-2')!

    // 即使 v2 的 version 数值更大，也绝不用 max(version) 判定最新。
    expect(artifact.latest_version_id).toBe('ver-1')
    expect(isArtifactVersionLatest(artifact, v1)).toBe(true)
    expect(isArtifactVersionLatest(artifact, v2)).toBe(false)
    expect(
      evaluateArtifactVersionEligibility({ artifact, version: v1 }).isLatest
    ).toBe(true)
    expect(
      evaluateArtifactVersionEligibility({ artifact, version: v2 }).isLatest
    ).toBe(false)
  })

  it('两个来源任务各自映射到对应版本号、文件名与下载 URL', () => {
    const artifact = makeTwoVersionArtifact()
    const entries = getArtifactVersions(artifact).map(version => ({
      versionId: version.id,
      versionNumber: version.version,
      filename: version.filename,
      sourceTaskId: version.source_task_id,
      shortTaskId: formatSourceTaskShortId(version.source_task_id),
      downloadUrl: buildArtifactVersionDownloadUrl(artifact.id, version.id),
      eligibility: evaluateArtifactVersionEligibility({ artifact, version }),
    }))

    expect(
      entries.map(entry => ({
        versionId: entry.versionId,
        versionNumber: entry.versionNumber,
        filename: entry.filename,
        sourceTaskId: entry.sourceTaskId,
        shortTaskId: entry.shortTaskId,
        downloadUrl: entry.downloadUrl,
        isLatest: entry.eligibility.isLatest,
        available: entry.eligibility.available,
      }))
    ).toEqual([
      {
        versionId: 'ver-2',
        versionNumber: 2,
        filename: 'run-2.sdf',
        sourceTaskId: 'task-B',
        shortTaskId: 'task-B',
        downloadUrl: '/api/v1/artifacts/artifact-1/versions/ver-2/download',
        isLatest: false,
        available: true,
      },
      {
        versionId: 'ver-1',
        versionNumber: 1,
        filename: 'run-1.sdf',
        sourceTaskId: 'task-A',
        shortTaskId: 'task-A',
        downloadUrl: '/api/v1/artifacts/artifact-1/versions/ver-1/download',
        isLatest: true,
        available: true,
      },
    ])
    // 显式选中非最新 v2 时，input_bindings 必须绑定 v2 自身，而不是回落到 latest 指针 v1。
    expect(buildStandardInputBindings({ ligand: artifact }, { ligand: 'ver-2' })).toEqual({
      ligand: 'ver-2',
    })
  })

  it('断开关联：v2 过期时阻断复用并给出原因，不静默切回 v1', () => {
    const expiredV2 = makeVersion('ver-2', 2, {
      source_task_id: 'task-B',
      expires_at: '2020-01-01T00:00:00Z',
    })
    const artifact = makeTwoVersionArtifact({
      versions: [expiredV2, makeVersion('ver-1', 1, { source_task_id: 'task-A' })],
    })
    const eligibility = evaluateArtifactVersionEligibility({ artifact, version: expiredV2 })
    expect(eligibility.available).toBe(false)
    expect(eligibility.reasons).toEqual(['expired'])

    const resolution = resolveArtifactVersionPrefill({
      query: { artifactId: 'artifact-1', versionId: 'ver-2', inputSlot: 'ligand' },
      artifacts: [artifact],
      slots: [{ name: 'ligand', type: 'ligand_structure@1', required: true }],
    })
    expect(resolution.status).toBe('blocked')
    expect(resolution.version?.id).toBe('ver-2')
    expect(resolution.reasons).toEqual(['expired'])
    expect(resolution.version?.id).not.toBe('ver-1')
  })

  it('断开关联：v2 文件缺失 + files 为空 + 来源任务为空时全部原因可见且不回退 v1', () => {
    const brokenV2 = makeVersion('ver-2', 2, {
      source_task_id: null,
      file_status: 'missing',
      files: [],
    })
    const artifact = makeTwoVersionArtifact({
      versions: [brokenV2, makeVersion('ver-1', 1, { source_task_id: 'task-A' })],
    })
    const eligibility = evaluateArtifactVersionEligibility({ artifact, version: brokenV2 })

    expect(eligibility.available).toBe(false)
    expect(eligibility.reasons).toEqual([
      'file_missing',
      'no_readable_files',
      'missing_source_task',
    ])

    const resolution = resolveArtifactVersionPrefill({
      query: { artifactId: 'artifact-1', versionId: 'ver-2', inputSlot: 'ligand' },
      artifacts: [artifact],
      slots: [{ name: 'ligand', type: 'ligand_structure@1', required: true }],
    })
    expect(resolution.status).toBe('blocked')
    expect(resolution.reasons).toEqual([
      'file_missing',
      'no_readable_files',
      'missing_source_task',
    ])
    expect(resolution.version?.id).toBe('ver-2')
    // v1 本身仍可用，但不会被自动选作回退。
    expect(
      evaluateArtifactVersionEligibility({
        artifact,
        version: artifact.versions![1]!,
      }).available
    ).toBe(true)
  })

  it('G10 契约：files 为空但显式 file_status=available 且 missing_file_count=0 时视为合法主文件可用', () => {
    const legacyPrimary = makeVersion('ver-g10', 3, {
      source_task_id: 'task-G10',
      files: [],
      file_status: 'available',
      missing_file_count: 0,
    })
    const eligibility = evaluateArtifactVersionEligibility({ version: legacyPrimary })
    expect(eligibility.available).toBe(true)
    expect(eligibility.reasons).not.toContain('no_readable_files')

    // 同一版本放进带来源任务的多版本产物中也应保持可用。
    const artifact = makeTwoVersionArtifact({
      latest_version: legacyPrimary,
      latest_version_id: 'ver-g10',
      versions: [legacyPrimary, makeVersion('ver-1', 1, { source_task_id: 'task-A' })],
    })
    const artifactEligibility = evaluateArtifactVersionEligibility({
      artifact,
      version: legacyPrimary,
    })
    expect(artifactEligibility.available).toBe(true)
    expect(artifactEligibility.reasons).toEqual([])
    expect(artifactEligibility.isLatest).toBe(true)
  })

  it('G10 契约：files 为空且无 file_status、无 has_primary_file 标志时仍按 no_readable_files 阻断', () => {
    const legacyWithoutStatus = makeVersion('ver-legacy', 4, {
      source_task_id: 'task-legacy',
      files: [],
      missing_file_count: 0,
    })
    const eligibility = evaluateArtifactVersionEligibility({ version: legacyWithoutStatus })
    expect(eligibility.available).toBe(false)
    expect(eligibility.reasons).toEqual(['no_readable_files'])
  })

  it('G10 契约：既有 brokenV2（file_status=missing, files=[]）仍受阻且不回退 v1', () => {
    const brokenV2 = makeVersion('ver-2', 2, {
      source_task_id: null,
      file_status: 'missing',
      files: [],
    })
    const artifact = makeTwoVersionArtifact({
      versions: [brokenV2, makeVersion('ver-1', 1, { source_task_id: 'task-A' })],
    })
    const eligibility = evaluateArtifactVersionEligibility({ artifact, version: brokenV2 })
    expect(eligibility.available).toBe(false)
    expect(eligibility.reasons).toEqual([
      'file_missing',
      'no_readable_files',
      'missing_source_task',
    ])
    const resolution = resolveArtifactVersionPrefill({
      query: { artifactId: 'artifact-1', versionId: 'ver-2', inputSlot: 'ligand' },
      artifacts: [artifact],
      slots: [{ name: 'ligand', type: 'ligand_structure@1', required: true }],
    })
    expect(resolution.status).toBe('blocked')
    expect(resolution.version?.id).toBe('ver-2')
    expect(resolution.version?.id).not.toBe('ver-1')
  })

  it('文件状态 unavailable / expired、缺失计数与无主文件标志均遵循统一判定', () => {
    const unavailable = makeVersion('ver-x', 3, { file_status: 'unavailable' })
    const expiredFile = makeVersion('ver-y', 4, { file_status: 'expired' })
    const missingCount = makeVersion('ver-z', 5, { missing_file_count: 2 })
    const primaryFlag = makeVersion('ver-p', 6, { files: [], has_primary_file: true })

    expect(evaluateArtifactVersionEligibility({ version: unavailable }).reasons).toEqual([
      'file_unavailable',
    ])
    expect(evaluateArtifactVersionEligibility({ version: expiredFile }).reasons).toEqual([
      'file_expired',
    ])
    expect(evaluateArtifactVersionEligibility({ version: missingCount }).reasons).toEqual([
      'files_missing',
    ])
    expect(evaluateArtifactVersionEligibility({ version: primaryFlag }).available).toBe(true)
  })
})
