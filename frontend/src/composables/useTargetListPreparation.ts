import { provide, ref, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'ant-design-vue'
import { useI18n } from 'vue-i18n'
import { getStructure } from '@/api/targets'
import {
  structurePreparationInjectionKey,
  useStructurePreparation
} from '@/composables/useStructurePreparation'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import { buildTargetAddProteinPath } from '@/domain/targets/project-attribution'
import type { ProteinStructureDetail, TargetSummary } from '@/types/targets'

interface TargetListPreparationOptions {
  reload: () => void | Promise<void>
}

/** 靶点列表的展开/结构准备/导入入口状态与动作，保持列表页专注数据与弹窗编排。 */
export function useTargetListPreparation(
  projectId: Ref<string>,
  options: TargetListPreparationOptions
) {
  const { t } = useI18n()
  const router = useRouter()
  const preparation = useStructurePreparation(projectId)
  // 同一页面的结构准备弹窗与展开行共享同一份状态/提交令牌，避免已提交后互相重复提交。
  provide(structurePreparationInjectionKey, preparation)
  const {
    states: preparationStates,
    loadingIds: preparationLoadingIds,
    submittingIds: preparationSubmittingIds,
    resolve: resolvePreparation,
    resolveMany: resolvePreparations,
    submit: submitPreparation
  } = preparation

  const expandedKeys = ref<string[]>([])
  const prepareDialogOpen = ref(false)
  const importModalOpen = ref(false)
  const importProteinId = ref('')
  const importDirty = ref(false)
  const treeRefreshToken = ref(0)
  let recheckSequence = 0
  const recheckTokens = new Map<string, number>()

  function isExpanded(targetId: string): boolean {
    return expandedKeys.value.includes(targetId)
  }

  function toggleExpand(record: TargetSummary): void {
    if (isExpanded(record.id)) {
      expandedKeys.value = expandedKeys.value.filter(id => id !== record.id)
    } else {
      expandedKeys.value = [...expandedKeys.value, record.id]
    }
  }

  function handleTableExpand(expanded: boolean, record: TargetSummary): void {
    if (expanded) {
      if (!isExpanded(record.id)) {
        expandedKeys.value = [...expandedKeys.value, record.id]
      }
    } else {
      expandedKeys.value = expandedKeys.value.filter(id => id !== record.id)
    }
  }

  function handleStructuresLoaded(structures: ProteinStructureDetail[]): void {
    void resolvePreparations(structures)
  }

  async function handlePrepareStructure(structure: ProteinStructureDetail): Promise<void> {
    if (
      preparationSubmittingIds.value[structure.id] ||
      preparationLoadingIds.value[structure.id]
    ) {
      return
    }
    const result = await submitPreparation(structure)
    if (result.ok) {
      message.success(t('targets.prepare.submitted'))
      return
    }
    if (result.reason === 'busy' || result.reason === 'stale') {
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
      return
    }
    if (result.reason === 'already_ready') {
      message.warning(t('targets.prepare.hint.ready'))
      return
    }
    if (result.reason === 'in_progress') {
      message.warning(t('targets.prepare.hint.preparing'))
      return
    }
    if (result.reason === 'unknown') {
      message.warning(t('targets.prepare.hint.unknown'))
    }
  }

  async function handleRecheckStructure(structure: ProteinStructureDetail): Promise<void> {
    if (
      preparationSubmittingIds.value[structure.id] ||
      preparationLoadingIds.value[structure.id]
    ) {
      return
    }
    const token = ++recheckSequence
    recheckTokens.set(structure.id, token)
    try {
      const response = await getStructure(structure.id)
      if (recheckTokens.get(structure.id) !== token) {
        return
      }
      // 重新核实必须用最新结构字段（可能已有 prepared 产物）+ 最新任务记录。
      await resolvePreparation(response.data, { forceTaskLookup: true })
    } catch (cause) {
      if (recheckTokens.get(structure.id) === token) {
        message.error(resolveTargetErrorMessage(cause, t('targets.loadFailed')))
      }
    }
  }

  function handleOpenImportFromTree(proteinId: string): void {
    importProteinId.value = proteinId
    importDirty.value = false
    importModalOpen.value = true
  }

  function handleTreeImportDirty(): void {
    importDirty.value = true
  }

  function refreshAfterTreeImport(): void {
    treeRefreshToken.value += 1
    void options.reload()
  }

  async function handleTreeImportCompleted(): Promise<void> {
    importDirty.value = false
    refreshAfterTreeImport()
  }

  function handleAddProteinFromTree(target: TargetSummary): void {
    void router.push(buildTargetAddProteinPath(target.id, projectId.value))
  }

  /** 顶部刷新：同时重读展开项的靶点结构与任务状态（在途提交由控制器跳过）。 */
  function refreshAll(): void {
    treeRefreshToken.value += 1
    void options.reload()
  }

  watch(importModalOpen, open => {
    if (!open && importDirty.value) {
      importDirty.value = false
      refreshAfterTreeImport()
    }
  })

  watch(projectId, () => {
    expandedKeys.value = []
    prepareDialogOpen.value = false
    importModalOpen.value = false
    recheckSequence += 1
    recheckTokens.clear()
  })

  return {
    preparation,
    preparationStates,
    preparationLoadingIds,
    preparationSubmittingIds,
    expandedKeys,
    prepareDialogOpen,
    importModalOpen,
    importProteinId,
    treeRefreshToken,
    isExpanded,
    toggleExpand,
    handleTableExpand,
    handleStructuresLoaded,
    handlePrepareStructure,
    handleRecheckStructure,
    handleOpenImportFromTree,
    handleTreeImportDirty,
    handleTreeImportCompleted,
    handleAddProteinFromTree,
    refreshAll
  }
}
