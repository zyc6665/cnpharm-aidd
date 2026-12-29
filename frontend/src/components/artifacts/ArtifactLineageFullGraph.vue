<template>
  <section class="lineage-full-graph" data-testid="lineage-full-graph">
    <h3 class="lineage-panel__title">{{ t('artifacts.lineage.fullGraph.title') }}</h3>
    <div class="lineage-grid">
      <div v-for="group in nodeGroups" :key="group.kind" class="lineage-group">
        <h4>{{ t(`artifacts.lineage.fullGraph.nodeGroups.${group.kind}`) }}</h4>
        <article
          v-for="node in group.nodes"
          :key="node.id"
          class="artifact-lineage-node"
          :class="`is-${node.kind}`"
        >
          <span class="node-kind">{{ node.kind }}</span>
          <strong>{{ node.label }}</strong>
          <small v-if="node.standard_type">{{ formatStandardType(node) }}</small>
          <small v-if="node.version_id">version_id: {{ shortId(node.version_id) }}</small>
          <small v-if="node.task_id">task: {{ shortId(node.task_id) }}</small>
          <small v-if="node.workflow_node_id">workflow node: {{ node.workflow_node_id }}</small>
          <small v-if="node.tool_slug">{{ node.tool_slug }}</small>
          <span v-if="node.status" class="lineage-badge">{{ node.status }}</span>
        </article>
      </div>
    </div>

    <section v-if="graph.edges?.length" class="lineage-edges" data-testid="lineage-full-edges">
      <h4>{{ t('artifacts.lineage.fullGraph.edgesTitle', { count: graph.edges.length }) }}</h4>
      <div
        v-for="edge in graph.edges"
        :key="edge.id"
        class="artifact-lineage-edge"
        :class="`is-${edge.kind}`"
        data-testid="lineage-edge-row"
        :data-edge-kind="edge.kind"
      >
        <span class="lineage-badge" :class="`is-edge-${edge.kind}`">{{ edgeKindLabel(edge.kind) }}</span>
        <span>{{ edgeLabel(edge.source) }}</span>
        <span class="edge-arrow">→</span>
        <span>{{ edgeLabel(edge.target) }}</span>
        <span v-if="!nodesById[edge.source] || !nodesById[edge.target]" class="lineage-badge is-blocked">
          {{ t('artifacts.lineage.anomaly.danglingTag') }}
        </span>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import type {
    ArtifactLineageGraph,
    ArtifactLineageGraphEdgeKind,
    ArtifactLineageGraphNode,
    ArtifactLineageGraphNodeKind
  } from '@/types/artifacts'

  const props = defineProps<{
    graph: ArtifactLineageGraph
  }>()

  const { t } = useI18n()

  const nodesById = computed<Record<string, ArtifactLineageGraphNode>>(() => {
    const result: Record<string, ArtifactLineageGraphNode> = {}
    for (const node of props.graph.nodes ?? []) result[node.id] = node
    return result
  })

  const nodeGroups = computed(() => {
    const kinds: ArtifactLineageGraphNodeKind[] = ['artifact', 'version', 'task', 'workflow_node']
    return kinds
      .map(kind => ({
        kind,
        nodes: (props.graph.nodes ?? []).filter(node => node.kind === kind)
      }))
      .filter(group => group.nodes.length > 0)
  })

  function shortId(value: string): string {
    return value.length > 8 ? value.slice(0, 8) : value
  }

  function formatStandardType(node: ArtifactLineageGraphNode): string {
    return `${node.standard_type}@${node.standard_version ?? 1}`
  }

  function nodeLabel(node: ArtifactLineageGraphNode): string {
    if (node.kind === 'version' && node.filename) {
      return `${node.filename} v${node.version ?? '-'}`
    }
    return node.label
  }

  function edgeLabel(nodeId: string): string {
    const node = nodesById.value[nodeId]
    if (!node) return nodeId
    return nodeLabel(node)
  }

  function edgeKindLabel(kind: ArtifactLineageGraphEdgeKind): string {
    const key = `artifacts.lineage.edgeKinds.${kind}`
    const translated = t(key)
    return translated === key ? kind : translated
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .lineage-panel__title {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
  }

  .lineage-full-graph {
    display: grid;
    gap: @spacing-md;
    padding: @spacing-md;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
  }

  .lineage-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: @spacing-md;
    align-items: start;
  }

  .lineage-group {
    min-width: 0;
    display: grid;
    gap: @spacing-sm;
  }

  .lineage-group h4,
  .lineage-edges h4 {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-sm;
  }

  .artifact-lineage-node {
    min-width: 0;
    display: grid;
    gap: 2px;
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-left: 4px solid @primary-color;
    border-radius: @border-radius-md;
    background: @bg-surface;
  }

  .artifact-lineage-node.is-version {
    border-left-color: @success-color;
  }

  .artifact-lineage-node.is-task {
    border-left-color: @warning-color;
  }

  .artifact-lineage-node.is-workflow_node {
    border-left-color: @accent-color;
  }

  .artifact-lineage-node strong,
  .artifact-lineage-node small {
    overflow-wrap: anywhere;
  }

  .artifact-lineage-node small,
  .node-kind {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .node-kind {
    font-weight: @font-weight-bold;
    text-transform: uppercase;
  }

  .lineage-edges {
    display: grid;
    gap: @spacing-xs;
  }

  .artifact-lineage-edge {
    min-width: 0;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr) auto;
    gap: @spacing-sm;
    align-items: center;
    padding: @spacing-xs @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
    font-size: @font-size-xs;
  }

  .artifact-lineage-edge span {
    overflow-wrap: anywhere;
  }

  .edge-arrow {
    color: @text-tertiary;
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

  .lineage-badge.is-blocked {
    background: @error-color-light;
    color: @text-primary;
  }

  @media (max-width: @screen-sm) {
    .artifact-lineage-edge {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
