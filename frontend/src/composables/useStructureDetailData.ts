import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { message } from 'ant-design-vue'
import { useI18n } from 'vue-i18n'
import { getStructure, getStructurePdbManifest } from '@/api/targets'
import { usePocketPrediction } from '@/composables/usePocketPrediction'
import { useRequestSequence } from '@/composables/useRequestSequence'
import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
import { useStructurePreparation } from '@/composables/useStructurePreparation'
import { resolveStructureOwnership } from '@/domain/targets/ownership'
import {
  buildTargetDetailPath
} from '@/domain/targets/project-attribution'
import {
  canSubmitPreparation,
  getPreparationBlocker,
  type StructurePreparationState
} from '@/domain/targets/preparation'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type { ProteinStructureDetail, StructureFileLink } from '@/types/targets'

/**
 * 结构详情页的数据与动作：资源归属、预览文件清单、准备状态/提交与重新核实。
 * 刷新在途提交时保留锁并禁止重载；重新核实同步重读结构、任务与文件清单。
 */
export function useStructureDetailData(structureId: Ref<string>) {
  const { t } = useI18n()
  const structure = ref<ProteinStructureDetail | null>(null)
  const structureFiles = ref<StructureFileLink[]>([])
  const structureFilesError = ref('')
  const structureFilesLoading = ref(false)
  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const contextError = ref(false)
  const contextErrorDetail = ref('')
  const requests = useRequestSequence()
  let loadedStructureId = ''
  const backTargetId = ref('')
  const backProteinName = ref('')

  const {
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    applyProject,
    markUnknown,
    reset: resetProject
  } = useResourceProjectSync()
  const {
    states: preparationStates,
    loadingIds: preparationLoadingIds,
    submittingIds: preparationSubmittingIds,
    resolve: resolvePreparation,
    submit: submitPreparation
  } = useStructurePreparation(projectId)

  const preparationState = computed<StructurePreparationState | undefined>(() =>
    structure.value ? preparationStates.value[structure.value.id] : undefined
  )
  const preparationLoading = computed(() =>
    structure.value ? Boolean(preparationLoadingIds.value[structure.value.id]) : false
  )
  const preparationSubmitting = computed(() =>
    structure.value ? Boolean(preparationSubmittingIds.value[structure.value.id]) : false
  )
  const missingSourceFile = computed(
    () => getPreparationBlocker(structure.value) === 'missing_structure_file'
  )
  const canPrepareFromDetail = computed(() =>
    canSubmitPreparation(preparationState.value, structure.value)
  )
  const prepareButtonText = computed(() =>
    preparationState.value?.status === 'failed'
      ? t('targets.prepare.retrySubmit')
      : t('targets.structure.prepare')
  )
  const contextErrorDescription = computed(() => {
    const hint = t('targets.project.contextErrorHint')
    return contextErrorDetail.value ? `${hint} ${contextErrorDetail.value}` : hint
  })
  const backLink = computed(() =>
    backTargetId.value ? buildTargetDetailPath(backTargetId.value, projectId.value) : '/workspace'
  )

  const { predicting: pocketSubmitting, predict: predictPocketsTask } = usePocketPrediction()

  async function fetchManifest(id: string, requestSeq: number): Promise<void> {
    structureFilesLoading.value = true
    try {
      const response = await getStructurePdbManifest(id)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structureFiles.value = response.data.files
      structureFilesError.value = ''
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structureFiles.value = []
      structureFilesError.value = resolveTargetErrorMessage(
        cause,
        t('targets.structure.preparedResultManifestFailed')
      )
    } finally {
      if (requests.isCurrent(requestSeq)) {
        structureFilesLoading.value = false
      }
    }
  }

  async function loadTargetContext(proteinId: string, requestSeq: number): Promise<void> {
    const resolved = await resolveStructureOwnership(proteinId, {
      incompleteReason: t('targets.project.ownerChainIncomplete'),
      fallbackError: t('targets.project.contextError')
    })
    if (!requests.isCurrent(requestSeq)) {
      return
    }
    if (!resolved.ok) {
      backTargetId.value = ''
      backProteinName.value = ''
      contextError.value = true
      contextErrorDetail.value = resolved.reason
      markUnknown(resolved.reason)
      return
    }
    backTargetId.value = resolved.targetId
    backProteinName.value = resolved.protein.name
    const verifiedProjectId = applyProject(resolved.projectId)
    if (!verifiedProjectId) {
      contextError.value = true
      contextErrorDetail.value = t('targets.project.ownerChainIncomplete')
      markUnknown(contextErrorDetail.value)
      return
    }
    contextError.value = false
    contextErrorDetail.value = ''
  }

  async function load(): Promise<void> {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) {
      return
    }
    // 准备提交在途时禁止刷新释放锁，避免旧页面/重复提交窗口。
    if (preparationSubmitting.value) {
      return
    }
    const sameResource = loadedStructureId === requestedStructureId
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    contextError.value = false
    contextErrorDetail.value = ''
    if (!sameResource) {
      structure.value = null
      structureFiles.value = []
      structureFilesError.value = ''
      backTargetId.value = ''
      backProteinName.value = ''
      resetProject()
    }
    try {
      const response = await getStructure(requestedStructureId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      structure.value = response.data
      loadedStructureId = requestedStructureId
      await Promise.all([
        fetchManifest(response.data.id, requestSeq),
        loadTargetContext(response.data.protein_id, requestSeq)
      ])
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      // 刷新时重新查任务记录推导准备状态，不使用旧内存状态或本地缓存冒充真值。
      if (structure.value) {
        void resolvePreparation(structure.value)
      }
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const detail = resolveTargetErrorMessage(cause, t('targets.loadFailed'))
      loadError.value = true
      loadErrorDetail.value = detail
      structure.value = null
      structureFiles.value = []
      structureFilesError.value = ''
      backTargetId.value = ''
      backProteinName.value = ''
      loadedStructureId = ''
      markUnknown(detail)
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  async function handlePredictPockets(): Promise<void> {
    if (!structure.value) {
      return
    }
    const taskId = await predictPocketsTask(structure.value.id)
    if (!taskId) {
      message.error(t('targets.structure.pocketsFailed'))
      return
    }
    message.success(`${t('targets.structure.pocketsSubmitted')} (${taskId})`)
  }

  /** 重新核实同步重读最新结构（含 prepared 产物）、任务记录与预览文件清单。 */
  async function handleRecheckPreparation(): Promise<void> {
    const currentStructure = structure.value
    if (!currentStructure || preparationSubmitting.value) {
      return
    }
    const requestedId = currentStructure.id
    const requestSeq = requests.next()
    let freshStructure: ProteinStructureDetail
    try {
      const response = await getStructure(requestedId)
      if (!requests.isCurrent(requestSeq) || structureId.value !== requestedId) {
        return
      }
      freshStructure = response.data
      structure.value = freshStructure
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      message.error(resolveTargetErrorMessage(cause, t('targets.loadFailed')))
      return
    }
    await fetchManifest(freshStructure.id, requestSeq)
    if (!requests.isCurrent(requestSeq) || structureId.value !== requestedId) {
      return
    }
    await resolvePreparation(freshStructure, { forceTaskLookup: true })
  }

  async function handleRetryPreviewFiles(): Promise<void> {
    const currentStructure = structure.value
    if (!currentStructure) {
      return
    }
    const requestSeq = requests.next()
    await fetchManifest(currentStructure.id, requestSeq)
  }

  async function handlePrepare(): Promise<void> {
    const currentStructure = structure.value
    if (!currentStructure || preparationSubmitting.value) {
      return
    }
    if (!canPrepareFromDetail.value) {
      const state = preparationState.value
      if (state?.status === 'preparing') {
        message.warning(t('targets.prepare.hint.preparing'))
      } else if (state?.status === 'unknown') {
        message.warning(t('targets.prepare.hint.unknown'))
      } else if (state?.status === 'ready') {
        message.warning(t('targets.prepare.hint.ready'))
      } else if (missingSourceFile.value) {
        message.warning(t('targets.prepare.missingFileHint'))
      }
      return
    }

    const result = await submitPreparation(currentStructure)
    if (result.ok) {
      message.success(`${t('targets.structure.prepareSuccess')} (${result.taskId})`)
      return
    }
    if (result.reason === 'stale' || result.reason === 'busy') {
      return
    }
    if (result.reason === 'submit_failed') {
      message.error(
        resolveTargetErrorMessage(result.error, t('targets.structure.prepareFailed'))
      )
      return
    }
    if (result.reason === 'submit_uncertain') {
      message.warning(t('targets.prepare.hint.unknown'))
      return
    }
    if (result.reason === 'missing_structure_file') {
      message.warning(t('targets.prepare.missingFileHint'))
    } else if (result.reason === 'in_progress') {
      message.warning(t('targets.prepare.hint.preparing'))
    } else if (result.reason === 'unknown') {
      message.warning(t('targets.prepare.hint.unknown'))
    } else if (result.reason === 'already_ready') {
      message.warning(t('targets.prepare.hint.ready'))
    }
  }

  watch(
    structureId,
    () => {
      void load()
    },
    { immediate: true }
  )

  return {
    structure: structure as Ref<ProteinStructureDetail | null>,
    structureFiles,
    structureFilesError,
    structureFilesLoading,
    loading,
    loadError,
    loadErrorDetail,
    contextError,
    contextErrorDescription,
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    preparationState: preparationState as ComputedRef<StructurePreparationState | undefined>,
    preparationLoading,
    preparationSubmitting,
    missingSourceFile,
    canPrepareFromDetail,
    prepareButtonText,
    pocketSubmitting,
    backTargetId,
    backProteinName,
    backLink,
    load,
    handlePredictPockets,
    handleRecheckPreparation,
    handleRetryPreviewFiles,
    handlePrepare
  }
}
