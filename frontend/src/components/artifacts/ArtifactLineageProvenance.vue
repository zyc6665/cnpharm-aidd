<template>
  <div class="lineage-provenance" data-testid="lineage-provenance">
    <p
      v-if="provenance === 'artifact_fallback'"
      class="lineage-notice is-warning"
      data-testid="lineage-provenance-fallback"
    >
      {{ t('artifacts.lineage.detail.fallbackSource') }}
    </p>
    <p
      v-else-if="provenance === 'unknown'"
      class="lineage-notice is-muted"
      data-testid="lineage-provenance-unknown"
    >
      {{ t('artifacts.lineage.detail.noSource') }}
    </p>
    <p
      v-else
      class="lineage-notice is-info"
      data-testid="lineage-provenance-version"
    >
      {{ t('artifacts.lineage.detail.versionSource') }}
    </p>

    <h4 class="lineage-subtitle">{{ t('artifacts.lineage.provenance.title') }}</h4>
    <div v-if="producedBy.length" class="lineage-provenance-list">
      <div
        v-for="item in producedBy"
        :key="item.taskId ?? item.edge?.id ?? 'task'"
        class="lineage-provenance-item"
        data-testid="lineage-provenance-task"
      >
        <template v-if="item.taskNode && item.taskId">
          <span>{{ item.taskNode.label }}</span>
          <router-link
            data-testid="lineage-task-link"
            :to="taskPath(item.taskId)"
          >{{ t('artifacts.lineage.provenance.viewTask') }}</router-link>
        </template>
        <span v-else class="lineage-notice is-warning" data-testid="lineage-provenance-dangling">
          {{ t('artifacts.lineage.provenance.danglingTask', { taskId: item.taskId ?? '-' }) }}
        </span>
        <span v-if="item.sourceScope === 'artifact_fallback'" class="lineage-badge is-fallback">
          {{ t('artifacts.lineage.badges.fallback') }}
        </span>
      </div>
    </div>
    <p v-else class="lineage-empty-hint" data-testid="lineage-provenance-empty">
      {{ t('artifacts.lineage.provenance.none') }}
    </p>

    <div v-if="workflowNodes.length" class="lineage-workflow-list" data-testid="lineage-workflow-list">
      <h4 class="lineage-subtitle">{{ t('artifacts.lineage.provenance.workflow') }}</h4>
      <div
        v-for="node in workflowNodes"
        :key="node.id"
        class="lineage-workflow-item"
        data-testid="lineage-workflow-node"
      >
        <span>{{ node.workflow_node_id || node.label }}</span>
        <router-link
          v-if="node.workflow_run_id"
          data-testid="lineage-workflow-run-link"
          :to="workflowRunPath(node.workflow_run_id)"
        >{{ t('artifacts.lineage.provenance.viewRun') }}</router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import type { LineageProvenanceScope, LineageTraceProvenance } from '@/domain/artifacts/lineage'
  import type { ArtifactLineageGraphNode } from '@/types/artifacts'

  defineProps<{
    provenance: LineageProvenanceScope
    producedBy: LineageTraceProvenance[]
    workflowNodes: ArtifactLineageGraphNode[]
  }>()

  const { t } = useI18n()

  function taskPath(taskId: string): string {
    return `/tasks/${encodeURIComponent(taskId)}`
  }

  function workflowRunPath(runId: string): string {
    return `/workflow/runs/${encodeURIComponent(runId)}`
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .lineage-provenance {
    display: grid;
    gap: @spacing-xs;
    padding-top: @spacing-xs;
    border-top: 1px solid @border-color-light;
  }

  .lineage-subtitle {
    margin: @spacing-xs 0 0;
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .lineage-notice {
    margin: 0;
    padding: 4px 8px;
    border-radius: @border-radius-sm;
    font-size: @font-size-xs;
    line-height: 1.4;
  }

  .lineage-notice.is-warning {
    background: @warning-color-light;
    color: @text-primary;
  }

  .lineage-notice.is-muted {
    background: @bg-surface;
    color: @text-tertiary;
  }

  .lineage-notice.is-info {
    background: @primary-color-light;
    color: @text-primary;
  }

  .lineage-provenance-list,
  .lineage-workflow-list {
    display: grid;
    gap: 4px;
  }

  .lineage-provenance-item,
  .lineage-workflow-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    font-size: @font-size-xs;
    overflow-wrap: anywhere;
  }

  .lineage-provenance-item a,
  .lineage-workflow-item a {
    color: @accent-color;
    font-weight: @font-weight-medium;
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

  .lineage-badge.is-fallback {
    background: @warning-color-light;
    color: @text-primary;
  }

  .lineage-empty-hint {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
</style>
