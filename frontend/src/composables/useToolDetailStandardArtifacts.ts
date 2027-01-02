import { ref, unref, type Ref } from 'vue'
import type { UploadFile } from 'ant-design-vue'
import type { ApiResponse } from '@/types/api'
import type { ArtifactListResponse, TypedArtifact } from '@/types/artifacts'
import type { StandardArtifactInputSlot } from '@/domain/tools'

type MaybeRef<T> = T | Ref<T>

export type ProjectArtifactsError = 'not_found' | 'forbidden' | 'unknown'

export interface ToolDetailStandardArtifactApi {
  getAllProjectArtifacts: (
    projectId: string,
    params?: { include_versions?: boolean },
  ) => Promise<ApiResponse<ArtifactListResponse>>
}

export interface ToolDetailStandardArtifactsOptions {
  projectId: MaybeRef<string | undefined>
  standardInputSlots: MaybeRef<readonly StandardArtifactInputSlot[]>
  api: ToolDetailStandardArtifactApi
  selectStandardArtifact: (
    slotName: string,
    versionId: string | undefined,
    projectArtifacts: readonly TypedArtifact[],
  ) => void
  updateStandardInputFileList: (slotName: string, files: UploadFile[]) => void
}

export function useToolDetailStandardArtifacts(options: ToolDetailStandardArtifactsOptions) {
  const standardProjectArtifacts = ref<TypedArtifact[]>([])
  const standardArtifactsLoading = ref(false)
  const standardArtifactsError = ref<ProjectArtifactsError | undefined>()
  const pendingVersionBySlot: Record<string, string | undefined> = {}
  let loadedProjectId: string | undefined
  let requestId = 0

  function hasArtifactVersion(artifacts: readonly TypedArtifact[], versionId: string): boolean {
    return artifacts.some(
      artifact =>
        artifact.latest_version?.id === versionId ||
        Boolean(artifact.versions?.some(version => version.id === versionId)),
    )
  }

  function clearPendingSelections() {
    for (const key of Object.keys(pendingVersionBySlot)) {
      delete pendingVersionBySlot[key]
    }
  }

  async function loadStandardProjectArtifacts() {
    const currentRequestId = ++requestId
    const projectId = unref(options.projectId)
    if (projectId !== loadedProjectId) {
      clearPendingSelections()
      loadedProjectId = projectId
    }
    if (!projectId || !unref(options.standardInputSlots).length) {
      standardProjectArtifacts.value = []
      standardArtifactsLoading.value = false
      standardArtifactsError.value = undefined
      return
    }

    standardArtifactsLoading.value = true
    standardArtifactsError.value = undefined
    try {
      const res = await options.api.getAllProjectArtifacts(projectId, { include_versions: true })
      if (currentRequestId === requestId) {
        standardProjectArtifacts.value = res.data.items
        standardArtifactsError.value = undefined
        // 子组件 StandardArtifactInputs 独立拉取的产物列表可能早于父组件返回并触发 URL 预填，
        // 若当时父列表尚未就绪则暂存 versionId，待列表返回后立即补发绑定，避免提交按钮永久置灰。
        for (const [slotName, pendingVersionId] of Object.entries(pendingVersionBySlot)) {
          if (!pendingVersionId) continue
          if (hasArtifactVersion(standardProjectArtifacts.value, pendingVersionId)) {
            delete pendingVersionBySlot[slotName]
            options.selectStandardArtifact(slotName, pendingVersionId, standardProjectArtifacts.value)
          }
        }
      }
    } catch (error) {
      if (currentRequestId === requestId) {
        standardProjectArtifacts.value = []
        standardArtifactsError.value = resolveProjectArtifactsError(error)
      }
    } finally {
      if (currentRequestId === requestId) {
        standardArtifactsLoading.value = false
      }
    }
  }

  function handleStandardArtifactSelection(slotName: string, versionId?: string) {
    const projectId = unref(options.projectId)
    if (projectId !== loadedProjectId) {
      clearPendingSelections()
      loadedProjectId = projectId
    }
    if (versionId && !hasArtifactVersion(standardProjectArtifacts.value, versionId)) {
      pendingVersionBySlot[slotName] = versionId
    } else {
      delete pendingVersionBySlot[slotName]
    }
    options.selectStandardArtifact(slotName, versionId, standardProjectArtifacts.value)
  }

  function handleStandardInputFileListChange(slotName: string, files: UploadFile[]) {
    if (files.length > 0) {
      delete pendingVersionBySlot[slotName]
    }
    options.updateStandardInputFileList(slotName, files)
  }

  return {
    standardProjectArtifacts,
    standardArtifactsLoading,
    standardArtifactsError,
    loadStandardProjectArtifacts,
    handleStandardArtifactSelection,
    handleStandardInputFileListChange,
  }
}

export function resolveProjectArtifactsError(error: unknown): ProjectArtifactsError {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status
  if (status === 404) return 'not_found'
  if (status === 403) return 'forbidden'
  return 'unknown'
}
