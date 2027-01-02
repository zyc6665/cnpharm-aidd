<template>
  <div class="task-result-page" data-testid="task-result-page">
    <div class="container">
      <ProjectWorkspaceNav v-if="effectiveProjectId" :project-id="effectiveProjectId" />
      <SkeletonList v-if="loading && !task" :count="4" />
      <AppInlineError
        v-else-if="loadError"
        :title="t('tasks.resultPage.loadFailed')"
        :description="t('tasks.resultPage.loadFailedHint')"
      >
        <a-button size="small" @click="loadTask">{{ t('common.retry') }}</a-button>
      </AppInlineError>

      <template v-else-if="task">
        <div class="task-result-page__toolbar">
          <button
            type="button"
            class="task-result-page__back"
            data-testid="task-result-back-list"
            @click="goBackToList"
          >
            ← {{ taskListReturnLabel }}
          </button>
        </div>
        <StructureTaskResult
          v-if="isSuccess && kind === 'structure'"
          :task="task"
          :task-id="taskId"
        />
        <PocketTaskResult
          v-else-if="isSuccess && kind === 'pocket'"
          :task="task"
          :task-id="taskId"
        />
        <GenerationResults v-else-if="isSuccess && kind === 'generation'" />
        <PropertyPredictResult v-else-if="isSuccess && kind === 'predict'" />
        <ScreenResult v-else-if="isSuccess && kind === 'screening'" />
        <MdResult v-else-if="isSuccess && kind === 'md'" />
        <FreeEnergyResult v-else-if="isSuccess && kind === 'freeEnergy'" />
        <GenericTaskResult v-else-if="isSuccess" :task="task" :task-id="taskId" />

        <template v-else>
          <AppPageHeader :title="t('tasks.resultPage.title')" :subtitle="t('tasks.resultPage.subtitle')" />
          <TaskContextBar
            :task-id="taskId"
            :task="task"
            active="result"
            :fetch-task="false"
          />
          <a-card v-if="isActive" :bordered="false">
            <a-result status="info" :title="t('tasks.resultPage.running')" :sub-title="runningHint">
              <template #icon><LoadingOutlined spin /></template>
              <a-progress
                :percent="Math.round(task.progress ?? 0)"
                :status="getTaskProgressStatus(task.status)"
                :stroke-color="getTaskProgressColor(task.status)"
              />
              <p v-if="task.progress_message" class="task-result-page__progress-message">
                {{ task.progress_message }}
              </p>
            </a-result>
          </a-card>
          <a-result
            v-else
            status="error"
            :title="t('tasks.resultPage.failed')"
            :sub-title="task.error_message || t('tasks.resultPage.failedHint')"
          >
            <template #extra>
              <a-button @click="loadTask">{{ t('common.retry') }}</a-button>
              <a-button type="primary" @click="goDetail">{{ t('tasks.viewDetail') }}</a-button>
            </template>
          </a-result>
        </template>

        <!-- U21：版本级产物摘要（真源为 GET /results/{task_id} 的 outputs[]） -->
        <section
          v-if="!isActive"
          class="task-result-page__outputs"
          data-testid="task-result-outputs-section"
        >
          <TaskArtifactOutputs
            :task-id="taskId"
            :project-id="effectiveProjectId"
            :outputs="resultOutputs"
            :loading="outputsLoading"
            :load-error="outputsLoadError"
            :detail-path="detailPath"
          />
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, defineAsyncComponent, onMounted, onUnmounted, provide, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { useRoute, useRouter } from 'vue-router'
  import { LoadingOutlined } from '@ant-design/icons-vue'
  import AppInlineError from '@/components/common/AppInlineError.vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import TaskContextBar from '@/components/tasks/TaskContextBar.vue'
  import TaskArtifactOutputs from '@/components/artifacts/TaskArtifactOutputs.vue'
  import { getTaskDetail } from '@/api/tasks'
  import { getResult } from '@/api/results'
  import { getTaskProgressColor, getTaskProgressStatus } from '@/domain/tasks/status'
  import { resolveTaskResultKind } from '@/domain/tasks/result'
  import {
    buildTaskListReturnPath,
    isGlobalTaskListPath,
    pickTaskListFilterQuery,
    readHistoryBackPath
  } from '@/domain/artifacts/task-links'
  import type { Task } from '@/types/models'
  import type { ResultOutputArtifact } from '@/types/compounds'
  import ScreenResult from '@/views/screening/ScreenResult.vue'

  provide('taskResultHasParentBackNav', true)

  // 按结果类型加载，避免查看排名表时初始化其他结果页的三维渲染依赖。
  const StructureTaskResult = defineAsyncComponent(() => import('./StructureTaskResult.vue'))
  const PocketTaskResult = defineAsyncComponent(() => import('./PocketTaskResult.vue'))
  const GenericTaskResult = defineAsyncComponent(() => import('./GenericTaskResult.vue'))
  const GenerationResults = defineAsyncComponent(() => import('@/views/design/GenerationResults.vue'))
  const PropertyPredictResult = defineAsyncComponent(() => import('@/views/predict/PropertyPredictResult.vue'))
  const MdResult = defineAsyncComponent(() => import('@/views/md/MdResult.vue'))
  const FreeEnergyResult = defineAsyncComponent(() => import('@/views/md/FreeEnergyResult.vue'))

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const taskId = computed(() => String(route.params.id ?? ''))
  const task = ref<Task | null>(null)
  const effectiveProjectId = computed(() => {
    const fromParam = typeof route.params?.projectId === 'string' ? route.params.projectId : ''
    return fromParam || task.value?.project_id || ''
  })
  const loading = ref(false)
  const loadError = ref(false)
  const kind = computed(() =>
    resolveTaskResultKind(task.value?.tool_slug ?? task.value?.tool?.slug)
  )
  const isActive = computed(
    () => task.value?.status === 'pending' || task.value?.status === 'queued' || task.value?.status === 'running'
  )
  const isSuccess = computed(() => task.value?.status === 'success')
  const runningHint = computed(() => t('tasks.resultPage.runningHint'))

  // U21：版本级产物摘要真源为 GET /results/{task_id} 的 outputs[]。
  const resultOutputs = ref<ResultOutputArtifact[]>([])
  const outputsLoading = ref(false)
  const outputsLoadError = ref(false)
  let outputsLoadSeq = 0
  let outputsLoadedKey: string | null = null

  const detailPath = computed(() => {
    const pid = effectiveProjectId.value
    return pid
      ? `/projects/${encodeURIComponent(pid)}/tasks/${encodeURIComponent(taskId.value)}`
      : `/tasks/${encodeURIComponent(taskId.value)}`
  })

  const taskListReturnPath = computed(() => {
    const pid = effectiveProjectId.value
    return buildTaskListReturnPath({
      query: (route.query ?? {}) as Record<string, unknown>,
      fallbackPath: pid ? `/projects/${encodeURIComponent(pid)}/tasks` : '/tasks',
      historyBack: readHistoryBackPath()
    })
  })
  const taskListReturnLabel = computed(() => {
    if (isGlobalTaskListPath(taskListReturnPath.value)) {
      return t('tasks.taskWorkspace.backToAllTasks')
    }
    if (effectiveProjectId.value) {
      return t('tasks.taskWorkspace.backToProjectTasks')
    }
    return t('tasks.taskOutputs.backToList')
  })

  async function loadOutputs(targetTaskId: string, statusKey = ''): Promise<void> {
    if (!targetTaskId) return
    const key = `${targetTaskId}:${statusKey}`
    if (outputsLoadedKey === key) return
    outputsLoadedKey = key
    const seq = ++outputsLoadSeq
    outputsLoading.value = true
    outputsLoadError.value = false
    try {
      const response = await getResult(targetTaskId)
      if (seq !== outputsLoadSeq || taskId.value !== targetTaskId) return
      resultOutputs.value = Array.isArray(response.data?.outputs) ? response.data.outputs : []
    } catch {
      if (seq !== outputsLoadSeq || taskId.value !== targetTaskId) return
      outputsLoadError.value = true
      resultOutputs.value = []
    } finally {
      if (seq === outputsLoadSeq) outputsLoading.value = false
    }
  }

  function goBackToList(): void {
    void router.push(taskListReturnPath.value)
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null
  let loadSeq = 0

  function stopPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  function syncPolling(): void {
    if (isActive.value && !pollTimer) {
      pollTimer = setInterval(() => void loadTask(true), 3000)
    } else if (!isActive.value) {
      stopPolling()
    }
  }

  async function loadTask(silent = false): Promise<void> {
    const targetId = taskId.value
    if (!targetId) return
    const seq = ++loadSeq
    if (!silent) loading.value = true
    loadError.value = false
    try {
      const response = await getTaskDetail(targetId, { silent: true })
      if (seq !== loadSeq || taskId.value !== targetId) return
      task.value = response.data
      if (
        response.data?.project_id &&
        !route.params?.projectId &&
        typeof router.replace === 'function'
      ) {
        const preserved = pickTaskListFilterQuery((route.query ?? {}) as Record<string, unknown>)
        const path = `/projects/${encodeURIComponent(response.data.project_id)}/tasks/${encodeURIComponent(targetId)}/result`
        void router.replace(
          Object.keys(preserved).length ? { path, query: preserved } : path
        )
      }
      // 任务到达终态后读取版本级产物摘要（运行中不请求，避免无谓 404）。
      const status = String(response.data?.status ?? '')
      if (status && !['pending', 'queued', 'running'].includes(status)) {
        void loadOutputs(targetId, status)
      }
      syncPolling()
    } catch {
      if (seq === loadSeq && taskId.value === targetId && !task.value) loadError.value = true
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  function goDetail(): void {
    const preserved = pickTaskListFilterQuery((route.query ?? {}) as Record<string, unknown>)
    if (!preserved.from) preserved.from = taskListReturnPath.value
    void router.push({ path: detailPath.value, query: preserved })
  }

  watch(isActive, syncPolling)
  watch(taskId, (nextId, prevId) => {
    if (!nextId || nextId === prevId) return
    stopPolling()
    task.value = null
    loadError.value = false
    resultOutputs.value = []
    outputsLoadedKey = null
    outputsLoadError.value = false
    void loadTask()
  })
  onMounted(() => void loadTask())
  onUnmounted(stopPolling)
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .task-result-page {
    > .container {
      max-width: @page-max-width;

      :deep(.results-page) {
        padding-left: 0;
        padding-right: 0;
      }
    }

    &__progress-message {
      margin-top: @spacing-md;
      color: @text-secondary;
    }

    &__toolbar {
      display: flex;
      justify-content: flex-start;
      margin-bottom: @spacing-sm;
    }

    &__back {
      padding: 4px 10px;
      border: 1px solid @border-color;
      border-radius: @border-radius-sm;
      background: @bg-surface;
      color: @accent-color;
      font-size: @font-size-xs;
      cursor: pointer;
    }

    &__outputs {
      margin-top: @spacing-lg;
      padding: @spacing-md;
      border: 1px solid @border-color;
      border-radius: @border-radius-md;
      background: @bg-elevated;
    }
  }
</style>
