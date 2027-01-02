<template>
  <div class="task-result-detail" data-testid="structure-task-result">
    <AppPageHeader
      :title="t('tasks.resultPage.structureTitle')"
      :subtitle="t('tasks.resultPage.structureSubtitle')"
    >
      <template v-if="projectId" #actions>
        <a-space wrap>
          <a-button
            type="primary"
            data-testid="structure-result-go-pockets"
            @click="goPocketPrediction"
          >
            {{ t('tasks.resultPage.nextPocketPrediction') }}
          </a-button>
          <a-button
            v-if="structureId"
            data-testid="structure-result-go-structure-detail"
            @click="goStructureDetail"
          >
            {{ t('tasks.resultPage.viewStructureDetail') }}
          </a-button>
          <a-button
            v-else
            data-testid="structure-result-go-targets"
            @click="goProjectTargets"
          >
            {{ t('tasks.resultPage.goTargets') }}
          </a-button>
          <a-button
            data-testid="structure-result-go-generation"
            @click="goMoleculeGeneration"
          >
            {{ t('tasks.resultPage.nextMoleculeGeneration') }}
          </a-button>
          <a-button
            data-testid="structure-result-go-screening"
            @click="goVirtualScreening"
          >
            {{ t('tasks.resultPage.nextVirtualScreening') }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>
    <TaskContextBar
      :task-id="taskId"
      :task="task"
      active="result"
      :fetch-task="false"
    />

    <a-row :gutter="16" class="task-result-detail__stats">
      <a-col :xs="24" :sm="12" :lg="6">
        <a-card :bordered="false">
          <a-statistic :title="t('tasks.resultPage.duration')" :value="duration" suffix="s" />
        </a-card>
      </a-col>
      <a-col :xs="24" :sm="12" :lg="6">
        <a-card :bordered="false">
          <a-statistic :title="t('tasks.resultPage.fileCount')" :value="fileCount" />
        </a-card>
      </a-col>
      <a-col :xs="24" :sm="12" :lg="6">
        <a-card :bordered="false">
          <a-statistic :title="t('tasks.resultPage.artifactCount')" :value="artifactCount" />
        </a-card>
      </a-col>
      <a-col :xs="24" :sm="12" :lg="6">
        <a-card :bordered="false">
          <a-statistic :title="t('tasks.resultPage.model')" :value="modelName" />
        </a-card>
      </a-col>
    </a-row>

    <ResultVisualizationPanel v-if="hasOutput" :task="task" />
    <TaskOutputSummary v-if="hasOutput" :task="task" />
    <AppEmptyState v-else :title="t('tasks.resultPage.noOutput')" />
  </div>
  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { useRouter } from 'vue-router'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ResultVisualizationPanel from '@/components/tasks/ResultVisualizationPanel.vue'
  import TaskContextBar from '@/components/tasks/TaskContextBar.vue'
  import TaskOutputSummary from '@/components/tasks/TaskOutputSummary.vue'
  import { getTaskResultArtifacts, getTaskResultMetrics } from '@/domain/tasks/result'
  import { POCKET_PREDICT_TOOL_SLUG } from '@/types/design'
  import type { Task } from '@/types/models'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'

  const props = defineProps<{ task: Task; taskId: string }>()
  const { t } = useI18n()
  const router = useRouter()

  const metrics = computed(() => getTaskResultMetrics(props.task))
  const artifactCount = computed(() => Object.keys(getTaskResultArtifacts(props.task)).length)
  const fileCount = computed(() => props.task.output_files?.length ?? 0)
  const duration = computed(() => {
    const raw = props.task.execution_time_sec ?? metrics.value.duration_sec
    return typeof raw === 'number' ? Math.round(raw * 10) / 10 : 0
  })
  const modelName = computed(
    () => props.task.tool?.name || props.task.tool_name || String(metrics.value.selected_model ?? '-')
  )
  const hasOutput = computed(() => fileCount.value > 0 || artifactCount.value > 0)
  const projectId = computed(() => props.task.project_id?.trim() ?? '')

  function readNonEmptyString(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value.trim() : ''
  }

  const structureId = computed(() => {
    const fromMetrics =
      readNonEmptyString(metrics.value.structure_id) ||
      readNonEmptyString(metrics.value.domain_structure_id)
    if (fromMetrics) return fromMetrics
    const params = props.task.inputs?.params
    return readNonEmptyString(params?.structure_id)
  })

  function buildDownstreamQuery(): Record<string, string> {
    const query: Record<string, string> = {}
    if (projectId.value) query.project_id = projectId.value
    if (structureId.value) query.structure_id = structureId.value
    return query
  }

  function goPocketPrediction(): void {
    if (structureId.value) {
      void router.push({
        path: `/structures/${encodeURIComponent(structureId.value)}/pockets`,
        query: projectId.value ? { project_id: projectId.value } : undefined
      })
      return
    }
    void router.push({
      path: `/tools/${POCKET_PREDICT_TOOL_SLUG}`,
      query: projectId.value ? { project_id: projectId.value } : undefined
    })
  }

  function goStructureDetail(): void {
    if (!structureId.value) return
    void router.push({
      path: `/structures/${encodeURIComponent(structureId.value)}`,
      query: projectId.value ? { project_id: projectId.value } : undefined
    })
  }

  function goProjectTargets(): void {
    if (!projectId.value) return
    void router.push(`/projects/${encodeURIComponent(projectId.value)}/targets`)
  }

  function goMoleculeGeneration(): void {
    void router.push({ name: 'MoleculeGeneration', query: buildDownstreamQuery() })
  }

  function goVirtualScreening(): void {
    void router.push({ name: 'ScreenConfig', query: buildDownstreamQuery() })
  }
</script>

<style scoped lang="less">
  .task-result-detail {
    &__stats {
      margin-bottom: @spacing-lg;
    }
  }
</style>
