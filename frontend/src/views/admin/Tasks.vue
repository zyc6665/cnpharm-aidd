<template>
  <div class="admin-tasks">
    <AppPageHeader :title="t('admin.tasks')" :subtitle="t('admin.tasksSubtitle')">
      <template #actions>
        <a-button @click="handleRefresh"> <ReloadOutlined /> {{ t('common.refresh') }} </a-button>
      </template>
    </AppPageHeader>

    <!-- 状态统计压成单行：点击数字即按对应状态筛选下方列表。 -->
    <div
      class="task-status-strip"
      data-testid="task-status-strip"
      role="group"
      :aria-label="t('admin.taskStatusFilter')"
    >
      <button
        v-for="card in statusCards"
        :key="card.key"
        type="button"
        class="task-status-chip"
        :class="{ 'is-active': isStatusActive(card.status) }"
        :aria-pressed="isStatusActive(card.status)"
        :data-status="card.key"
        @click="applyStatusFilter(card.status)"
      >
        <span class="task-status-chip__label">{{ card.label }}</span>
        <strong class="task-status-chip__value">{{ card.value }}</strong>
      </button>

      <a-dropdown trigger="click">
        <button
          type="button"
          class="task-status-chip task-status-chip--resource"
          :class="{ 'is-active': Boolean(filters.resource_wait_category) }"
          data-testid="task-resource-wait-chip"
          @click.stop
        >
          <span class="task-status-chip__label">{{ t('admin.resourceWaitTasks') }}</span>
          <strong class="task-status-chip__value">{{ resourceWaitStats?.total ?? 0 }}</strong>
          <DownOutlined />
        </button>
        <template #overlay>
          <a-menu class="resource-wait-menu" @click="applyResourceWaitFilter">
            <a-menu-item
              v-for="item in resourceWaitCards"
              :key="item.category"
              :class="{ 'is-selected': filters.resource_wait_category === item.category }"
            >
              <span>{{ item.label }}</span>
              <span class="resource-wait-count">{{ item.value }}</span>
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <span class="task-status-strip__hint">{{ t('admin.taskStatusFilterHint') }}</span>
    </div>

    <AppFilterBar>
      <a-form layout="inline">
        <a-form-item :label="t('admin.keyword')">
          <a-input
            v-model:value="filters.keyword"
            :placeholder="t('admin.searchTaskPlaceholder')"
            style="width: 220px"
            @pressEnter="handleSearch"
          />
        </a-form-item>
        <a-form-item :label="t('admin.tool')">
          <a-select
            v-model:value="filters.tool_id"
            :placeholder="t('common.all')"
            style="width: 180px"
            allowClear
            show-search
            :filter-option="false"
            :loading="toolOptionsLoading"
            @search="searchToolOptions"
          >
            <a-select-option v-for="tool in toolOptions" :key="tool.id" :value="tool.id">
              {{ tool.name }}
            </a-select-option>
          </a-select>
        </a-form-item>
        <a-form-item>
          <span v-if="filters.status" class="filter-state">
            {{ t('common.status') }}: {{ t(`tasks.status.${filters.status}`) }}
            <a-button type="link" size="small" @click="applyStatusFilter(undefined)">
              {{ t('common.clear') }}
            </a-button>
          </span>
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button type="primary" @click="handleSearch">
              <SearchOutlined /> {{ t('common.search') }}
            </a-button>
            <a-button @click="handleReset"> <ReloadOutlined /> {{ t('common.reset') }} </a-button>
          </a-space>
        </a-form-item>
      </a-form>
    </AppFilterBar>

    <a-card>
      <SkeletonList v-if="loading && tasks.length === 0" :count="6" />

      <AppInlineError
        v-else-if="loadError"
        data-testid="tasks-error"
        :title="t('admin.listStates.tasksLoadError')"
        :description="t('common.listStates.errorDescription')"
        :detail="loadErrorDetail"
      >
        <a-button size="small" @click="handleRefresh">{{ t('common.listStates.retry') }}</a-button>
      </AppInlineError>

      <AppEmptyState
        v-else-if="tasks.length === 0"
        :title="t('admin.listStates.tasksEmptyTitle')"
        :description="t('admin.listStates.tasksEmptyHint')"
      >
        <a-button type="primary" @click="handleRefresh">{{ t('common.refresh') }}</a-button>
      </AppEmptyState>

      <a-table
        v-else
        :scroll="tableScroll"
        :columns="columns"
        :data-source="tasks"
        :loading="loading"
        :pagination="pagination"
        row-key="id"
        @change="handleTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'task'">
            <div class="task-cell">
              <span class="name">{{ formatTaskTitle(record) }}</span>
              <span class="id">ID: {{ record.id }}</span>
              <span v-if="record.resource_wait" class="resource-wait-status">
                {{ resourceWaitLabel(record.resource_wait) }}
              </span>
            </div>
          </template>
          <template v-else-if="column.key === 'user'">
            <div class="user-cell">
              <span>{{ record.user_name || '-' }}</span>
              <span v-if="record.user_email" class="user-email">{{ record.user_email }}</span>
            </div>
          </template>
          <template v-else-if="column.key === 'status'">
            <a-tag :color="getStatusColor(record.status)">
              {{ t(`tasks.status.${record.status}`) }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'progress'">
            <a-progress
              :percent="record.progress || 0"
              size="small"
              :status="getProgressStatus(record.status)"
            />
          </template>
          <template v-else-if="column.key === 'created_at'">
            {{ formatDateTimeOrDash(record.created_at) }}
          </template>
          <template v-else-if="column.key === 'actions'">
            <a-space>
              <a-tooltip :title="t('tasks.viewDetail')">
                <a-button type="link" size="small" @click="handleViewDetail(record)">
                  <EyeOutlined />
                </a-button>
              </a-tooltip>
              <a-tooltip v-if="record.status === 'running'" :title="t('tasks.cancel')">
                <a-button type="link" size="small" danger @click="handleCancel(record)">
                  <StopOutlined />
                </a-button>
              </a-tooltip>
              <a-tooltip v-if="record.status === 'failure'" :title="t('tasks.retry')">
                <a-button type="link" size="small" @click="handleRetry(record)">
                  <RedoOutlined />
                </a-button>
              </a-tooltip>
              <a-tooltip :title="t('common.delete')">
                <a-button type="link" size="small" danger @click="handleDelete(record)">
                  <DeleteOutlined />
                </a-button>
              </a-tooltip>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <a-drawer v-model:open="showDetailDrawer" :title="t('tasks.detail')" width="600">
      <SkeletonCard v-if="detailLoading" />
      <template v-else-if="selectedTask">
        <a-descriptions :column="1" bordered>
          <a-descriptions-item :label="t('common.name')">
            {{ formatTaskTitle(selectedTask) }}
          </a-descriptions-item>
          <a-descriptions-item label="ID">
            {{ selectedTask.id }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('admin.tool')">
            {{ selectedTask.tool_name || '-' }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('admin.user')">
            {{ selectedTask.user_name || selectedTask.user_email || selectedTask.user_id || '-' }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('common.status')">
            <a-tag :color="getStatusColor(selectedTask.status)">
              {{ t(`tasks.status.${selectedTask.status}`) }}
            </a-tag>
          </a-descriptions-item>
          <a-descriptions-item :label="t('tasks.progress')">
            <a-progress :percent="selectedTask.progress || 0" />
          </a-descriptions-item>
          <a-descriptions-item
            v-if="selectedTask.resource_wait"
            :label="t('admin.resourceWaitReason')"
          >
            <a-alert type="info" show-icon>
              <template #message>{{ resourceWaitLabel(selectedTask.resource_wait) }}</template>
              <template #description>
                <div>{{ selectedTask.resource_wait.reason }}</div>
                <div v-if="selectedTask.resource_wait.next_attempt_at">
                  {{ t('tasks.resourceWait.nextAttempt', { time: formatDateTimeOrDash(selectedTask.resource_wait.next_attempt_at) }) }}
                </div>
              </template>
            </a-alert>
          </a-descriptions-item>
          <a-descriptions-item :label="t('tasks.createdAt')">
            {{ formatDateTimeOrDash(selectedTask.created_at) }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('tasks.startedAt')">
            {{ selectedTask.started_at ? formatDateTimeOrDash(selectedTask.started_at) : '-' }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('tasks.completedAt')">
            {{ selectedTask.completed_at ? formatDateTimeOrDash(selectedTask.completed_at) : '-' }}
          </a-descriptions-item>
        </a-descriptions>

        <a-divider>{{ t('tasks.inputParams') }}</a-divider>
        <AppRawJson
          :value="selectedTask.inputs?.params ?? {}"
          :title="t('tasks.inputParams')"
          test-id="admin-task-input-raw"
        />

        <template v-if="selectedTask.output_data">
          <a-divider>{{ t('tasks.result') }}</a-divider>
          <AppRawJson
            :value="selectedTask.output_data"
            :title="t('tasks.result')"
            test-id="admin-task-output-raw"
          />
        </template>

        <template v-if="selectedTask.error_message">
          <a-divider>{{ t('tasks.errorMessage') }}</a-divider>
          <a-alert type="error" :message="selectedTask.error_message" />
        </template>
      </template>
    </a-drawer>
  </div>
</template>

<script setup lang="ts">
  import { computed, onMounted, reactive, ref } from 'vue'
  import { useI18n } from 'vue-i18n'
  import {
    DeleteOutlined,
    DownOutlined,
    EyeOutlined,
    RedoOutlined,
    ReloadOutlined,
    SearchOutlined,
    StopOutlined
  } from '@ant-design/icons-vue'
  import { message, Modal } from 'ant-design-vue'
  import AppFilterBar from '@/components/common/AppFilterBar.vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppInlineError from '@/components/common/AppInlineError.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import SkeletonCard from '@/components/common/SkeletonCard.vue'
  import AppRawJson from '@/components/common/AppRawJson.vue'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import { useRemoteToolOptions } from '@/composables/useRemoteToolOptions'
  import {
    getTaskList,
    getTaskDetail,
    getResourceWaitStats,
    cancelTask,
    retryTask,
    deleteTask
  } from '@/api/tasks'
  import { getSystemStats } from '@/api/system'
  import type {
    SystemStats,
    Task,
    TaskResourceWaitStats,
    TaskResourceWaitStatus,
    TaskStatus
  } from '@/types/models'

  const { t } = useI18n()

  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const detailLoading = ref(false)
  const showDetailDrawer = ref(false)
  const selectedTask = ref<Task | null>(null)
  const tasks = ref<Task[]>([])
  const systemStats = ref<SystemStats | null>(null)
  const resourceWaitStats = ref<TaskResourceWaitStats | null>(null)
  const { fetchToolOptions, searchToolOptions, toolOptions, toolOptionsLoading } =
    useRemoteToolOptions()

  const filters = reactive({
    keyword: '',
    tool_id: undefined as string | undefined,
    status: undefined as TaskStatus | undefined,
    resource_wait_category: undefined as string | undefined
  })

  const pagination = reactive({
    current: 1,
    pageSize: 10,
    total: 0,
    showSizeChanger: true
  })

  // 宽表在表格内部滚动，右侧操作列固定；页面本身不出现横向滚动条。
  const tableScroll = { x: 1180 }

  const columns = computed(() => [
    { title: t('admin.taskInfo'), key: 'task', width: 220 },
    { title: t('admin.tool'), dataIndex: 'tool_name', key: 'tool_name', width: 160 },
    { title: t('admin.user'), key: 'user', width: 180 },
    { title: t('common.status'), key: 'status', width: 120 },
    { title: t('tasks.progress'), key: 'progress', width: 160 },
    { title: t('tasks.createdAt'), key: 'created_at', width: 180 },
    { title: t('common.actions'), key: 'actions', width: 160, fixed: 'right' as const }
  ])

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      pending: 'default',
      running: 'processing',
      success: 'success',
      failure: 'error',
      canceled: 'warning'
    }
    return colors[status] || 'default'
  }

  const getProgressStatus = (status: string) => {
    if (status === 'failure') return 'exception'
    if (status === 'success') return 'success'
    return 'active'
  }


  const formatTaskTitle = (task: Task) => {
    if (task.tool_name) {
      return `${task.tool_name} #${task.id.slice(0, 8)}`
    }
    return task.id
  }

  const resourceWaitLabel = (wait: TaskResourceWaitStatus) => {
    if (wait.category === 'quota') return t('admin.resourceWaitQuota')
    if (wait.category === 'worker_capacity') return t('admin.resourceWaitWorkerCapacity')
    if (wait.category === 'gpu') return t('admin.resourceWaitGpu')
    if (wait.category === 'scheduler') return t('admin.resourceWaitScheduler')
    if (wait.category === 'external_capacity') return t('admin.resourceWaitExternalCapacity')
    if (wait.category === 'resource') return t('admin.resourceWaitResource')
    return wait.reason
  }

  const statusCards = computed(() => [
    {
      key: 'all',
      label: t('admin.allTasks'),
      status: undefined as TaskStatus | undefined,
      value: systemStats.value?.total_tasks ?? 0
    },
    {
      key: 'running',
      label: t('tasks.status.running'),
      status: 'running' as TaskStatus,
      value: systemStats.value?.running_tasks ?? 0
    },
    {
      key: 'pending',
      label: t('tasks.status.pending'),
      status: 'pending' as TaskStatus,
      value: systemStats.value?.pending_tasks ?? 0
    },
    {
      key: 'failure',
      label: t('tasks.status.failure'),
      status: 'failure' as TaskStatus,
      value: systemStats.value?.failed_tasks ?? 0
    }
  ])

  const resourceWaitCards = computed(() => {
    const byCategory = resourceWaitStats.value?.by_category ?? {}
    return [
      { category: 'quota', label: t('admin.resourceWaitQuota'), value: byCategory.quota ?? 0 },
      {
        category: 'worker_capacity',
        label: t('admin.resourceWaitWorkerCapacity'),
        value: byCategory.worker_capacity ?? 0
      },
      { category: 'gpu', label: t('admin.resourceWaitGpu'), value: byCategory.gpu ?? 0 },
      { category: 'scheduler', label: t('admin.resourceWaitScheduler'), value: byCategory.scheduler ?? 0 },
      {
        category: 'external_capacity',
        label: t('admin.resourceWaitExternalCapacity'),
        value: byCategory.external_capacity ?? 0
      },
      { category: 'resource', label: t('admin.resourceWaitResource'), value: byCategory.resource ?? 0 }
    ]
  })

  const isStatusActive = (status?: TaskStatus) => filters.status === status

  /** 点击数字卡片：状态与列表使用同一筛选参数，卡片计数与列表口径一致。 */
  const applyStatusFilter = async (status?: TaskStatus) => {
    filters.status = status && filters.status === status ? undefined : status
    pagination.current = 1
    await fetchTasks()
  }

  const applyResourceWaitFilter = async (info: { key: string | number }) => {
    const category = String(info.key)
    filters.resource_wait_category =
      filters.resource_wait_category === category ? undefined : category
    pagination.current = 1
    await fetchTasks()
  }

  const fetchTaskStats = async () => {
    const [systemRes, resourceRes] = await Promise.all([
      getSystemStats(),
      getResourceWaitStats()
    ])
    systemStats.value = systemRes.data
    resourceWaitStats.value = resourceRes.data
  }

  const fetchTasks = async () => {
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    try {
      const res = await getTaskList({
        page: pagination.current,
        page_size: pagination.pageSize,
        keyword: filters.keyword || undefined,
        tool_id: filters.tool_id,
        status: filters.status,
        resource_wait_category: filters.resource_wait_category
      })
      tasks.value = res.data.items
      pagination.total = res.data.total
    } catch (error) {
      tasks.value = []
      pagination.total = 0
      loadError.value = true
      loadErrorDetail.value = error instanceof Error ? error.message : String(error)
    } finally {
      loading.value = false
    }
  }

  const handleRefresh = async () => {
    await Promise.allSettled([fetchTaskStats(), fetchTasks()])
    message.success(t('common.refreshSuccess'))
  }

  const handleSearch = async () => {
    pagination.current = 1
    await fetchTasks()
  }

  const handleReset = async () => {
    filters.keyword = ''
    filters.tool_id = undefined
    filters.status = undefined
    filters.resource_wait_category = undefined
    pagination.current = 1
    await fetchTasks()
  }

  const handleTableChange = async (pag: { current?: number; pageSize?: number }) => {
    pagination.current = pag.current || 1
    pagination.pageSize = pag.pageSize || 10
    await fetchTasks()
  }

  const handleViewDetail = async (record: Task) => {
    showDetailDrawer.value = true
    selectedTask.value = { ...record }
    detailLoading.value = true
    try {
      const res = await getTaskDetail(record.id)
      selectedTask.value = {
        ...record,
        ...res.data,
        user_name: record.user_name,
        user_email: record.user_email
      }
    } finally {
      detailLoading.value = false
    }
  }

  const handleCancel = (record: Task) => {
    Modal.confirm({
      title: t('tasks.cancelConfirm'),
      content: t('tasks.cancelConfirmContent'),
      onOk: async () => {
        await cancelTask(record.id)
        message.success(t('tasks.cancelSuccess'))
        await Promise.all([fetchTasks(), fetchTaskStats()])
        if (selectedTask.value?.id === record.id) {
          await handleViewDetail(record)
        }
      }
    })
  }

  const handleRetry = async (record: Task) => {
    await retryTask(record.id)
    message.success(t('tasks.retrySuccess'))
    await Promise.all([fetchTasks(), fetchTaskStats()])
    if (selectedTask.value?.id === record.id) {
      await handleViewDetail(record)
    }
  }

  const handleDelete = (record: Task) => {
    Modal.confirm({
      title: t('tasks.deleteConfirm'),
      content: t('tasks.deleteConfirmContent'),
      okType: 'danger',
      onOk: async () => {
        await deleteTask(record.id)
        message.success(t('tasks.deleteSuccess'))
        await Promise.all([fetchTasks(), fetchTaskStats()])
        if (selectedTask.value?.id === record.id) {
          showDetailDrawer.value = false
          selectedTask.value = null
        }
      }
    })
  }

  onMounted(async () => {
    await Promise.allSettled([fetchTaskStats(), fetchToolOptions(), fetchTasks()])
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .admin-tasks {
    .task-status-strip {
      display: flex;
      flex-wrap: nowrap;
      align-items: stretch;
      gap: @spacing-sm;
      margin-bottom: @spacing-lg;
      overflow-x: auto;
      padding-bottom: 2px;
    }

    .task-status-chip {
      display: inline-flex;
      flex: 0 0 auto;
      align-items: baseline;
      gap: @spacing-sm;
      padding: 8px 14px;
      border: 1px solid @border-color;
      border-radius: @border-radius-md;
      background: @bg-surface;
      color: @text-color-light-secondary;
      font-family: @font-family;
      cursor: pointer;
      transition: all @transition-fast;

      &:hover {
        border-color: @border-color-hover;
        background: @bg-hover;
      }

      &.is-active {
        border-color: @accent-color;
        background: @accent-color-light;
        color: @text-color-light-primary;
      }

      &__label {
        font-size: @font-size-sm;
        white-space: nowrap;
      }

      &__value {
        color: @text-color-light-primary;
        font-size: @font-size-xl;
        font-weight: @font-weight-semibold;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
      }
    }

    .task-status-chip--resource {
      gap: 6px;
    }

    .task-status-strip__hint {
      display: inline-flex;
      align-items: center;
      margin-left: auto;
      color: @text-color-light-tertiary;
      font-size: @font-size-xs;
      white-space: nowrap;
    }

    .resource-wait-count {
      margin-left: @spacing-md;
      color: @text-color-light-secondary;
      font-variant-numeric: tabular-nums;
    }

    :deep(.resource-wait-menu .ant-menu-item.is-selected) {
      color: @accent-color;
    }

    .filter-state {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      color: @text-color-light-secondary;
      font-size: @font-size-sm;
    }

    .task-cell,
    .user-cell {
      display: flex;
      flex-direction: column;
    }

    .name {
      font-weight: @font-weight-medium;
    }

    .id,
    .user-email {
      font-size: @font-size-sm;
      color: @text-color-light-secondary;
    }

    .recovery-status {
      color: @warning-color;
      font-size: @font-size-sm;
      font-weight: @font-weight-medium;
    }

    .resource-wait-status {
      color: @warning-color;
      font-size: @font-size-sm;
    }
  }
</style>
