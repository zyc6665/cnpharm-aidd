<template>
  <main class="result-detail-page">
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />
    <AppBackLink
      v-if="projectId"
      :fallback="resultsListPath"
      test-id="result-back"
      :parent-label="t('results.detail.backToResults')"
    />

    <AppPageHeader :title="resultTitle" :subtitle="t('results.detail.summary')">
      <template #actions>
        <a-space>
          <router-link :to="interactiveResultPath" data-testid="result-open-interactive">
            <a-button type="primary">打开交互结果 / 筛选候选 →</a-button>
          </router-link>
          <a-button :loading="loading" data-testid="result-refresh" @click="loadAll">
            {{ t('common.refresh') }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <a-alert
      v-if="loadError"
      class="result-alert"
      type="error"
      show-icon
      data-testid="result-error"
      :message="t('results.errors.loadResult')"
    >
      <template #action>
        <a-button size="small" @click="loadAll">{{ t('common.refresh') }}</a-button>
      </template>
    </a-alert>

    <SkeletonDetail v-if="loading && !result" />

    <template v-else-if="result">
      <section class="result-section">
        <h3 class="section-title">{{ t('results.detail.summary') }}</h3>
        <a-descriptions bordered :column="2" size="small" data-testid="result-summary">
          <a-descriptions-item :label="t('results.columns.name')">
            {{ result.name || result.task_id }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.columns.status')">
            <a-tag :color="result.status === 'success' ? 'green' : 'red'">
              {{ t(`tasks.status.${result.status}`) }}
            </a-tag>
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.detail.submittedBy')">
            {{ result.submitted_by || '-' }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.columns.executionTime')">
            {{ formatExecutionSeconds(result.execution_time_sec) }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.detail.startTime')">
            {{ formatDateTimeOrDash(result.started_at) }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.detail.finishTime')">
            {{ formatDateTimeOrDash(result.finished_at) }}
          </a-descriptions-item>
          <a-descriptions-item :label="t('results.detail.project')" :span="2">
            <router-link :to="`/projects/${result.project_id}`" data-testid="result-project-link">
              {{ resultProjectName }}
            </router-link>
          </a-descriptions-item>
        </a-descriptions>

        <a-alert
          v-if="result.error_message"
          class="result-alert"
          type="error"
          show-icon
          data-testid="result-error-message"
          :message="t('results.detail.errorMessage')"
          :description="result.error_message"
        />
      </section>

      <section class="result-section">
        <h3 class="section-title">{{ t('results.detail.outputs') }}</h3>

        <a-alert
          v-if="highlightNotice"
          class="result-alert result-highlight-notice"
          type="info"
          show-icon
          closable
          data-testid="result-output-highlighted-notice"
          :message="highlightNotice"
          @close="clearOutputHighlight"
        />

        <a-table
          :scroll="{ x: 'max-content' }"
          v-if="result.outputs.length > 0"
          :columns="outputColumns"
          :data-source="result.outputs"
          :pagination="false"
          :row-key="outputRowKey"
          :custom-row="outputRowProps"
          size="small"
          data-testid="result-output-table"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              <strong :title="artifactDisplay(record).title">{{ artifactDisplay(record).title }}</strong>
              <span
                v-if="artifactDisplay(record).fileName"
                class="mono-cell artifact-file-hint"
                :title="artifactDisplay(record).fileName || undefined"
              >{{ artifactDisplay(record).fileName }}</span>
            </template>
            <template v-else-if="column.key === 'version'">
              {{ record.version ?? '-' }}
            </template>
            <template v-else-if="column.key === 'artifact_type'">
              <span :title="record.artifact_type">{{ artifactDisplay(record).typeLabel }}</span>
            </template>
            <template v-else-if="column.key === 'sha256'">
              <span class="mono-cell">{{ shortHash(record.sha256) }}</span>
            </template>
            <template v-else-if="column.key === 'size_bytes'">
              {{ formatBytes(record.size_bytes) }}
            </template>
            <template v-else-if="column.key === 'actions'">
              <a-space class="output-actions">
                <a-button
                  size="small"
                  :loading="isDownloading(record)"
                  :disabled="!record.version_id"
                  :title="record.version_id ? t('results.detail.download') : t('results.detail.downloadUnavailable')"
                  data-testid="result-output-download"
                  @click.stop="handleDownloadOutput(record)"
                >
                  {{ t('results.detail.download') }}
                </a-button>
                <a-button
                  size="small"
                  data-testid="result-output-compatible"
                  @click.stop="openCompatibleTools(record)"
                >
                  {{ t('results.detail.nextStep') }}
                </a-button>
                <router-link
                  v-if="lineagePathFor(record)"
                  :to="lineagePathFor(record)"
                  class="output-lineage-link"
                  data-testid="result-output-lineage"
                  @click.stop
                >
                  {{ t('results.detail.lineage') }}
                </router-link>
              </a-space>
            </template>
          </template>
        </a-table>

        <AppEmptyState
          v-else
          data-testid="result-output-empty"
          :title="t('results.detail.noOutputs')"
          :description="t('results.detail.noOutputsHint')"
        >
          <a-space>
            <a-button data-testid="result-empty-task" @click="goTaskDetail">
              {{ t('results.detail.viewTaskDetail') }}
            </a-button>
            <a-button data-testid="result-empty-logs" @click="goTaskLogs">
              {{ t('results.detail.viewTaskLogs') }}
            </a-button>
            <a-button type="primary" data-testid="result-empty-back" @click="goResults">
              {{ t('results.detail.backToList') }}
            </a-button>
          </a-space>
        </AppEmptyState>
      </section>

      <section class="result-section">
        <h3 class="section-title">{{ t('results.detail.inputs') }}</h3>
        <a-table
          :scroll="{ x: 'max-content' }"
          v-if="result.inputs.length > 0"
          :columns="inputColumns"
          :data-source="inputRows"
          :pagination="false"
          :row-key="(record: ResultInputSnapshot) => `${record.ordinal}-${record.entityId ?? ''}`"
          size="small"
          data-testid="result-input-table"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'urn'">
              <span class="mono-cell">{{ record.urn || '-' }}</span>
            </template>
            <template v-else-if="column.key === 'sha256'">
              <span class="mono-cell">{{ shortHash(record.sha256) }}</span>
            </template>
            <template v-else-if="column.key === 'recordedAt'">
              {{ formatDateTimeOrDash(record.recordedAt) }}
            </template>
          </template>
        </a-table>
        <p v-else class="section-empty" data-testid="result-input-empty">
          {{ t('results.detail.noInputs') }}
        </p>
      </section>

      <!-- 输出数据：原始输出 JSON 折叠块；交互式可视化请从右上角进入 -->
      <section class="result-section">
        <h3 class="section-title">{{ t('results.detail.outputData') }}</h3>
        <p class="section-subtitle">{{ t('results.detail.outputDataHint') }}</p>
        <AppRawJson
          v-if="hasOutputData"
          :value="result?.output_data ?? {}"
          :title="t('results.detail.outputData')"
          test-id="result-output-data"
        />
        <p v-else class="section-empty" data-testid="result-output-data-empty">
          {{ t('results.detail.outputDataEmpty') }}
        </p>
      </section>

      <!-- 追溯包：复用 getTraceability，不新建追溯组件 -->
      <section class="result-section">
        <div class="traceability-header">
          <div>
            <h3 class="section-title">{{ t('results.traceability.title') }}</h3>
            <p class="section-subtitle">{{ t('results.traceability.subtitle') }}</p>
          </div>
          <a-space>
            <span v-if="traceability" class="traceability-version" data-testid="traceability-version">
              {{ t('results.traceability.packageVersion') }}: {{ traceability.packageVersion }}
            </span>
            <a-button
              type="primary"
              :loading="exporting"
              data-testid="traceability-export"
              @click="handleExport"
            >
              {{ exporting ? t('results.traceability.exporting') : t('results.traceability.export') }}
            </a-button>
          </a-space>
        </div>

        <a-alert
          v-if="traceabilityError"
          class="result-alert"
          type="error"
          show-icon
          data-testid="traceability-error"
          :message="t('results.errors.loadTraceability')"
        >
          <template #action>
            <a-button size="small" @click="loadTraceability">{{ t('common.refresh') }}</a-button>
          </template>
        </a-alert>

        <a-spin :spinning="traceabilityLoading">
          <a-collapse v-if="traceability" v-model:activeKey="activeSections" data-testid="traceability-panel">
            <a-collapse-panel
              v-for="section in TRACEABILITY_SECTIONS"
              :key="section.key"
              :header="t(section.labelKey)"
            >
              <div :data-testid="`traceability-section-${section.key}`">
                <!-- 任务信息 -->
                <a-descriptions
                  v-if="section.key === 'task'"
                  bordered
                  :column="2"
                  size="small"
                >
                  <a-descriptions-item :label="t('results.traceability.fields.taskId')">
                    {{ traceability.taskId }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.taskName')">
                    {{ traceability.taskName || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.taskType')">
                    {{ traceability.taskType || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.status')">
                    {{ traceability.status || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.submittedBy')">
                    {{ traceability.submittedBy?.displayName || traceability.submittedBy?.userId || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.packageVersion')">
                    {{ traceability.packageVersion }}
                  </a-descriptions-item>
                </a-descriptions>

                <!-- 时间线 -->
                <a-descriptions
                  v-else-if="section.key === 'timeline'"
                  bordered
                  :column="2"
                  size="small"
                >
                  <a-descriptions-item :label="t('results.traceability.fields.created')">
                    {{ formatDateTimeOrDash(traceability.timeline?.created) }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.started')">
                    {{ formatDateTimeOrDash(traceability.timeline?.started) }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.finished')">
                    {{ formatDateTimeOrDash(traceability.timeline?.finished) }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.executionSeconds')">
                    {{ formatExecutionSeconds(traceability.timeline?.executionSeconds) }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.retryCount')">
                    {{ traceability.timeline?.retryCount ?? 0 }}
                  </a-descriptions-item>
                </a-descriptions>

                <!-- 输入快照 -->
                <a-table
                  :scroll="{ x: 'max-content' }"
                  v-else-if="section.key === 'inputs'"
                  :columns="traceInputColumns"
                  :data-source="traceInputRows"
                  :pagination="false"
                  :row-key="(record: TraceabilityInput) => `${record.ordinal ?? 0}-${record.entityId ?? ''}`"
                  size="small"
                >
                  <template #bodyCell="{ column, record }">
                    <template v-if="column.key === 'urn'">
                      <span class="mono-cell">{{ record.urn || '-' }}</span>
                    </template>
                    <template v-else-if="column.key === 'sha256'">
                      <span class="mono-cell">{{ shortHash(record.sha256) }}</span>
                    </template>
                  </template>
                </a-table>

                <!-- 运行环境 -->
                <a-descriptions
                  v-else-if="section.key === 'environment'"
                  bordered
                  :column="2"
                  size="small"
                >
                  <a-descriptions-item :label="t('results.traceability.fields.image')">
                    <span class="mono-cell">{{ traceability.environment?.image || '-' }}</span>
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.executorType')">
                    {{ traceability.environment?.executorType || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.tool')">
                    {{ traceability.environment?.tool?.name || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.model')">
                    {{ traceability.environment?.model || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.contractVersion')">
                    {{ traceability.environment?.contractVersion || '-' }}
                  </a-descriptions-item>
                </a-descriptions>

                <!-- 执行过程 -->
                <a-descriptions
                  v-else-if="section.key === 'process'"
                  bordered
                  :column="2"
                  size="small"
                >
                  <a-descriptions-item :label="t('results.traceability.fields.exitMessage')">
                    {{ traceability.process?.exitMessage || '-' }}
                  </a-descriptions-item>
                  <a-descriptions-item :label="t('results.traceability.fields.logAvailable')">
                    {{ traceability.process?.logAvailable ? '✓' : '✗' }}
                  </a-descriptions-item>
                </a-descriptions>

                <!-- 产物清单 -->
                <a-table
                  :scroll="{ x: 'max-content' }"
                  v-else
                  :columns="traceOutputColumns"
                  :data-source="traceability.outputs"
                  :pagination="false"
                  :row-key="(record: TraceabilityOutput) => `${record.urn ?? ''}-${record.filename ?? ''}`"
                  size="small"
                >
                  <template #bodyCell="{ column, record }">
                    <template v-if="column.key === 'urn'">
                      <span class="mono-cell">{{ record.urn || '-' }}</span>
                    </template>
                    <template v-else-if="column.key === 'sha256'">
                      <span class="mono-cell">{{ shortHash(record.sha256) }}</span>
                    </template>
                    <template v-else-if="column.key === 'sizeBytes'">
                      {{ formatBytes(record.sizeBytes) }}
                    </template>
                  </template>
                </a-table>
              </div>
            </a-collapse-panel>
          </a-collapse>

          <p v-else-if="!traceabilityError" class="section-empty" data-testid="traceability-empty">
            {{ t('results.traceability.empty') }}
          </p>
        </a-spin>
      </section>

      <!-- 单步结束：任何中间步骤都可以在这里收尾，不要求先创建工作流 -->
      <section class="result-section result-finish" data-testid="result-finish">
        <h3 class="section-title">{{ t('results.finish.title') }}</h3>
        <p class="section-subtitle">{{ t('results.finish.hint') }}</p>
        <a-space wrap>
          <a-button
            :disabled="!firstDownloadableOutput"
            data-testid="result-finish-download"
            @click="handleFinishDownload"
          >
            {{ t('results.finish.download') }}
          </a-button>
          <a-button data-testid="result-finish-back" @click="goResults">
            {{ t('results.finish.backToList') }}
          </a-button>
          <a-button type="primary" data-testid="result-finish-stay" @click="acknowledgeFinish">
            {{ t('results.finish.stay') }}
          </a-button>
        </a-space>
      </section>
    </template>

    <p v-else class="section-empty" data-testid="result-not-found">
      {{ t('results.errors.loadResult') }}
    </p>
  </main>

  <!-- 下一步兼容工具推荐（U45）：后端优先，接口不可用时显式降级为类型初筛 -->
  <a-drawer
    v-model:open="compatOpen"
    class="compatible-tools-drawer"
    width="560"
    data-testid="compatible-tools-drawer"
    :title="t('results.compatibleTools.title')"
    destroy-on-close
  >
    <template v-if="compatArtifact">
      <p class="compat-subject" data-testid="compatible-tools-subject">
        {{ compatArtifactTitle }} · v{{ compatArtifact.version ?? '-' }}
      </p>

      <a-alert
        v-if="compatSource === 'type_only'"
        class="result-alert"
        type="warning"
        show-icon
        data-testid="compatible-tools-type-only-hint"
        :message="t('results.compatibleTools.typeOnlyTitle')"
        :description="t('results.compatibleTools.typeOnlyHint')"
      />

      <a-alert
        v-if="compatError"
        class="result-alert"
        type="error"
        show-icon
        data-testid="compatible-tools-error"
        :message="t('results.compatibleTools.loadFailed')"
      >
        <template #action>
          <a-button size="small" @click="retryCompatibleTools">
            {{ t('results.compatibleTools.retry') }}
          </a-button>
        </template>
      </a-alert>

      <a-spin :spinning="compatLoading">
        <p v-if="compatLoading" class="section-empty">
          {{ t('results.compatibleTools.loading') }}
        </p>
        <AppEmptyState
          v-else-if="!compatError && compatItems.length === 0"
          data-testid="compatible-tools-empty"
          :title="t('results.compatibleTools.empty')"
          :description="t('results.compatibleTools.emptyHint')"
        />
        <ul v-else-if="compatItems.length > 0" class="compat-list">
          <li
            v-for="item in compatItems"
            :key="`${item.tool_id || item.tool_slug}:${item.input_slot}`"
            class="compat-item"
            data-testid="compatible-tool-item"
          >
            <div class="compat-item__head">
              <button
                type="button"
                class="compat-item__open"
                data-testid="compatible-tool-open"
                @click="openCompatibleTool(item)"
              >
                {{ item.tool_name || item.tool_slug }}
              </button>
              <a-tag :color="compatibleToolStatusColor(item.status)" data-testid="compatible-tool-status">
                {{ t(compatibleToolStatusKey(item.status)) }}
              </a-tag>
            </div>
            <div class="compat-item__meta">
              <span>{{ t('results.compatibleTools.inputSlot') }}: <span class="mono-cell">{{ item.input_slot }}</span></span>
              <span v-if="item.selected_role">
                {{ t('results.compatibleTools.selectedRole') }}: {{ item.selected_role }}
              </span>
            </div>
            <p v-if="item.reason" class="compat-item__reason">{{ item.reason }}</p>
            <p v-if="item.suggested_tool_slug" class="compat-item__suggest">
              {{ t('results.compatibleTools.suggested', { slug: item.suggested_tool_slug }) }}
            </p>
          </li>
        </ul>
      </a-spin>

      <p class="compat-jump-hint">{{ t('results.compatibleTools.jumpHint') }}</p>
    </template>

    <div class="compat-footer">
      <a-space wrap>
        <a-button
          :disabled="!compatArtifact?.version_id"
          data-testid="compatible-tools-download"
          @click="downloadCompatArtifact"
        >
          {{ t('results.compatibleTools.download') }}
        </a-button>
        <a-button data-testid="compatible-tools-back" @click="goResults">
          {{ t('results.compatibleTools.backToList') }}
        </a-button>
        <a-button type="primary" data-testid="compatible-tools-finish" @click="finishHere">
          {{ t('results.compatibleTools.finish') }}
        </a-button>
      </a-space>
    </div>
  </a-drawer>

  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed, nextTick, onMounted, ref } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
import { buildArtifactDisplay } from '@/domain/artifacts/presentation'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import { useActiveProject } from '@/composables/useActiveProject'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import AppRawJson from '@/components/common/AppRawJson.vue'
  import { exportTraceability, getResult, getTraceability } from '@/api/results'
  import { buildArtifactVersionDownloadUrl } from '@/api/artifacts'
  import {
    TRACEABILITY_SECTIONS,
    buildArtifactLineagePath,
    buildCompatibleToolPath,
    buildResultListPath,
    buildTaskDetailPath,
    buildTaskLogsPath,
    compatibleToolStatusColor,
    compatibleToolStatusKey,
    formatBytes,
    formatExecutionSeconds,
    loadCompatibleToolRecommendations,
    readResultListQuery,
    type CompatibleToolItem,
    type CompatibleToolSource
  } from '@/domain/results'
  import { triggerProtectedFileDownload } from '@/utils/protected-file-access'
  import type {
    ProjectResultDetail,
    ResultInputSnapshot,
    ResultOutputArtifact,
    TraceabilityInput,
    TraceabilityOutput,
    TraceabilityPackage
  } from '@/types/compounds'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'

  const route = useRoute()
  const { t } = useI18n()

  const taskId = computed(() => String(route.params.taskId || ''))

  const loading = ref(false)
  const loadError = ref(false)
  const result = ref<ProjectResultDetail | null>(null)

  const traceabilityLoading = ref(false)
  const traceabilityError = ref(false)
  const traceability = ref<TraceabilityPackage | null>(null)
  const activeSections = ref<string[]>(['task'])

  const exporting = ref(false)

  const resultTitle = computed(() => result.value?.name || t('results.detail.title'))

  const router = useRouter()
  const { projects: activeProjects, ensureProjects } = useActiveProject()
  const projectId = computed(() => {
    const fromParam = typeof route.params?.projectId === 'string' ? route.params.projectId : ''
    if (fromParam) return fromParam
    const fromResult = result.value?.project_id
    if (fromResult) return fromResult
    return String(route.query.project_id || '')
  })
  const resultProjectName = computed(() => {
    const id = result.value?.project_id
    if (!id) return ''
    return activeProjects.value.find(item => item.id === id)?.name || id
  })

  /** 列表筛选（白名单）随链接透传，返回列表时恢复原筛选。 */
  const listQuery = computed(() => readResultListQuery(route.query))
  const resultsListPath = computed(() => buildResultListPath(projectId.value, listQuery.value))
  const taskDetailPath = computed(() => buildTaskDetailPath(projectId.value, taskId.value))
  const taskLogsPath = computed(() => buildTaskLogsPath(projectId.value, taskId.value))

  const interactiveResultPath = computed(() =>
    projectId.value
      ? `/projects/${encodeURIComponent(projectId.value)}/tasks/${encodeURIComponent(taskId.value)}/result`
      : `/tasks/${encodeURIComponent(taskId.value)}/result`
  )

  const inputRows = computed<ResultInputSnapshot[]>(() => result.value?.inputs ?? [])

  const hasOutputData = computed(() => {
    const data = result.value?.output_data
    return Boolean(data) && Object.keys(data ?? {}).length > 0
  })

  /** `output_data` 是后端 `run.output()` 的原样字典，直接折叠展示即可。 */

  const traceInputRows = computed<TraceabilityInput[]>(() => traceability.value?.inputs ?? [])

  /** 产物展示口径：类型中文名 + 可读标题，文件名降到次要行。 */
  function artifactDisplay(record: ResultOutputArtifact) {
    const display = buildArtifactDisplay(
      {
        name: record.name,
        artifactType: record.artifact_type,
        semanticType: record.semantic_type,
        standardType: record.standard_type,
        version: record.version,
        filename: record.filename
      },
      t
    )
    return { ...display, typeLabel: t(display.typeKey) }
  }

  /**
   * 输出表行 key：同一产物可能被重复回调/重试写出多个版本，`artifact.id`
   * 会重复（U13 G22），必须按版本区分；没有 version_id 时用 `id:version` 兜底。
   */
  function outputRowKey(record: ResultOutputArtifact): string {
    if (record.version_id) {
      return String(record.version_id)
    }
    return `${record.id}:${record.version ?? ''}`
  }

  /** 行点击/高亮需要的 HTML 属性，同时供深链接定位使用。 */
  function outputRowProps(record: ResultOutputArtifact): Record<string, unknown> {
    return {
      class: outputRowKey(record) === highlightedOutputKey.value ? 'result-output-row--highlighted' : undefined,
      'data-output-row-key': outputRowKey(record)
    }
  }

  const highlightedOutputKey = ref<string | null>(null)
  const highlightedOutput = computed(() =>
    (result.value?.outputs ?? []).find(record => outputRowKey(record) === highlightedOutputKey.value) ?? null
  )
  const highlightNotice = computed(() => {
    const record = highlightedOutput.value
    if (!record) return ''
    return t('results.detail.highlighted', {
      name: artifactDisplay(record).title,
      version: record.version ?? '-'
    })
  })

  function readQueryString(value: unknown): string {
    const candidate = Array.isArray(value) ? value[0] : value
    return typeof candidate === 'string' ? candidate.trim() : ''
  }

  /** 深链接 `?artifactId=&versionId=` 定位输出行并滚动到可视区。 */
  function applyOutputHighlight(): void {
    const artifactId = readQueryString(route.query.artifactId) || readQueryString(route.query.artifact_id)
    const versionId = readQueryString(route.query.versionId) || readQueryString(route.query.version_id)
    if (!artifactId && !versionId) {
      highlightedOutputKey.value = null
      return
    }

    const match = (result.value?.outputs ?? []).find(record => {
      if (versionId && record.version_id !== versionId) return false
      if (artifactId && record.id !== artifactId) return false
      return true
    })
    highlightedOutputKey.value = match ? outputRowKey(match) : null
    if (!match) return

    const rowKey = outputRowKey(match)
    void nextTick(() => {
      try {
        const row = document.querySelector<HTMLElement>(
          `[data-output-row-key="${rowKey.replace(/["\\]/g, '')}"]`
        )
        row?.scrollIntoView?.({ block: 'center' })
      } catch {
        // 滚动定位失败不影响高亮本身。
      }
    })
  }

  function clearOutputHighlight(): void {
    highlightedOutputKey.value = null
    const query = { ...route.query }
    delete query.artifactId
    delete query.versionId
    delete query.artifact_id
    delete query.version_id
    if (typeof router.replace === 'function') {
      void router.replace({ query })
    }
  }

  const downloadingOutputs = ref<Record<string, boolean>>({})

  function isDownloading(record: ResultOutputArtifact): boolean {
    return Boolean(downloadingOutputs.value[outputRowKey(record)])
  }

  /** 输出行直接下载：URL 由 artifact_id + version_id 拼装，统一走受保护下载出口。 */
  async function handleDownloadOutput(record: ResultOutputArtifact): Promise<void> {
    if (!record.version_id) return
    const key = outputRowKey(record)
    downloadingOutputs.value = { ...downloadingOutputs.value, [key]: true }
    try {
      await triggerProtectedFileDownload({
        url: buildArtifactVersionDownloadUrl(record.id, record.version_id),
        filename: record.filename || record.name || undefined
      })
      message.success(t('results.detail.downloadStarted'))
    } catch {
      message.error(t('results.detail.downloadFailed'))
    } finally {
      const next = { ...downloadingOutputs.value }
      delete next[key]
      downloadingOutputs.value = next
    }
  }

  function lineagePathFor(record: ResultOutputArtifact): string {
    if (!projectId.value || !record.id) return ''
    return buildArtifactLineagePath(projectId.value, {
      taskId: taskId.value,
      artifactId: record.id,
      versionId: record.version_id
    })
  }

  function goResults(): void {
    if (projectId.value) {
      void router.push(resultsListPath.value)
      return
    }
    router.back()
  }

  function goTaskDetail(): void {
    void router.push(taskDetailPath.value)
  }

  function goTaskLogs(): void {
    void router.push(taskLogsPath.value)
  }

  const firstDownloadableOutput = computed(
    () => (result.value?.outputs ?? []).find(record => Boolean(record.version_id)) ?? null
  )

  async function handleFinishDownload(): Promise<void> {
    const target = firstDownloadableOutput.value
    if (target) {
      await handleDownloadOutput(target)
    }
  }

  /** 单步结束：不创建任何任务/工作流，只确认当前结果已保留。 */
  function acknowledgeFinish(): void {
    message.success(t('results.finish.acknowledged'))
  }

  // ===== 下一步兼容工具（U45）=====
  const compatOpen = ref(false)
  const compatArtifact = ref<ResultOutputArtifact | null>(null)
  const compatLoading = ref(false)
  const compatError = ref(false)
  const compatSource = ref<CompatibleToolSource>('server')
  const compatItems = ref<CompatibleToolItem[]>([])
  let compatRequestId = 0

  const compatArtifactTitle = computed(() =>
    compatArtifact.value ? artifactDisplay(compatArtifact.value).title : ''
  )

  async function openCompatibleTools(record: ResultOutputArtifact): Promise<void> {
    compatArtifact.value = record
    compatOpen.value = true
    compatLoading.value = true
    compatError.value = false
    compatSource.value = 'server'
    compatItems.value = []
    const requestId = ++compatRequestId
    try {
      const recommendations = await loadCompatibleToolRecommendations(record, record.version_id ?? null)
      if (requestId !== compatRequestId) return
      compatSource.value = recommendations.source
      compatItems.value = recommendations.items
    } catch {
      if (requestId !== compatRequestId) return
      compatError.value = true
    } finally {
      if (requestId === compatRequestId) {
        compatLoading.value = false
      }
    }
  }

  function retryCompatibleTools(): void {
    const record = compatArtifact.value
    if (record) {
      void openCompatibleTools(record)
    }
  }

  function downloadCompatArtifact(): void {
    const record = compatArtifact.value
    if (record) {
      void handleDownloadOutput(record)
    }
  }

  /**
   * 携带上下文跳到工具页，**不自动提交**：只拼 query，不调用任何提交接口。
   * 用户必须在工具页确认输入后手动提交。
   */
  function openCompatibleTool(item: CompatibleToolItem): void {
    const toolId = item.tool_id || item.tool_slug
    if (!toolId) return
    void router.push(
      buildCompatibleToolPath(toolId, {
        projectId: projectId.value,
        artifactId: compatArtifact.value?.id ?? null,
        versionId: item.artifact_version_id || compatArtifact.value?.version_id || null,
        inputSlot: item.input_slot
      })
    )
  }

  function finishHere(): void {
    compatOpen.value = false
    acknowledgeFinish()
  }

  const outputColumns = computed(() => [
    { title: t('results.detail.outputs'), dataIndex: 'name', key: 'name', width: 180 },
    { title: t('results.detail.version'), dataIndex: 'version', key: 'version', width: 60 },
    { title: t('results.traceability.fields.artifactType'), dataIndex: 'artifact_type', key: 'artifact_type', width: 116 },
    { title: t('results.traceability.fields.semanticType'), dataIndex: 'semantic_type', key: 'semantic_type', width: 128, ellipsis: true },
    { title: t('results.traceability.fields.filename'), dataIndex: 'filename', key: 'filename', width: 150, ellipsis: true },
    { title: t('results.traceability.fields.sha256'), key: 'sha256', width: 118 },
    { title: t('results.columns.size'), key: 'size_bytes', width: 84 },
    { title: t('results.detail.outputActions'), key: 'actions', width: 220 }
  ])

  const inputColumns = computed(() => [
    { title: t('candidates.set.columns.ordinal'), dataIndex: 'ordinal', key: 'ordinal', width: 80 },
    { title: t('results.traceability.fields.inputRole'), dataIndex: 'inputRole', key: 'inputRole', width: 120 },
    { title: t('results.traceability.fields.entityType'), dataIndex: 'entityType', key: 'entityType', width: 120 },
    { title: t('results.traceability.fields.entityId'), dataIndex: 'entityId', key: 'entityId', width: 160 },
    { title: t('results.traceability.fields.urn'), key: 'urn', width: 200 },
    { title: t('results.traceability.fields.sha256'), key: 'sha256', width: 140 },
    { title: t('results.detail.finishTime'), key: 'recordedAt', width: 160 }
  ])

  const traceInputColumns = computed(() => [
    { title: t('candidates.set.columns.ordinal'), dataIndex: 'ordinal', key: 'ordinal', width: 80 },
    { title: t('results.traceability.fields.inputRole'), dataIndex: 'inputRole', key: 'inputRole', width: 120 },
    { title: t('results.traceability.fields.entityId'), dataIndex: 'entityId', key: 'entityId', width: 160 },
    { title: t('results.traceability.fields.urn'), key: 'urn', width: 240 },
    { title: t('results.traceability.fields.sha256'), key: 'sha256', width: 140 }
  ])

  const traceOutputColumns = computed(() => [
    { title: t('results.traceability.fields.artifactType'), dataIndex: 'artifactType', key: 'artifactType', width: 140 },
    { title: t('results.traceability.fields.semanticType'), dataIndex: 'semanticType', key: 'semanticType', width: 140 },
    { title: t('results.traceability.fields.filename'), dataIndex: 'filename', key: 'filename', width: 180 },
    { title: t('results.traceability.fields.urn'), key: 'urn', width: 220 },
    { title: t('results.traceability.fields.sha256'), key: 'sha256', width: 140 },
    { title: t('results.columns.size'), key: 'sizeBytes', width: 100 }
  ])

  function shortHash(value: string | null | undefined): string {
    if (!value) return '-'
    return value.length > 12 ? `${value.slice(0, 12)}…` : value
  }

  async function loadResult(): Promise<void> {
    if (!taskId.value) return

    loadError.value = false
    try {
      const response = await getResult(taskId.value)
      result.value = response.data
      applyOutputHighlight()
      if (
        response.data?.project_id &&
        !route.params?.projectId &&
        typeof router.replace === 'function'
      ) {
        // 深链接 `/results/:taskId` 补全项目上下文；保留 query，返回路径与定位参数不丢。
        void router.replace({
          path: `/projects/${encodeURIComponent(response.data.project_id)}/results/${encodeURIComponent(taskId.value)}`,
          query: { ...route.query }
        })
      }
    } catch {
      loadError.value = true
      result.value = null
    }
  }

  async function loadTraceability(): Promise<void> {
    if (!taskId.value) return

    traceabilityLoading.value = true
    traceabilityError.value = false
    try {
      const response = await getTraceability(taskId.value)
      traceability.value = response.data
    } catch {
      traceabilityError.value = true
      traceability.value = null
    } finally {
      traceabilityLoading.value = false
    }
  }

  async function loadAll(): Promise<void> {
    if (!taskId.value) return

    loading.value = true
    await Promise.allSettled([loadResult(), loadTraceability()])
    loading.value = false
  }

  async function handleExport(): Promise<void> {
    if (!taskId.value) return

    exporting.value = true
    try {
      const response = await exportTraceability(taskId.value)
      const payload = response.data
      if (payload.download_url) {
        await triggerProtectedFileDownload({
          url: payload.download_url,
          filename: payload.filename ?? undefined
        })
      }
      message.success(t('results.traceability.exported'))
      await loadTraceability()
    } catch {
      message.error(t('results.errors.exportTraceability'))
    } finally {
      exporting.value = false
    }
  }

  onMounted(() => {
    void ensureProjects()
    void loadAll()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .result-detail-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .result-alert {
    margin-top: @spacing-md;
    margin-bottom: @spacing-md;
  }

  .result-section {
    margin-bottom: @spacing-xl;
  }

  .section-title {
    margin: 0 0 @spacing-sm;
    color: @text-primary;
    font-size: @font-size-lg;
  }

  .section-subtitle {
    margin: 0 0 @spacing-md;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .section-empty {
    padding: @spacing-lg;
    color: @text-tertiary;
    text-align: center;
    background: @bg-surface;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
  }

  .traceability-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-md;
  }

  .traceability-version {
    color: @text-tertiary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .artifact-file-hint { display: block; color: @text-tertiary; font-size: @font-size-xs; }

  .output-actions {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
  }

  .output-lineage-link {
    color: @primary-color;
    font-size: @font-size-xs;
    white-space: nowrap;
  }

  .result-highlight-notice {
    border-color: @primary-color;
  }

  /* 行由 a-table 内部渲染，必须用 :deep 才能命中外层 tr。 */
  :deep(.result-output-row--highlighted) > td {
    background: @accent-color-light;
  }

  .compat-subject {
    margin: 0 0 @spacing-md;
    color: @text-secondary;
    font-weight: @font-weight-medium;
  }

  .compat-list {
    display: flex;
    flex-direction: column;
    gap: @spacing-md;
    padding: 0;
    margin: 0 0 @spacing-md;
    list-style: none;
  }

  .compat-item {
    padding: @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .compat-item__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .compat-item__open {
    padding: 0;
    border: none;
    background: none;
    color: @primary-color;
    font-size: @font-size-md;
    font-weight: @font-weight-medium;
    text-align: left;
    cursor: pointer;
  }

  .compat-item__meta {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-md;
    margin-top: @spacing-xs;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .compat-item__reason,
  .compat-item__suggest {
    margin: @spacing-xs 0 0;
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .compat-jump-hint {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .compat-footer {
    padding-top: @spacing-md;
    margin-top: @spacing-md;
    border-top: 1px solid @border-color;
  }
.mono-cell {
    font-family: @font-family-mono;
    font-size: @font-size-xs;
    word-break: break-all;
  }

  .json-block {
    max-height: 360px;
    margin: 0;
    overflow: auto;
    color: @text-secondary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
    white-space: pre-wrap;
    word-break: break-all;
  }
</style>
