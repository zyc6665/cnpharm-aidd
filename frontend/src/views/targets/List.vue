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
      @create-target="openPreparedCreateTarget"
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
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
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
  import { useTargetCreateEntry } from '@/composables/useTargetCreateEntry'
  import { useTargetListData } from '@/composables/useTargetListData'
  import { useTargetListPreparation } from '@/composables/useTargetListPreparation'
  import { buildProjectFlowViewTabs } from '@/domain/projects'
  import { buildTargetDetailPath } from '@/domain/targets/project-attribution'
  import {
    formatOptionalText,
    formatTargetDateTime,
    formatTargetType,
    resolveTargetErrorMessage
  } from '@/domain/targets'
  import type { TargetSummary } from '@/types/targets'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const projectId = computed(() => String(route.params.projectId || ''))
  const flowViewTabs = computed(() => buildProjectFlowViewTabs(projectId.value))
  const {
    targets,
    total,
    page,
    pageSize,
    loading,
    loadError,
    loadErrorDetail,
    load,
    handlePageChange
  } = useTargetListData(projectId)

  const deletingId = ref<string | null>(null)

  const {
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
  } = useTargetListPreparation(projectId, { reload: () => load() })

  const {
    createModalOpen,
    openWithProtein,
    openCreateModal,
    openCreateModalWithProtein,
    handleTargetCreatedEarly,
    handleTargetCreated,
    openPreparedCreateTarget
  } = useTargetCreateEntry({
    projectId,
    reload: () => load(),
    onPrepareShortcut: () => {
      prepareDialogOpen.value = true
    }
  })

  const columns = computed(() => [
    { title: t('targets.list.name'), key: 'name' },
    { title: t('targets.list.type'), key: 'targetType', width: 120 },
    { title: t('targets.list.uniprot'), key: 'uniprot', width: 160 },
    { title: t('targets.list.gene'), key: 'gene', width: 140 },
    { title: t('targets.createdAt'), key: 'createdAt', width: 190 },
    { title: t('targets.actions'), key: 'actions', width: 210 }
  ])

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
