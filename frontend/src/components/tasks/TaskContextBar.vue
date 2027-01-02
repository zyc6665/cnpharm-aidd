<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { getTaskDetail } from '@/api/tasks'
import {
  buildTaskListReturnPath,
  isGlobalTaskListPath,
  pickTaskListFilterQuery,
  readHistoryBackPath
} from '@/domain/artifacts/task-links'
import { resolveTaskResultPath } from '@/domain/design/runs'
import { getTaskStatusColor, getTaskStatusTextKey, normalizeTaskStatus } from '@/domain/tasks/status'
import type { Task } from '@/types/models'

const props = withDefaults(
  defineProps<{
    taskId: string
    active: 'detail' | 'result'
    /** 任务详情页已经有任务数据时直接传入，避免重复请求。 */
    task?: Task | null
    /** 结果页知道自己所在的路径时直接传入；不传则按 tool_slug 推导。 */
    resultPath?: string | null
    /** 是否展示「运行结果」入口；不传则按是否有专属结果页自动判断。 */
    showResult?: boolean
    /** 结果页展示任务名/状态/ID；详情页已有状态卡，可只保留视图切换。 */
    showMeta?: boolean
    /** 详情页由父页面负责取数时关掉内部请求。 */
    fetchTask?: boolean
  }>(),
  {
    task: null,
    resultPath: undefined,
    showResult: undefined,
    showMeta: true,
    fetchTask: true
  }
)

const { t } = useI18n()
const router = useRouter()
const hasParentBackNav = inject<boolean>('taskResultHasParentBackNav', false)
const loadedTask = ref<Task | null>(null)
const shortTaskId = computed(() => (props.taskId.length > 12 ? `#${props.taskId.slice(0, 8)}` : props.taskId))

const taskRecord = computed(() => props.task ?? loadedTask.value)
const currentRoute = computed(() => router?.currentRoute?.value)
const routeProjectId = computed(() => {
  const raw = currentRoute.value?.params?.projectId
  return typeof raw === 'string' && raw ? raw : undefined
})
const routeQuery = computed(() => (currentRoute.value?.query ?? {}) as Record<string, unknown>)
const resolvedProjectId = computed(() => taskRecord.value?.project_id ?? routeProjectId.value)
const fallbackTaskListPath = computed(() =>
  resolvedProjectId.value
    ? `/projects/${encodeURIComponent(resolvedProjectId.value)}/tasks`
    : '/tasks'
)
const taskListReturnPath = computed(() =>
  buildTaskListReturnPath({
    query: routeQuery.value,
    fallbackPath: fallbackTaskListPath.value,
    historyBack: readHistoryBackPath()
  })
)
const returningToGlobalList = computed(() => isGlobalTaskListPath(taskListReturnPath.value))
const backLabelKey = computed(() => {
  if (returningToGlobalList.value) return 'tasks.taskWorkspace.backToAllTasks'
  if (resolvedProjectId.value) return 'tasks.taskWorkspace.backToProjectTasks'
  return 'tasks.taskWorkspace.backToCenter'
})
const taskSlug = computed(() => taskRecord.value?.tool_slug ?? taskRecord.value?.tool?.slug)
const resolvedResultPath = computed(() =>
  props.resultPath !== undefined
    ? props.resultPath
    : resolveTaskResultPath(taskSlug.value, props.taskId, resolvedProjectId.value)
)
const canShowResult = computed(() => props.showResult ?? Boolean(resolvedResultPath.value))
const status = computed(() => normalizeTaskStatus(taskRecord.value?.status))
const taskTitle = computed(
  () => taskRecord.value?.name || taskRecord.value?.tool?.name || t('tasks.taskDetail')
)

watch(
  () => [props.taskId, props.fetchTask] as const,
  async ([id, fetchTask]) => {
    if (!id || !fetchTask || props.task) return
    try {
      const response = await getTaskDetail(id, { silent: true })
      loadedTask.value = response.data
    } catch {
      // 上下文条只是辅助导航；任务接口失败时仍保留任务 ID 与返回入口。
    }
  },
  { immediate: true }
)

function buildPreservedNavigationQuery(): Record<string, string | string[]> {
  const preserved = pickTaskListFilterQuery(routeQuery.value)
  if (!preserved.from && taskListReturnPath.value !== fallbackTaskListPath.value) {
    preserved.from = taskListReturnPath.value
  }
  return preserved
}

function goDetail(): void {
  if (props.active !== 'detail') {
    const pid = resolvedProjectId.value
    const path = pid
      ? `/projects/${encodeURIComponent(pid)}/tasks/${encodeURIComponent(props.taskId)}`
      : `/tasks/${props.taskId}`
    const preserved = buildPreservedNavigationQuery()
    void router.push(Object.keys(preserved).length ? { path, query: preserved } : path)
  }
}

function goResult(): void {
  const target = resolvedResultPath.value
  if (target && props.active !== 'result') {
    const preserved = buildPreservedNavigationQuery()
    if (Object.keys(preserved).length) {
      const [path, existingQuery] = target.split('?', 2)
      const query: Record<string, string | string[]> = {}
      if (existingQuery) {
        const search = new URLSearchParams(existingQuery)
        for (const [key, value] of search.entries()) {
          query[key] = value
        }
      }
      Object.assign(query, preserved)
      void router.push({ path, query })
      return
    }
    void router.push(target)
  }
}
</script>

<template>
  <div class="task-context-bar" :class="{ 'task-context-bar--compact': !showMeta }" data-testid="task-context-bar">
    <div v-if="showMeta" class="task-context-bar__meta">
      <router-link
        v-if="taskRecord?.project_id"
        class="task-context-bar__back"
        :to="`/projects/${taskRecord.project_id}`"
        data-testid="task-context-project"
      >
        <span aria-hidden="true">←</span>
        {{ t('tasks.taskWorkspace.backToProject') }}
      </router-link>
      <router-link
        v-if="!hasParentBackNav"
        class="task-context-bar__back"
        :to="taskListReturnPath"
        data-testid="task-context-back"
      >
        <span aria-hidden="true">←</span>
        {{ t(backLabelKey) }}
      </router-link>
      <router-link
        v-if="resolvedProjectId && !returningToGlobalList"
        class="task-context-bar__back"
        to="/tasks"
        data-testid="task-context-all-tasks"
      >
        {{ t('tasks.taskWorkspace.viewAllTasks') }}
      </router-link>
      <span class="task-context-bar__title">{{ taskTitle }}</span>
      <a-tag v-if="taskRecord" :color="getTaskStatusColor(status)">
        {{ t(getTaskStatusTextKey(status)) }}
      </a-tag>
      <span class="task-context-bar__id" :title="`ID: ${taskId}`">{{ shortTaskId }}</span>
    </div>

    <div class="task-context-bar__views" role="group" :aria-label="t('tasks.taskWorkspace.views')">
      <a-button
        size="small"
        :type="active === 'detail' ? 'primary' : 'default'"
        data-testid="task-context-detail"
        @click="goDetail"
      >
        {{ t('tasks.taskWorkspace.detail') }}
      </a-button>
      <a-button
        v-if="canShowResult"
        size="small"
        :type="active === 'result' ? 'primary' : 'default'"
        data-testid="task-context-result"
        @click="goResult"
      >
        {{ t('tasks.taskWorkspace.result') }}
      </a-button>
    </div>
  </div>
</template>

<style scoped lang="less">
.task-context-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @spacing-md;
  flex-wrap: wrap;
  margin-bottom: @spacing-lg;
  padding: @spacing-sm @spacing-md;
  background: @bg-surface;
  border: 1px solid @border-color;
  border-radius: @border-radius-base;

  &--compact {
    justify-content: flex-end;
  }

  &__meta {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    min-width: 0;
    flex-wrap: wrap;
  }

  &__back {
    color: @text-secondary;
    white-space: nowrap;

    &:hover {
      color: @accent-color;
    }
  }

  &__title {
    font-weight: @font-weight-medium;
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__id {
    color: @text-tertiary;
    font-size: @font-size-sm;
    font-family: @font-family-mono;
  }

  &__views {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    margin-left: auto;
  }
}

@media (max-width: @screen-md) {
  .task-context-bar {
    align-items: flex-start;
    flex-direction: column;

    &__views {
      margin-left: 0;
    }
  }
}
</style>
