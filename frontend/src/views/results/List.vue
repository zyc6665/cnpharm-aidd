<template>
  <main class="results-list-page">
    <router-link :to="`/projects/${projectId}`" class="back-link">
      {{ t('compounds.backToProject') }}
    </router-link>
    <ProjectWorkspaceNav :project-id="projectId" />
    <ProjectViewSwitcher :items="dataViewTabs" active="results" />

    <AppPageHeader :title="t('results.title')" :subtitle="t('results.subtitle')">
      <template #actions>
        <a-button :loading="loading" data-testid="results-refresh" @click="loadResults">
          {{ t('common.refresh') }}
        </a-button>
      </template>
    </AppPageHeader>

    <div class="results-toolbar">
      <a-select
        v-model:value="statusFilter"
        class="status-filter"
        allow-clear
        :placeholder="t('results.columns.status')"
        :options="statusOptions"
        data-testid="results-status-filter"
        @change="handleFilterChange"
      />
      <span class="results-total" data-testid="results-total">
        {{ t('common.totalItems', { total }) }}
      </span>
    </div>

    <SkeletonList v-if="loading && sortedResults.length === 0" :count="5" />

    <AppInlineError
      v-else-if="loadError"
      class="results-alert"
      data-testid="results-error"
      :title="t('results.errors.loadResults')"
      :description="t('common.listStates.errorDescription')"
    >
      <a-button size="small" @click="loadResults">{{ t('common.listStates.retry') }}</a-button>
    </AppInlineError>

    <AppEmptyState
      v-else-if="sortedResults.length === 0"
      :title="t('results.empty')"
      :description="t('results.emptyHint')"
    >
      <a-button v-if="statusFilter" @click="clearStatusFilter">
        {{ t('results.clearFilter') }}
      </a-button>
      <a-button v-else type="primary" @click="router.push('/tools')">
        {{ t('results.goTools') }}
      </a-button>
    </AppEmptyState>

    <a-table
      :scroll="{ x: 'max-content' }"
      v-else
      :columns="columns"
      :data-source="sortedResults"
      :pagination="false"
      :locale="{ emptyText: t('results.empty') }"
      row-key="task_id"
      size="middle"
      :custom-row="handleRow"
      data-testid="results-table"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          <router-link :to="resultPath(record)" class="result-link">
            {{ record.name || record.task_id }}
          </router-link>
          <span class="result-source mono-cell" :title="record.task_id">
            {{ t('results.sourceTask') }}: #{{ record.task_id.slice(0, 8) }}
          </span>
        </template>
        <template v-else-if="column.key === 'type'">
          {{ record.tool_name || record.domain || '-' }}
        </template>
        <template v-else-if="column.key === 'availability'">
          <span v-if="availabilityLoading[record.task_id]" class="availability-pending">
            {{ t('results.availability.checking') }}
          </span>
          <a-tag
            v-else-if="availabilityState(record.task_id)"
            :color="availabilityColor(record.task_id)"
            :title="availabilityHint(record.task_id)"
            data-testid="results-availability-tag"
          >
            {{ availabilityLabel(record.task_id) }}
          </a-tag>
          <span v-else class="availability-unknown" :title="t('results.availability.unknownHint')">-</span>
        </template>
        <template v-else-if="column.key === 'status'">
          <a-tag :color="statusColor(record.status)">
            {{ t(`tasks.status.${record.status}`) }}
          </a-tag>
        </template>
        <template v-else-if="column.key === 'finished_at'">
          {{ formatDateTimeOrDash(record.finished_at) }}
        </template>
        <template v-else-if="column.key === 'submitted_by'">
          {{ record.submitted_by || '-' }}
        </template>
        <template v-else-if="column.key === 'execution_time_sec'">
          {{ formatExecutionSeconds(record.execution_time_sec) }}
        </template>
        <template v-else-if="column.key === 'actions'">
          <router-link :to="resultPath(record)" class="result-action" data-testid="results-open-detail">
            {{ t('results.openDetail') }}
          </router-link>
        </template>
      </template>
    </a-table>

    <div v-if="results.length" class="results-pagination" data-testid="results-load-more-area">
    <AppInlineError
      v-if="loadMoreError"
      class="results-load-more-error"
      :title="t('results.loadMoreFailed')"
    >
      <a-button size="small" @click="loadMoreResults">{{ t('tasks.retry') }}</a-button>
    </AppInlineError>

      <a-button
        v-if="hasMore"
        :loading="loadingMore"
        data-testid="results-load-more"
        @click="loadMoreResults"
      >
        {{ t('common.loadMore') }}
      </a-button>
      <span v-else data-testid="results-all-loaded">{{ t('common.allLoaded') }}</span>
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppInlineError from '@/components/common/AppInlineError.vue'
  import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import { getResult, listProjectResults } from '@/api/results'
  import { buildProjectDataViewTabs } from '@/domain/projects'
  import {
    RESULT_STATUSES,
    buildResultDetailPath,
    classifyResultAvailability,
    formatExecutionSeconds,
    readResultListQuery,
    resultAvailabilityColor,
    resultAvailabilityHintKey,
    resultAvailabilityLabelKey,
    sortResultsByFinishedDesc,
    type ResultArtifactAvailability
  } from '@/domain/results'
  import { mergeCursorPage } from '@/utils/pagination'
  import type { ProjectResultSummary } from '@/types/compounds'
  import type { TaskStatus } from '@/types/models'

  interface StatusOption {
    label: string
    value: TaskStatus
  }

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const projectId = computed(() => String(route.params.projectId || ''))
  const dataViewTabs = computed(() => buildProjectDataViewTabs(projectId.value))
  const pageSize = 20

  const loading = ref(false)
  const loadingMore = ref(false)
  const loadError = ref(false)
  // 与首屏错误分开：加载更多失败不能把已加载的结果整页替换掉
  const loadMoreError = ref(false)
  const results = ref<ProjectResultSummary[]>([])
  const total = ref(0)
  const nextCursor = ref<string | null>(null)
  const hasMore = ref(false)
  const statusFilter = ref<TaskStatus | undefined>(undefined)

  /**
   * 逐行产物可用性：列表摘要（`ProjectResultSummary`）没有产物流，只有详情
   * `GET /results/{task_id}` 能给出 `outputs[]` / `output_data`。这里按行补齐，
   * 判定逻辑全部在 `domain/results/availability.ts`，不按状态/工具名猜测。
   * 未检测或检测失败记为 `null`（显示 `-`），绝不冒充「仅有记录」。
   */
  const ENRICH_CONCURRENCY = 4
  const availability = ref<Record<string, ResultArtifactAvailability | null>>({})
  const availabilityLoading = ref<Record<string, boolean>>({})
  let enrichGeneration = 0

  const sortedResults = computed(() => sortResultsByFinishedDesc(results.value))

  /** 当前列表筛选（白名单），随行链接带到详情页，返回时恢复同一口径。 */
  const listQuery = computed(() => readResultListQuery(route.query))

  const statusOptions = computed<StatusOption[]>(() =>
    RESULT_STATUSES.map(status => ({ label: t(`tasks.status.${status}`), value: status }))
  )

  const columns = computed(() => [
    { title: t('results.columns.name'), key: 'name', width: 240 },
    { title: t('results.columns.type'), key: 'type', width: 150 },
    { title: t('results.columns.availability'), key: 'availability', width: 92 },
    { title: t('results.columns.status'), key: 'status', width: 84 },
    { title: t('results.columns.finishedAt'), key: 'finished_at', width: 148 },
    { title: t('results.columns.submittedBy'), key: 'submitted_by', width: 96 },
    { title: t('results.columns.executionTime'), key: 'execution_time_sec', width: 82 },
    { title: t('results.columns.actions'), key: 'actions', width: 92 }
  ])

  function statusColor(status: TaskStatus): string {
    if (status === 'success') return 'green'
    if (status === 'failure') return 'red'
    return 'default'
  }

  /** 标题链接、行点击、主操作共用同一条路径：项目内 + 保留当前筛选。 */
  function resultPath(record: ProjectResultSummary): string {
    const query = { ...listQuery.value }
    if (statusFilter.value) {
      query.status = statusFilter.value
    } else {
      delete query.status
    }
    return buildResultDetailPath(projectId.value, record.task_id, query)
  }

  function availabilityState(taskId: string): ResultArtifactAvailability | null {
    return availability.value[taskId] ?? null
  }

  function availabilityLabel(taskId: string): string {
    const state = availabilityState(taskId)
    return state ? t(resultAvailabilityLabelKey(state)) : ''
  }

  function availabilityHint(taskId: string): string {
    const state = availabilityState(taskId)
    return state ? t(resultAvailabilityHintKey(state)) : ''
  }

  function availabilityColor(taskId: string): string {
    const state = availabilityState(taskId)
    return state ? resultAvailabilityColor(state) : 'default'
  }

  /**
   * 逐行补齐产物可用性。限制 4 个并发，避免一屏 20 行同时打详情接口；
   * generation 用于丢弃切换筛选后返回的过期结果。
   */
  async function enrichAvailability(items: readonly ProjectResultSummary[]): Promise<void> {
    const generation = ++enrichGeneration
    const pending = Array.from(new Set(items.map(item => item.task_id))).filter(
      taskId => !(taskId in availability.value)
    )
    if (pending.length === 0) return

    let cursor = 0
    const worker = async (): Promise<void> => {
      while (cursor < pending.length) {
        const taskId = pending[cursor]
        cursor += 1
        if (!taskId || generation !== enrichGeneration) return
        if (taskId in availability.value) continue

        availabilityLoading.value = { ...availabilityLoading.value, [taskId]: true }
        try {
          const response = await getResult(taskId)
          if (generation === enrichGeneration) {
            availability.value = {
              ...availability.value,
              [taskId]: classifyResultAvailability(response.data)
            }
          }
        } catch {
          // 详情拉不到≠没有产物：记为未知，页面显示占位。
          if (generation === enrichGeneration) {
            availability.value = { ...availability.value, [taskId]: null }
          }
        } finally {
          if (generation === enrichGeneration) {
            const nextLoading = { ...availabilityLoading.value }
            delete nextLoading[taskId]
            availabilityLoading.value = nextLoading
          }
        }
      }
    }

    const workerCount = Math.min(ENRICH_CONCURRENCY, pending.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
  }

  function handleRow(record: ProjectResultSummary): { onClick: () => void } {
    return {
      onClick: () => {
        void router.push(resultPath(record))
      }
    }
  }

  /** 状态筛选与 URL 同步：刷新、后退、从详情返回都能恢复同一筛选口径。 */
  function syncStatusQuery(): void {
    const query = { ...route.query }
    if (statusFilter.value) {
      query.status = statusFilter.value
    } else {
      delete query.status
    }
    if (typeof router.replace === 'function') {
      void router.replace({ query })
    }
  }

  function handleFilterChange(): void {
    // 切换筛选必须重置游标与已加载列表，避免把不同筛选结果拼在一起。
    nextCursor.value = null
    hasMore.value = false
    results.value = []
    total.value = 0
    syncStatusQuery()
    void loadResults()
  }

  /** 空状态里的「清除筛选」：清掉状态过滤后按全量重新加载。 */
  function clearStatusFilter(): void {
    statusFilter.value = undefined
    handleFilterChange()
  }

  /** 首屏仍走原 offset 请求（兼容），并从响应里接出游标。 */
  async function loadResults(): Promise<void> {
    if (!projectId.value) return

    loading.value = true
    loadError.value = false
    try {
      const response = await listProjectResults(projectId.value, {
        page: 1,
        page_size: pageSize,
        ...(statusFilter.value ? { status: statusFilter.value } : {})
      })
      const state = mergeCursorPage(
        { items: [], nextCursor: null, hasMore: false },
        response.data,
        item => item.task_id
      )
      results.value = state.items
      nextCursor.value = state.nextCursor
      hasMore.value = state.hasMore
      total.value = response.data.total ?? state.items.length
      void enrichAvailability(state.items)
    } catch {
      loadError.value = true
      results.value = []
      total.value = 0
      nextCursor.value = null
      hasMore.value = false
    } finally {
      loading.value = false
    }
  }

  /** 加载更多：带 cursor 请求并去重追加，nextCursor=null 时到底。 */
  async function loadMoreResults(): Promise<void> {
    if (!projectId.value || !hasMore.value || loadingMore.value || !nextCursor.value) return

    loadingMore.value = true
    try {
      loadMoreError.value = false
      const response = await listProjectResults(projectId.value, {
        page_size: pageSize,
        cursor: nextCursor.value,
        ...(statusFilter.value ? { status: statusFilter.value } : {})
      })
      const state = mergeCursorPage(
        { items: results.value, nextCursor: nextCursor.value, hasMore: hasMore.value },
        response.data,
        item => item.task_id,
        { append: true }
      )
      results.value = state.items
      nextCursor.value = state.nextCursor
      hasMore.value = state.hasMore
      void enrichAvailability(state.items)
    } catch {
      loadMoreError.value = true
    } finally {
      loadingMore.value = false
    }
  }

  onMounted(() => {
    const initialStatus = listQuery.value.status
    if (initialStatus && (RESULT_STATUSES as readonly string[]).includes(initialStatus)) {
      statusFilter.value = initialStatus as TaskStatus
    }
    void loadResults()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .results-list-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .results-alert {
    margin-bottom: @spacing-md;
  }

  .results-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-md;
    margin-bottom: @spacing-md;
  }

  .status-filter {
    width: 200px;
  }

  .results-total {
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .results-pagination {
    display: flex;
    justify-content: flex-end;
    margin-top: @spacing-md;
  }

  .result-link {
    color: @primary-color;
  }

  .result-source {
    display: block;
    margin-top: 2px;
    color: @text-tertiary;
    font-size: @font-size-xs;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .result-action {
    color: @primary-color;
    white-space: nowrap;
  }

  .availability-pending,
  .availability-unknown {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
</style>
