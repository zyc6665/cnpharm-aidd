<template>
  <section class="artifact-lineage-graph">
    <!-- 摘要：严格拆分「直接派生关系」与「全部关系边」 -->
    <div class="lineage-summary" data-testid="lineage-summary">
      <article data-testid="lineage-summary-card" data-metric="artifacts">
        <strong>{{ summary.artifacts }}</strong>
        <span>{{ t('artifacts.lineage.summary.artifacts') }}</span>
      </article>
      <article data-testid="lineage-summary-card" data-metric="versions">
        <strong>{{ summary.versions }}</strong>
        <span>{{ t('artifacts.lineage.summary.versions') }}</span>
      </article>
      <article data-testid="lineage-summary-card" data-metric="sourceTasks">
        <strong>{{ summary.sourceTasks }}</strong>
        <span>{{ t('artifacts.lineage.summary.sourceTasks') }}</span>
      </article>
      <article data-testid="lineage-summary-card" data-metric="derivedFromEdges" class="is-primary">
        <strong>{{ summary.derivedFromEdges }}</strong>
        <span>{{ t('artifacts.lineage.summary.derivedFrom') }}</span>
      </article>
      <article data-testid="lineage-summary-card" data-metric="totalEdges">
        <strong>{{ summary.totalEdges }}</strong>
        <span>{{ t('artifacts.lineage.summary.totalEdges') }}</span>
        <small data-testid="lineage-edge-breakdown">
          {{ t('artifacts.lineage.summary.edgeBreakdown', {
            hasVersion: summary.hasVersionEdges,
            producedBy: summary.producedByEdges,
            runsTask: summary.runsTaskEdges,
            derivedFrom: summary.derivedFromEdges
          }) }}<template v-if="summary.otherEdges > 0">
            · {{ t('artifacts.lineage.summary.otherEdges', { count: summary.otherEdges }) }}
          </template>
        </small>
      </article>
      <article data-testid="lineage-summary-card" data-metric="workflowNodes">
        <strong>{{ summary.workflowNodes }}</strong>
        <span>{{ t('artifacts.lineage.summary.workflowNodes') }}</span>
      </article>
    </div>

    <!-- 异常徽标：悬空关系 / 摘要计数与实际边数不一致，绝不静默掩盖 -->
    <div
      v-if="summary.hasAnomaly"
      class="lineage-anomaly"
      data-testid="lineage-anomaly-badge"
      role="status"
    >
      <span class="lineage-anomaly__icon" aria-hidden="true">!</span>
      <span v-if="summary.danglingEdges > 0" data-testid="lineage-dangling-count">
        {{ t('artifacts.lineage.anomaly.dangling', { count: summary.danglingEdges }) }}
      </span>
      <span v-if="summary.mismatches.length" data-testid="lineage-mismatch-count">
        {{ t('artifacts.lineage.anomaly.mismatch', { count: summary.mismatches.length }) }}
      </span>
    </div>

    <a-empty v-if="!graph.nodes?.length" :description="t('artifacts.lineage.fullGraph.empty')" />

    <template v-else>
      <!-- 首屏：版本选择 + 直接上游 / 当前版本详情 / 直接下游 + 来源归属 -->
      <div class="lineage-workspace" data-testid="lineage-trace-workspace">
        <ArtifactLineageVersionPanel
          v-model:search="versionSearch"
          :versions="filteredVersions"
          :selected-version-node-id="selectedVersionNodeId"
          @select="selectVersion"
        />

        <!-- 直接上游 -->
        <section class="lineage-panel lineage-branch" data-testid="lineage-upstream">
          <h3 class="lineage-panel__title">{{ t('artifacts.lineage.upstream.title') }}</h3>
          <ul v-if="visibleUpstream.length" class="lineage-branch-list">
            <li
              v-for="link in visibleUpstream"
              :key="link.edge.id"
              data-testid="lineage-upstream-item"
              :data-node-id="link.nodeId"
            >
              <button type="button" class="lineage-node-chip" @click="selectNode(link.node)">
                <span class="lineage-node-chip__kind">{{ nodeKindLabel(link.node) }}</span>
                <strong>{{ nodeLabel(link.node) }}</strong>
                <small v-if="link.node.filename">{{ link.node.filename }}</small>
              </button>
            </li>
          </ul>
          <p v-else class="lineage-empty-hint" data-testid="lineage-upstream-empty">
            {{ t('artifacts.lineage.upstream.empty') }}
          </p>
          <button
            v-if="traceView.upstream.length > BRANCH_LIMIT"
            type="button"
            class="lineage-expand-btn"
            data-testid="lineage-expand-upstream"
            @click="toggleBranch('upstream')"
          >
            {{
              expandedBranches.upstream
                ? t('artifacts.lineage.collapse')
                : t('artifacts.lineage.expand', { count: traceView.upstream.length })
            }}
          </button>
          <p class="lineage-input-note" data-testid="lineage-input-note">
            {{ t('artifacts.lineage.upstream.inputNote') }}
          </p>
        </section>

        <!-- 当前版本详情 -->
        <section class="lineage-panel lineage-current" data-testid="lineage-selected-version">
          <template v-if="traceView.selected">
            <header class="lineage-current__header">
              <div>
                <h3 class="lineage-panel__title">{{ t('artifacts.lineage.detail.title') }}</h3>
                <strong class="lineage-current__title">{{ traceView.selected.label }}</strong>
              </div>
              <span v-if="traceView.selected.isLatest" class="lineage-badge is-latest">
                {{ t('artifacts.lineage.detail.latest') }}
              </span>
            </header>

            <dl class="lineage-detail-grid">
              <div v-if="traceView.selected.artifactLabel">
                <dt>{{ t('artifacts.lineage.detail.artifact') }}</dt>
                <dd>{{ traceView.selected.artifactLabel }}</dd>
              </div>
              <div v-if="traceView.selected.versionId">
                <dt>{{ t('artifacts.lineage.detail.versionId') }}</dt>
                <dd class="mono">{{ shortId(traceView.selected.versionId) }}</dd>
              </div>
              <div v-if="traceView.selected.node.version !== null && traceView.selected.node.version !== undefined">
                <dt>{{ t('artifacts.lineage.detail.version') }}</dt>
                <dd>v{{ traceView.selected.node.version }}</dd>
              </div>
              <div v-if="traceView.selected.node.filename">
                <dt>{{ t('artifacts.lineage.detail.filename') }}</dt>
                <dd>{{ traceView.selected.node.filename }}</dd>
              </div>
              <div v-if="traceView.selected.node.standard_type">
                <dt>{{ t('artifacts.lineage.detail.type') }}</dt>
                <dd>{{ formatStandardType(traceView.selected.node) }}</dd>
              </div>
              <div v-if="typeof traceView.selected.node.size_bytes === 'number'">
                <dt>{{ t('artifacts.lineage.detail.size') }}</dt>
                <dd>{{ formatSize(traceView.selected.node.size_bytes) }}</dd>
              </div>
              <div v-if="traceView.selected.node.created_at">
                <dt>{{ t('artifacts.lineage.detail.createdAt') }}</dt>
                <dd>{{ formatTime(traceView.selected.node.created_at) }}</dd>
              </div>
              <div v-if="traceView.selected.node.expires_at">
                <dt>{{ t('artifacts.lineage.detail.expiresAt') }}</dt>
                <dd>{{ formatTime(traceView.selected.node.expires_at) }}</dd>
              </div>
              <div v-if="typeof traceView.selected.node.missing_file_count === 'number'">
                <dt>{{ t('artifacts.lineage.detail.missingFiles') }}</dt>
                <dd>{{ traceView.selected.node.missing_file_count }}</dd>
              </div>
            </dl>

            <div class="lineage-current__actions">
              <a
                v-if="traceView.selected.download.canDownload"
                class="lineage-action-link"
                data-testid="artifact-version-download"
                :href="selectedDownloadUrl"
                @click.prevent="downloadSelected"
              >
                {{ t('artifacts.lineage.detail.download') }}
              </a>
              <template v-else>
                <button
                  type="button"
                  class="lineage-action-btn is-disabled"
                  data-testid="artifact-version-download-disabled"
                  disabled
                >
                  {{ t('artifacts.lineage.detail.download') }}
                </button>
                <span class="lineage-blocked-reason" data-testid="lineage-download-blocked">
                  {{ t(traceView.selected.download.reasonKey ?? 'artifacts.lineage.downloadBlocked.unavailable') }}
                </span>
              </template>
            </div>

            <ArtifactLineageProvenance
              :provenance="traceView.selected.provenance"
              :produced-by="traceView.producedBy"
              :workflow-nodes="traceView.workflowNodes"
            />
          </template>
          <p v-else class="lineage-empty-hint">{{ t('artifacts.lineage.versionList.noVersions') }}</p>
        </section>

        <!-- 直接下游 -->
        <section class="lineage-panel lineage-branch" data-testid="lineage-downstream">
          <h3 class="lineage-panel__title">{{ t('artifacts.lineage.downstream.title') }}</h3>
          <ul v-if="visibleDownstream.length" class="lineage-branch-list">
            <li
              v-for="link in visibleDownstream"
              :key="link.edge.id"
              data-testid="lineage-downstream-item"
              :data-node-id="link.nodeId"
            >
              <button type="button" class="lineage-node-chip" @click="selectNode(link.node)">
                <span class="lineage-node-chip__kind">{{ nodeKindLabel(link.node) }}</span>
                <strong>{{ nodeLabel(link.node) }}</strong>
                <small v-if="link.node.filename">{{ link.node.filename }}</small>
              </button>
            </li>
          </ul>
          <p v-else class="lineage-empty-hint" data-testid="lineage-downstream-empty">
            {{ t('artifacts.lineage.downstream.empty') }}
          </p>
          <button
            v-if="traceView.downstream.length > BRANCH_LIMIT"
            type="button"
            class="lineage-expand-btn"
            data-testid="lineage-expand-downstream"
            @click="toggleBranch('downstream')"
          >
            {{
              expandedBranches.downstream
                ? t('artifacts.lineage.collapse')
                : t('artifacts.lineage.expand', { count: traceView.downstream.length })
            }}
          </button>
        </section>
      </div>

      <!-- 完整原始图 / 全部关系边：默认折叠，按需展开 -->
      <div class="lineage-full-graph-toggle">
        <button
          type="button"
          class="lineage-expand-btn"
          data-testid="lineage-toggle-full"
          :aria-expanded="fullGraphOpen"
          @click="fullGraphOpen = !fullGraphOpen"
        >
          {{
            fullGraphOpen
              ? t('artifacts.lineage.fullGraph.hide')
              : t('artifacts.lineage.fullGraph.toggle', {
                  nodes: graph.nodes?.length ?? 0,
                  edges: graph.edges?.length ?? 0
                })
          }}
        </button>
      </div>

      <ArtifactLineageFullGraph v-if="fullGraphOpen" :graph="graph" />
    </template>
  </section>
</template>

<script setup lang="ts">
  // 关系边口径：derived_from（版本→版本的直接派生，仅此进入上下游）、
  // produced_by（任务→版本）、has_version（产物→版本）、runs_task（workflow_node→任务）。
  // 完整原始图里节点包含 artifact / version / task / workflow_node 四类。
  import { computed, reactive, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import { buildArtifactVersionDownloadUrl } from '@/api/artifacts'
  import ArtifactLineageFullGraph from '@/components/artifacts/ArtifactLineageFullGraph.vue'
  import ArtifactLineageProvenance from '@/components/artifacts/ArtifactLineageProvenance.vue'
  import ArtifactLineageVersionPanel from '@/components/artifacts/ArtifactLineageVersionPanel.vue'
  import {
    buildLineageTraceView,
    computeLineageSummary,
    filterVersionOptions,
    indexLineageGraph,
    resolveLineageSelection,
    type LineageFocusQuery
  } from '@/domain/artifacts/lineage'
  import { formatTaskDetailTime } from '@/domain/tasks'
  import type {
    ArtifactLineageGraph,
    ArtifactLineageGraphNode
  } from '@/types/artifacts'
  import { triggerProtectedFileDownload } from '@/utils/protected-file-access'

  const BRANCH_LIMIT = 5

  const props = defineProps<{
    graph: ArtifactLineageGraph
    focus?: LineageFocusQuery | null
  }>()

  const { t } = useI18n()

  const selectedVersionNodeId = ref<string | null>(null)
  const versionSearch = ref('')
  const expandedBranches = reactive<{ upstream: boolean; downstream: boolean }>({
    upstream: false,
    downstream: false
  })
  const fullGraphOpen = ref(false)

  const summary = computed(() => computeLineageSummary(props.graph))
  const traceView = computed(() =>
    buildLineageTraceView(props.graph, selectedVersionNodeId.value)
  )
  const filteredVersions = computed(() =>
    filterVersionOptions(traceView.value.versions, versionSearch.value)
  )

  const visibleUpstream = computed(() =>
    expandedBranches.upstream
      ? traceView.value.upstream
      : traceView.value.upstream.slice(0, BRANCH_LIMIT)
  )
  const visibleDownstream = computed(() =>
    expandedBranches.downstream
      ? traceView.value.downstream
      : traceView.value.downstream.slice(0, BRANCH_LIMIT)
  )

  const selectedDownloadUrl = computed(() => {
    const selected = traceView.value.selected
    if (!selected?.artifactId || !selected.versionId) return '#'
    return buildArtifactVersionDownloadUrl(selected.artifactId, selected.versionId)
  })

  function applyFocus(): void {
    const focus = props.focus ?? {}
    const hasFocus = Boolean(focus.versionId || focus.artifactId || focus.taskId)
    if (hasFocus) {
      const matched = resolveLineageSelection(props.graph, focus)
      if (matched.versionNodeId) {
        selectedVersionNodeId.value = matched.versionNodeId
        return
      }
    }
    const exists = indexLineageGraph(props.graph).versionNodes.some(
      node => node.id === selectedVersionNodeId.value
    )
    if (exists) return
    selectedVersionNodeId.value = resolveLineageSelection(props.graph, {}).versionNodeId
  }

  watch(selectedVersionNodeId, () => {
    expandedBranches.upstream = false
    expandedBranches.downstream = false
  })

  watch(
    [
      () => props.graph,
      () => props.focus?.taskId,
      () => props.focus?.artifactId,
      () => props.focus?.versionId
    ],
    () => applyFocus(),
    { immediate: true }
  )

  function selectVersion(versionNodeId: string): void {
    if (selectedVersionNodeId.value === versionNodeId) return
    selectedVersionNodeId.value = versionNodeId
  }

  function selectNode(node: ArtifactLineageGraphNode): void {
    if (node.kind === 'version') selectVersion(node.id)
  }

  function toggleBranch(branch: 'upstream' | 'downstream'): void {
    expandedBranches[branch] = !expandedBranches[branch]
  }

  function shortId(value: string): string {
    return value.length > 8 ? value.slice(0, 8) : value
  }

  function formatStandardType(node: ArtifactLineageGraphNode): string {
    return `${node.standard_type}@${node.standard_version ?? 1}`
  }

  function formatSize(bytes: number | null | undefined): string {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '-'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  function formatTime(value: string | null | undefined): string {
    if (!value) return '-'
    return formatTaskDetailTime(value)
  }

  function nodeKindLabel(node: ArtifactLineageGraphNode): string {
    return t(`artifacts.lineage.fullGraph.nodeGroups.${node.kind}`)
  }

  function nodeLabel(node: ArtifactLineageGraphNode): string {
    if (node.kind === 'version' && node.filename) {
      return `${node.filename} v${node.version ?? '-'}`
    }
    return node.label
  }

  async function downloadSelected(): Promise<void> {
    const selected = traceView.value.selected
    if (!selected || !selected.download.canDownload || !selected.artifactId || !selected.versionId) return
    try {
      await triggerProtectedFileDownload({
        url: selectedDownloadUrl.value,
        filename: selected.node.filename || `${selected.versionId}.artifact`
      })
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .artifact-lineage-graph {
    display: grid;
    gap: @spacing-md;
  }

  .lineage-summary {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: @spacing-sm;
  }

  .lineage-summary article {
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .lineage-summary article.is-primary {
    border-color: @primary-color;
  }

  .lineage-summary strong {
    display: block;
    color: @text-primary;
    font-size: @font-size-xl;
    line-height: 1.2;
  }

  .lineage-summary span,
  .lineage-summary small {
    display: block;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .lineage-anomaly {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @warning-color;
    border-radius: @border-radius-md;
    background: @warning-color-light;
    color: @text-primary;
    font-size: @font-size-sm;
  }

  .lineage-anomaly__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: @warning-color;
    color: #fff;
    font-weight: @font-weight-bold;
  }

  .lineage-workspace {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1fr);
    gap: @spacing-sm;
    align-items: start;
  }

  .lineage-panel {
    min-width: 0;
    display: grid;
    gap: @spacing-sm;
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .lineage-panel__title {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
  }

  .lineage-branch-list {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .lineage-node-chip {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 6px 8px;
    border: 1px solid @border-color;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    text-align: left;
    cursor: pointer;
  }

  .lineage-node-chip__kind {
    color: @text-tertiary;
    font-size: @font-size-xs;
    text-transform: uppercase;
  }

  .lineage-node-chip strong {
    color: @text-primary;
    font-size: @font-size-sm;
    overflow-wrap: anywhere;
  }

  .lineage-node-chip small {
    color: @text-tertiary;
    font-size: @font-size-xs;
    overflow-wrap: anywhere;
  }

  .lineage-current {
    gap: @spacing-sm;
  }

  .lineage-current__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .lineage-current__title {
    display: block;
    margin-top: 2px;
    color: @text-primary;
    font-size: @font-size-md;
    overflow-wrap: anywhere;
  }

  .lineage-detail-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: @spacing-xs @spacing-md;
    margin: 0;
  }

  .lineage-detail-grid dt {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .lineage-detail-grid dd {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-sm;
    overflow-wrap: anywhere;
  }

  .lineage-current__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
  }

  .lineage-action-link {
    color: @accent-color;
    font-weight: @font-weight-medium;
    font-size: @font-size-sm;
  }

  .lineage-action-btn {
    padding: 4px 10px;
    border: 1px solid @border-color;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    color: @text-primary;
    font-size: @font-size-xs;
  }

  .lineage-action-btn.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .lineage-blocked-reason {
    color: @warning-color;
    font-size: @font-size-xs;
  }

  .lineage-badge {
    display: inline-block;
    padding: 0 6px;
    border-radius: 10px;
    background: @bg-surface;
    color: @text-secondary;
    font-size: @font-size-xs;
    font-style: normal;
    line-height: 18px;
  }

  .lineage-badge.is-latest {
    background: @success-color;
    color: #fff;
  }

  .lineage-empty-hint,
  .lineage-input-note {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
    line-height: 1.4;
  }

  .lineage-expand-btn {
    justify-self: start;
    padding: 2px 8px;
    border: 1px solid @border-color;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    color: @accent-color;
    font-size: @font-size-xs;
    cursor: pointer;
  }

  .lineage-full-graph-toggle {
    display: flex;
  }

  .mono {
    font-family: monospace;
  }

  @media (max-width: 1200px) {
    .lineage-workspace {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: @screen-sm) {
    .lineage-workspace {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
