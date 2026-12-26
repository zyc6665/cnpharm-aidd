<template>
  <main class="target-detail-page" data-testid="target-detail-page">
    <AppBackLink
      :fallback="projectId ? buildProjectOverviewPath(projectId) : '/workspace'"
      :parent-label="t('targets.backToProject')"
    />
    <ResourceProjectBanner
      :project-id="projectId"
      :mismatch="mismatch"
      :ownership-unknown="ownershipUnknown"
      :ownership-unknown-reason="ownershipUnknownReason"
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader
      :title="target ? target.name : t('targets.detail.title')"
      :subtitle="t('targets.detail.subtitle')"
    >
      <template #actions>
        <a-button :loading="loading" @click="load">{{ t('targets.refresh') }}</a-button>
        <a-button type="primary" data-testid="add-protein-button" @click="openProteinModal">
          {{ t('targets.detail.addProtein') }}
        </a-button>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="target-detail-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="loadErrorDetail || t('targets.loadFailedHint')"
      :action-text="t('targets.backToProject')"
      :to="projectId ? buildProjectOverviewPath(projectId) : '/workspace'"
    />

    <template v-else>
      <SkeletonDetail v-if="loading && !target" />

      <template v-else-if="target">
        <section class="target-info" data-testid="target-info">
          <h3 class="section-title">{{ t('targets.detail.info') }}</h3>
          <AppDescriptionList :sections="infoSections" :columns="2" />
        </section>

        <TargetProteinList
          :project-id="projectId"
          :proteins="proteins"
          :structures="structures"
          :structure-errors="structureErrors"
          :structures-loading="structuresLoading"
          @add-protein="openProteinModal"
          @import="openImportModal"
          @retry-structures="retryProteinStructures"
        />
      </template>
    </template>

    <TargetProteinCreateModal
      v-model:open="proteinModalOpen"
      :target-id="target?.id || targetId"
      @saved="handleProteinSaved"
    />

    <StructureImportModal
      v-model:open="importModalOpen"
      :protein-id="importTargetProtein?.id || ''"
      :project-id="projectId"
      @imported="handleStructureImported"
      @completed="handleImportCompleted"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppDescriptionList from '@/components/common/AppDescriptionList.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import StructureImportModal from '@/components/targets/StructureImportModal.vue'
  import TargetProteinCreateModal from '@/components/targets/TargetProteinCreateModal.vue'
  import TargetProteinList from '@/components/targets/TargetProteinList.vue'
  import { getTarget, listStructures } from '@/api/targets'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
  import {
    buildProjectOverviewPath,
    normalizeQueryText,
    withProjectQuery
  } from '@/domain/targets/project-attribution'
  import {
    formatOptionalText,
    formatTargetDateTime,
    formatTargetType,
    resolveTargetErrorMessage
  } from '@/domain/targets/display'
  import type { DescriptionSection } from '@/components/common/AppDescriptionList.vue'
  import type {
    ProteinDetail,
    ProteinStructureDetail,
    TargetSummary
  } from '@/types/targets'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const targetId = computed(() => String(route.params.targetId || ''))
  const requests = useRequestSequence()
  const {
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    applyProject,
    markUnknown,
    reset: resetProject
  } = useResourceProjectSync()

  const target = ref<TargetSummary | null>(null)
  const structures = ref<Record<string, ProteinStructureDetail[]>>({})
  const structureErrors = ref<Record<string, string>>({})
  const loading = ref(false)
  const structuresLoading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const proteinModalOpen = ref(false)
  const importModalOpen = ref(false)
  const importDirty = ref(false)
  const importTargetProtein = ref<ProteinDetail | null>(null)

  const proteins = computed<ProteinDetail[]>(() => target.value?.proteins ?? [])

  async function loadStructures(proteinList: ProteinDetail[], requestSeq: number): Promise<void> {
    if (proteinList.length === 0) {
      structures.value = {}
      structureErrors.value = {}
      return
    }
    structuresLoading.value = true
    try {
      const settled = await Promise.allSettled(
        proteinList.map(async protein => ({
          proteinId: protein.id,
          items: (await listStructures(protein.id)).data.items ?? []
        }))
      )
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const nextStructures: Record<string, ProteinStructureDetail[]> = {}
      const nextErrors: Record<string, string> = {}
      settled.forEach((result, index) => {
        const protein = proteinList[index]
        if (!protein) return
        if (result.status === 'fulfilled') {
          nextStructures[protein.id] = result.value.items
        } else {
          nextStructures[protein.id] = []
          nextErrors[protein.id] = resolveTargetErrorMessage(
            result.reason,
            t('targets.detail.structuresLoadFailed')
          )
        }
      })
      structures.value = nextStructures
      structureErrors.value = nextErrors
    } finally {
      if (requests.isCurrent(requestSeq)) {
        structuresLoading.value = false
      }
    }
  }

  async function retryProteinStructures(proteinId: string): Promise<void> {
    const requestedTargetId = targetId.value
    structuresLoading.value = true
    try {
      const response = await listStructures(proteinId)
      if (targetId.value !== requestedTargetId) {
        return
      }
      structures.value = { ...structures.value, [proteinId]: response.data.items ?? [] }
      const nextErrors = { ...structureErrors.value }
      delete nextErrors[proteinId]
      structureErrors.value = nextErrors
    } catch (cause) {
      if (targetId.value !== requestedTargetId) {
        return
      }
      structureErrors.value = {
        ...structureErrors.value,
        [proteinId]: resolveTargetErrorMessage(cause, t('targets.detail.structuresLoadFailed'))
      }
    } finally {
      if (targetId.value === requestedTargetId) {
        structuresLoading.value = false
      }
    }
  }

  async function load(): Promise<void> {
    const requestedTargetId = targetId.value
    if (!requestedTargetId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    target.value = null
    structures.value = {}
    structureErrors.value = {}
    resetProject()
    try {
      const response = await getTarget(requestedTargetId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      target.value = response.data
      // 以资源实际归属恢复项目；查询串里不一致的项目会被纠正并提示。
      const resolvedProjectId = applyProject(response.data.project_id)
      if (!resolvedProjectId) {
        markUnknown(t('targets.project.ownerChainIncomplete'))
      }
      // 归属已验证且非 mismatch 时才消费深链动作；mismatch/未确认不继承来源参数。
      if (resolvedProjectId && !mismatch.value) {
        consumeDeepLinkAction(response.data.proteins ?? [])
      }
      await loadStructures(response.data.proteins ?? [], requestSeq)
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const detail = resolveTargetErrorMessage(cause, t('targets.loadFailed'))
      loadError.value = true
      loadErrorDetail.value = detail
      target.value = null
      markUnknown(detail)
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  function openProteinModal(): void {
    proteinModalOpen.value = true
  }

  async function handleProteinSaved(): Promise<void> {
    await load()
  }

  function openImportModal(protein: ProteinDetail): void {
    importTargetProtein.value = protein
    importDirty.value = false
    importModalOpen.value = true
  }

  /** 导入一成功就标记需要刷新：即使随后准备失败或用户取消，结构也已落库。 */
  function handleStructureImported(): void {
    importDirty.value = true
  }

  async function handleImportCompleted(): Promise<void> {
    importDirty.value = false
    await load()
  }

  watch(importModalOpen, open => {
    if (!open && importDirty.value) {
      importDirty.value = false
      void load()
    }
  })

  let consumedDeepLinkKey = ''

  /**
   * 结构准备弹窗/展开行深链：`?import=<proteinId>` 直接打开导入弹窗，
   * `?addProtein=1` 直接打开新增蛋白弹窗；消费后从网址移除参数。
   */
  function consumeDeepLinkAction(proteinsInput: ProteinDetail[]): void {
    const importProteinId = normalizeQueryText(route.query?.import)
    const addProtein = normalizeQueryText(route.query?.addProtein) === '1'
    if (!importProteinId && !addProtein) {
      return
    }
    const actionKey = `${targetId.value}:${importProteinId}:${addProtein ? '1' : '0'}`
    if (consumedDeepLinkKey === actionKey) {
      return
    }
    consumedDeepLinkKey = actionKey
    const nextQuery = withProjectQuery(route.query, projectId.value)
    delete nextQuery.import
    delete nextQuery.addProtein
    void router.replace({
      path: route.path || `/targets/${targetId.value}`,
      query: nextQuery as LocationQueryRaw
    })
    if (importProteinId) {
      const protein = proteinsInput.find(item => item.id === importProteinId)
      if (protein) {
        openImportModal(protein)
      }
      return
    }
    openProteinModal()
  }

  watch(
    targetId,
    () => {
      void load()
    },
    { immediate: true }
  )

  const infoSections = computed<DescriptionSection[]>(() => {
    const item = target.value
    if (!item) {
      return []
    }
    return [
      {
        key: 'target',
        fields: [
          { key: 'type', label: t('targets.list.type'), value: formatTargetType(item.target_type) },
          { key: 'uniprot', label: t('targets.list.uniprot'), value: formatOptionalText(item.uniprot_id), mono: true },
          { key: 'gene', label: t('targets.list.gene'), value: formatOptionalText(item.gene_name) },
          { key: 'createdAt', label: t('targets.createdAt'), value: formatTargetDateTime(item.created_at) },
          { key: 'description', label: t('targets.list.description'), value: formatOptionalText(item.description), span: 2 }
        ]
      }
    ]
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .target-detail-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .target-info {
    margin-bottom: @spacing-xl;
  }

  .section-title {
    margin: 0 0 @spacing-md;
    color: @text-primary;
    font-size: @font-size-lg;
    font-weight: @font-weight-semibold;
  }
</style>
