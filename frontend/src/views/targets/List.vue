<template>
  <main class="targets-list-page" data-testid="targets-list-page">
    <router-link :to="`/projects/${projectId}`" class="back-link">
      {{ t('targets.backToProject') }}
    </router-link>
    <ProjectWorkspaceNav :project-id="projectId" />
    <ProjectViewSwitcher :items="flowViewTabs" active="targets" />

    <AppPageHeader :title="t('targets.list.title')" :subtitle="t('targets.list.subtitle')">
      <template #actions>
        <a-button :loading="loading" data-testid="targets-refresh-button" @click="refreshAll">
          {{ t('targets.refresh') }}
        </a-button>
        <a-button
          data-testid="open-structure-prepare-button"
          @click="prepareDialogOpen = true"
        >
          {{ t('targets.prepare.toolEntry') }}
        </a-button>
        <a-button
          type="primary"
          data-testid="create-target-button"
          @click="openCreateModal"
        >
          {{ t('targets.list.create') }}
        </a-button>
        <a-button
          data-testid="create-target-with-protein-button"
          @click="openCreateModalWithProtein"
        >
          {{ t('targets.list.createAndAddProtein') }}
        </a-button>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="targets-list-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="loadErrorDetail || t('targets.loadFailedHint')"
      :action-text="t('targets.backToProject')"
      :to="`/projects/${projectId}`"
    />

    <template v-else>
      <p v-if="!loading && targets.length > 0" class="targets-total" data-testid="targets-total">
        {{ t('targets.list.total', { total }) }}
      </p>

      <SkeletonList v-if="loading && targets.length === 0" :count="4" />

      <AppEmptyState
        v-else-if="targets.length === 0"
        class="targets-empty"
        data-testid="targets-empty"
        :title="t('targets.list.empty')"
        :description="t('targets.list.emptyHint')"
      >
        <a-button type="primary" @click="openCreateModal">
          {{ t('targets.list.create') }}
        </a-button>
      </AppEmptyState>

      <template v-else>
        <a-table
          :scroll="{ x: 'max-content' }"
          class="targets-table"
          data-testid="targets-table"
          :columns="columns"
          :data-source="targets"
          :loading="loading"
          :pagination="false"
          :expanded-row-keys="expandedKeys"
          row-key="id"
          @expand="handleTableExpand"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              <router-link
                :to="buildTargetDetailPath(record.id, projectId)"
                class="target-name"
                data-testid="target-name-link"
              >
                {{ record.name }}
              </router-link>
            </template>
            <template v-else-if="column.key === 'targetType'">
              <a-tag v-if="record.target_type" color="blue">{{ formatTargetType(record.target_type) }}</a-tag>
              <span v-else class="muted">-</span>
            </template>
            <template v-else-if="column.key === 'uniprot'">
              <span class="mono">{{ formatOptionalText(record.uniprot_id) }}</span>
            </template>
            <template v-else-if="column.key === 'gene'">
              {{ formatOptionalText(record.gene_name) }}
            </template>
            <template v-else-if="column.key === 'createdAt'">
              {{ formatTargetDateTime(record.created_at) }}
            </template>
            <template v-else-if="column.key === 'actions'">
              <a-button
                type="link"
                size="small"
                data-testid="target-expand-button"
                @click="toggleExpand(record)"
              >
                {{ isExpanded(record.id) ? t('targets.tree.collapse') : t('targets.tree.expand') }}
              </a-button>
              <a-dropdown trigger="click">
                <a-button size="small" data-testid="target-more-button">
                  {{ t('targets.list.moreActions') }}
                </a-button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item key="detail">
                      <router-link :to="buildTargetDetailPath(record.id, projectId)">
                        {{ t('targets.viewDetail') }}
                      </router-link>
                    </a-menu-item>
                    <a-menu-item key="delete">
                      <a-popconfirm
                        :title="t('targets.list.deleteConfirm', { name: record.name })"
                        :description="t('targets.list.deleteConfirmContent')"
                        :ok-text="t('common.delete')"
                        :cancel-text="t('common.cancel')"
                        :ok-button-props="{ danger: true }"
                        :disabled="deletingId !== null"
                        @confirm="handleDelete(record)"
                      >
                        <a-button
                          type="link"
                          size="small"
                          danger
                          :loading="deletingId === record.id"
                          data-testid="target-delete-button"
                        >
                          {{ t('common.delete') }}
                        </a-button>
                      </a-popconfirm>
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
            </template>
          </template>

          <template #expandedRowRender="{ record }">
            <TargetStructurePanel
              :key="`${record.id}-${treeRefreshToken}`"
              :project-id="projectId"
              :target-id="record.id"
              :preparation-states="preparationStates"
              :preparation-loading-ids="preparationLoadingIds"
              :preparation-submitting-ids="preparationSubmittingIds"
              @structures-loaded="handleStructuresLoaded"
              @prepare="handlePrepareStructure"
              @recheck="handleRecheckStructure"
              @import-structure="handleOpenImportFromTree"
              @add-protein="handleAddProteinFromTree(record)"
            />
          </template>
        </a-table>

        <a-pagination
          v-if="total > pageSize"
          class="targets-pagination"
          data-testid="targets-pagination"
          :current="page"
          :page-size="pageSize"
          :total="total"
          :show-size-changer="false"
          @change="handlePageChange"
        />
      </template>
    </template>

    <TargetCreateModal
      v-model:open="createModalOpen"
      :project-id="projectId"
      :prefill-protein="openWithProtein"
      @target-created="handleTargetCreatedEarly"
      @created="handleTargetCreated"
    />

    <StructurePrepareDialog
      v-model:open="prepareDialogOpen"
      :project-id="projectId"
      @create-target="handlePrepareCreateTarget"
    />

    <StructureImportModal
      v-model:open="importModalOpen"
      :protein-id="importProteinId"
      :project-id="projectId"
      @imported="handleTreeImportDirty"
      @completed="handleTreeImportCompleted"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, provide, ref, watch } from 'vue'
  import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import StructureImportModal from '@/components/targets/StructureImportModal.vue'
  import StructurePrepareDialog from '@/components/targets/StructurePrepareDialog.vue'
  import TargetCreateModal from '@/components/targets/TargetCreateModal.vue'
  import TargetStructurePanel from '@/components/targets/TargetStructurePanel.vue'
  import { createTarget, deleteTarget, listTargets } from '@/api/targets'
  import { getStructure } from '@/api/targets'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import {
    structurePreparationInjectionKey,
    useStructurePreparation
  } from '@/composables/useStructurePreparation'
  import { buildProjectFlowViewTabs } from '@/domain/projects'
  import {
    buildTargetAddProteinPath,
    buildTargetDetailPath,
    normalizeQueryText
  } from '@/domain/targets/project-attribution'
  import {
    formatOptionalText,
    formatTargetDateTime,
    formatTargetType,
    resolveTargetErrorMessage
  } from '@/domain/targets'
  import type { ProteinDetail, ProteinStructureDetail, TargetSummary } from '@/types/targets'

  const DEFAULT_PAGE_SIZE = 20

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const projectId = computed(() => String(route.params.projectId || ''))
  const flowViewTabs = computed(() => buildProjectFlowViewTabs(projectId.value))
  const requests = useRequestSequence()

  const targets = ref<TargetSummary[]>([])
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(DEFAULT_PAGE_SIZE)
  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  let recheckSequence = 0
  const recheckTokens = new Map<string, number>()
  const createModalOpen = ref(false)
  const openWithProtein = ref(false)
  const prepareDialogOpen = ref(false)
  const importModalOpen = ref(false)
  const importProteinId = ref('')
  const importDirty = ref(false)
  const treeRefreshToken = ref(0)
  const expandedKeys = ref<string[]>([])
  const deletingId = ref<string | null>(null)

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

  const columns = computed(() => [
    { title: t('targets.list.name'), key: 'name' },
    { title: t('targets.list.type'), key: 'targetType', width: 120 },
    { title: t('targets.list.uniprot'), key: 'uniprot', width: 160 },
    { title: t('targets.list.gene'), key: 'gene', width: 140 },
    { title: t('targets.createdAt'), key: 'createdAt', width: 190 },
    { title: t('targets.actions'), key: 'actions', width: 210 }
  ])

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

  /** 顶部刷新：同时重读展开项的靶点结构与任务状态（在途提交由控制器跳过）。 */
  function refreshAll(): void {
    treeRefreshToken.value += 1
    void load()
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
    void load()
  }

  async function handleTreeImportCompleted(): Promise<void> {
    importDirty.value = false
    refreshAfterTreeImport()
  }

  function handleAddProteinFromTree(target: TargetSummary): void {
    void router.push(buildTargetAddProteinPath(target.id, projectId.value))
  }

  function handlePrepareCreateTarget(): void {
    openWithProtein.value = true
    createModalOpen.value = true
  }

  watch(importModalOpen, open => {
    if (!open && importDirty.value) {
      importDirty.value = false
      refreshAfterTreeImport()
    }
  })

  async function load() {
    if (!projectId.value) {
      return
    }
    const requestSeq = requests.next()
    const requestedProjectId = projectId.value
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    try {
      const response = await listTargets(requestedProjectId, {
        page: page.value,
        page_size: pageSize.value
      })
      if (!requests.isCurrent(requestSeq) || requestedProjectId !== projectId.value) {
        return
      }
      // 直接链接/切项目时，只展示归属当前项目的记录，不串用其他项目数据。
      targets.value = response.data.items.filter(
        item => !item.project_id || item.project_id === requestedProjectId
      )
      total.value = response.data.total
    } catch (cause) {
      if (!requests.isCurrent(requestSeq) || requestedProjectId !== projectId.value) {
        return
      }
      loadError.value = true
      loadErrorDetail.value = resolveTargetErrorMessage(cause, t('targets.loadFailed'))
      targets.value = []
      total.value = 0
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  function handlePageChange(nextPage: number) {
    page.value = nextPage
    void load()
  }

  function openCreateModal() {
    openWithProtein.value = false
    createModalOpen.value = true
  }

  function openCreateModalWithProtein() {
    openWithProtein.value = true
    createModalOpen.value = true
  }

  /**
   * 快捷入口的查询参数消费：
   * - `/projects/:projectId/targets?prepare=1` → 打开「结构准备」选择对话框；
   * - `/projects/:projectId/targets?create=with-protein` → 打开含首条蛋白的新建靶点弹窗。
   * 消费后从网址移除参数，取消后刷新不会反复弹出，页面入口仍可继续操作。
   */
  function consumeQueryKeys(keys: readonly string[]): boolean {
    const currentQuery = route.query ?? {}
    const hasTargetKey = keys.some(key => normalizeQueryText(currentQuery[key]) !== '')
    if (!hasTargetKey) {
      return false
    }
    const nextQuery: Record<string, unknown> = { ...currentQuery }
    for (const key of keys) {
      delete nextQuery[key]
    }
    void router.replace({
      path: route.path || `/projects/${projectId.value}/targets`,
      query: nextQuery as LocationQueryRaw
    })
    return true
  }

  /** 靶点已落库、蛋白可能还在保存：先刷新列表，取消后也能看到刚建的靶点。 */
  function handleTargetCreatedEarly() {
    void load()
  }

  async function handleTargetCreated(target: TargetSummary, protein?: ProteinDetail) {
    message.success(
      protein
        ? t('targets.list.createAndAddProteinSuccess')
        : t('targets.list.createSuccess')
    )
    await router.push({
      name: 'TargetDetail',
      params: { targetId: target.id },
      query: projectId.value ? { project_id: projectId.value } : undefined
    })
  }

  async function handleDelete(record: TargetSummary) {
    // 删除会连带蛋白、结构、口袋与残基（后端 delete_target_cascade），
    // 已经点过一次就不再放第二个请求进来：连点会把「删掉了」变成一个 404 报错。
    if (deletingId.value !== null) {
      return
    }
    deletingId.value = record.id
    try {
      await deleteTarget(record.id)
      message.success(t('targets.list.deleteSuccess', { name: record.name }))
      // 删掉当前页最后一条时要回退一页，否则用户看到的是「空表格 + 还有总数」
      if (targets.value.length === 1 && page.value > 1) {
        page.value -= 1
      }
      await load()
    } catch (cause) {
      message.error(resolveTargetErrorMessage(cause, t('targets.list.deleteFailed')))
    } finally {
      deletingId.value = null
    }
  }

  // 同一路由切换 projectId（侧边栏换项目）时组件不会重建，必须监听参数重拉。
  watch(
    projectId,
    () => {
      page.value = 1
      expandedKeys.value = []
      prepareDialogOpen.value = false
      importModalOpen.value = false
      recheckSequence += 1
      recheckTokens.clear()
      void load()
    },
    { immediate: true }
  )

  watch(
    () => [normalizeQueryText(route.query?.prepare), normalizeQueryText(route.query?.create)] as const,
    ([prepare, create]) => {
      if (prepare === '1') {
        if (consumeQueryKeys(['prepare'])) {
          prepareDialogOpen.value = true
        }
        return
      }
      if (create === 'with-protein') {
        if (consumeQueryKeys(['create'])) {
          openCreateModalWithProtein()
        }
      }
    },
    { immediate: true }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .targets-list-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;

    &:hover {
      color: @accent-color;
    }
  }

  .targets-total {
    margin: 0 0 @spacing-sm;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .targets-table {
    margin-top: @spacing-sm;
  }

  .target-name {
    color: @accent-color;
    font-weight: @font-weight-medium;
  }

  .muted {
    color: @text-tertiary;
  }

  .mono {
    font-family: @font-family-mono;
    font-size: @font-size-sm;
  }

  .targets-empty {
    padding: @spacing-xxl 0;
  }

  .targets-pagination {
    margin-top: @spacing-md;
    text-align: right;
  }
</style>
