<template>
  <section class="workflow-guided-view" data-testid="workflow-guided-view">
    <div class="guided-hero">
      <div class="guided-hero__main">
        <div class="guided-hero__preset-row">
          <span class="guided-kicker">{{ t('workflow.definition.templateLabel') }}</span>
          <a-select
            class="guided-preset-select"
            data-testid="workflow-preset-select"
            :value="canvasPresetId"
            :options="canvasPresetOptions"
            @change="emit('update:canvasPresetId', $event)"
          />
          <a-tag v-if="isProjectScoped" color="blue">{{ t('workflow.definition.projectScoped') }}</a-tag>
        </div>
        <h2 class="guided-title">{{ presetName }}</h2>
        <p v-if="presetDescription" class="guided-subtitle">{{ presetDescription }}</p>
      </div>

      <div class="guided-hero__actions">
        <a-button data-testid="switch-to-canvas-mode" @click="emit('switch-to-canvas')">
          {{ t('workflow.viewMode.switchToCanvas') }}
        </a-button>
      </div>
    </div>

    <div class="guided-pipeline-strip" :aria-label="t('workflow.guidedRun.pipelineFlowLabel')">
      <template v-for="(stage, index) in pipelineStages" :key="stage.key">
        <div v-if="stage.kind === 'parallel'" class="guided-pipeline-parallel">
          <span class="guided-pipeline-parallel__label">{{ t('workflow.guidedRun.pipelineParallelLabel') }}</span>
          <div class="guided-pipeline-parallel__branches">
            <div v-for="branch in stage.branches" :key="branch.key" class="guided-pipeline-branch">
              <template v-for="(node, nodeIndex) in branch.nodes" :key="node.id">
                <span
                  class="guided-pipeline-pill"
                  :class="isNodeSkipped(node.id) ? 'is-skipped' : `is-${nodeStatuses[node.id] ?? 'idle'}`"
                  :data-skipped="isNodeSkipped(node.id) ? 'true' : undefined"
                >
                  {{ formatNodeTitle(node.titleKey) }}<template v-if="isNodeSkipped(node.id)">（{{ t('workflow.guidedRun.skippedTag') }}）</template>
                </span>
                <span v-if="nodeIndex < branch.nodes.length - 1" class="guided-pipeline-arrow" aria-hidden="true">→</span>
              </template>
            </div>
          </div>
        </div>
        <span
          v-else
          class="guided-pipeline-pill"
          :class="isNodeSkipped(stage.node.id) ? 'is-skipped' : `is-${nodeStatuses[stage.node.id] ?? 'idle'}`"
          :data-skipped="isNodeSkipped(stage.node.id) ? 'true' : undefined"
        >
          {{ formatNodeTitle(stage.node.titleKey) }}<template v-if="isNodeSkipped(stage.node.id)">（{{ t('workflow.guidedRun.skippedTag') }}）</template>
        </span>
        <span v-if="index < pipelineStages.length - 1" class="guided-pipeline-arrow" aria-hidden="true">→</span>
      </template>
    </div>

    <div class="guided-steps">
      <article class="guided-step-card">
        <header class="guided-step-card__header">
          <div>
            <h3>{{ t('workflow.guidedRun.step1Title') }}</h3>
            <p>{{ t('workflow.guidedRun.step1Desc') }}</p>
          </div>
        </header>
        <div class="guided-step-card__body">
          <WorkflowRunInputPanel
            v-if="mergedInputRequirements.length"
            :requirements="mergedInputRequirements.map(item => item.key)"
            :artifact-requirements="mergedInputRequirements"
            :selections="inputSelections"
            :options-by-semantic-type="optionsBySemanticType"
            :loading="inputOptionsLoading"
            :auto-fill-disabled="inputOptionsLoading || !hasInputOptions"
            :can-upload="canUpload"
            :uploading-key="uploadingKey"
            :has-project="isProjectScoped"
            :selected-file-names="selectedFileNames"
            @auto-fill="emit('auto-fill')"
            @select="(key, value) => emit('select-input', key, value)"
            @upload="(key, file) => emit('upload-input', key, file)"
          />
          <p v-else class="guided-muted">{{ t('workflow.guidedRun.noInputsRequired') }}</p>
        </div>
      </article>

      <article class="guided-step-card">
        <header class="guided-step-card__header">
          <div>
            <h3>{{ t('workflow.guidedRun.step2Title') }}</h3>
            <p>{{ t('workflow.guidedRun.step2Desc') }}</p>
          </div>
          <a-tag>{{ t('workflow.guidedRun.stepCount', { count: activeToolNodes.length }) }}</a-tag>
        </header>
        <div class="guided-step-card__body guided-tool-list">
          <div
            v-for="(node, index) in toolNodes"
            :key="node.id"
            class="guided-tool-item"
            :class="{
              'is-expanded': expandedNodeId === node.id && !isNodeSkipped(node.id),
              'is-skipped': isNodeSkipped(node.id)
            }"
          >
            <div class="guided-tool-item__summary-row">
              <button
                type="button"
                class="guided-tool-item__summary"
                :data-testid="`guided-step-toggle-${node.id}`"
                :aria-expanded="expandedNodeId === node.id && !isNodeSkipped(node.id)"
                :disabled="isNodeSkipped(node.id)"
                @click="toggleStep(node.id)"
              >
                <span class="guided-tool-item__index">{{ index + 1 }}</span>
                <span class="guided-tool-item__copy">
                  <span class="guided-tool-item__title-row">
                    <strong>{{ formatNodeTitle(node.titleKey) }}</strong>
                    <a-tag v-if="isNodeSkipped(node.id)">
                      {{ t('workflow.guidedRun.skippedTag') }}
                    </a-tag>
                    <a-tag v-else-if="isTemplateDockWarningNode(node.id)" color="orange">
                      {{ t('workflow.guidedRun.templateDockMissingRefTag') }}
                    </a-tag>
                    <a-tag v-else-if="isToolUnavailable(node.id)" color="orange">
                      {{ t('workflow.guidedRun.draftTag') }}
                    </a-tag>
                  </span>
                  <span v-if="isNodeSkipped(node.id)" class="guided-tool-item__desc">
                    {{ t('workflow.guidedRun.skippedHint') }}
                  </span>
                  <span v-else-if="isTemplateDockWarningNode(node.id)" class="guided-tool-item__desc is-warning">
                    {{ t('workflow.guidedRun.templateDockMissingRefWarning') }}
                  </span>
                  <span v-else-if="node.descriptionKey" class="guided-tool-item__desc">
                    {{ formatNodeTitle(node.descriptionKey) }}
                  </span>
                </span>
                <span class="guided-tool-item__right">
                  <WorkflowNodeStatusBadge
                    v-if="!isNodeSkipped(node.id) && !isToolUnavailable(node.id)"
                    :status="nodeStatuses[node.id] ?? 'idle'"
                  />
                  <span v-if="!isNodeSkipped(node.id)" class="guided-tool-item__action">
                    {{ expandedNodeId === node.id ? t('workflow.guidedRun.collapseStep') : t('workflow.guidedRun.expandStep') }}
                  </span>
                </span>
              </button>

              <div class="guided-tool-item__skip-slot">
                <label
                  v-if="isSkippablePresetNode(node.id)"
                  class="guided-tool-item__skip-control"
                  :data-testid="`guided-step-skip-wrap-${node.id}`"
                >
                  <a-switch
                    size="small"
                    :checked="isNodeSkipped(node.id)"
                    :data-testid="`guided-step-skip-${node.id}`"
                    @change="(checked: boolean | string | number) => handleToggleSkip(node.id, Boolean(checked))"
                  />
                  <span>{{ t('workflow.guidedRun.skipStep') }}</span>
                </label>
              </div>
            </div>

            <div v-if="expandedNodeId === node.id && !isNodeSkipped(node.id)" class="guided-tool-item__panel">
              <WorkflowNodeRunPanel
                :node-id="node.id"
                :project-id="projectId"
                :selected-tool-slug="resolveNodeToolSlug(node)"
                :available-tools="availableTools"
                :recommended-artifacts="[]"
                :parameters-only="true"
                :auto-box-source="resolveGuidedNodeAutoBoxSource(node.id)"
              />
            </div>
          </div>
        </div>
      </article>

      <article class="guided-step-card guided-step-card--run">
        <header class="guided-step-card__header">
          <div>
            <h3>{{ t('workflow.guidedRun.step3Title') }}</h3>
            <p>{{ t('workflow.guidedRun.step3Desc') }}</p>
          </div>
          <span class="guided-ready-summary">
            {{ t('workflow.guidedRun.readySummary', { ready: readyCount, blocked: blockedCount }) }}
          </span>
        </header>
        <div class="guided-run-bar">
          <a-space size="small" wrap>
            <a-input
              class="guided-name-input"
              :value="workflowName"
              :placeholder="t('workflow.definition.namePlaceholder')"
              @update:value="emit('update:workflowName', $event)"
            />
            <a-button :loading="saving" @click="emit('save')">
              {{ t('workflow.definition.save') }}
            </a-button>
          </a-space>
          <a-button
            type="primary"
            size="large"
            data-testid="guided-start-full-run"
            :disabled="running"
            :loading="running"
            @click="emit('run')"
          >
            {{ t('workflow.definition.startFullRun') }}
          </a-button>
        </div>
      </article>

      <article v-if="activeRun || reportRows.length" class="guided-step-card">
        <header class="guided-step-card__header">
          <div>
            <h3>{{ t('workflow.guidedRun.runResultsTitle') }}</h3>
          </div>
        </header>
        <div class="guided-step-card__body guided-results-body">
          <WorkflowRunStatusPanel
            v-if="activeRun"
            :run="activeRun"
            :syncing="syncingRun"
            :canceling="cancelingRun"
            :retrying-node-id="retryingNodeId"
            @sync="emit('sync-run')"
            @cancel="emit('cancel-run')"
            @retry-node="emit('retry-node', $event)"
          />
          <WorkflowResultsReportPanel :workflow-name="workflowName" :rows="reportRows" :project-id="projectId" />
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import type { WorkflowRun } from '@/types/models'
  import type { WorkflowArtifactSemanticType, WorkflowStepStatus } from '@/workflow/artifact-types'
  import type { WorkflowCanvasNode, WorkflowCanvasPreset } from '@/workflow/canvas-types'
  import type { WorkflowInputRequirement } from '@/workflow/workflow-definitions'
  import type { WorkflowReportRow } from '@/workflow/report'
  import { resolveWorkflowLabel } from '@/workflow/i18n-utils'
  import { getWorkflowCanvasPresetById } from '@/workflow/canvas-presets'
  import {
    inferSkippedNodeIdsFromCanvas,
    isSkippablePresetNode,
    isVinaReceptorPrepHintNeeded,
    listPresetOptionalDirectInputs
  } from '@/workflow/guided-step-overrides'
  import { getStandardArtifactTypeLabelKey } from '@/domain/tools'
  import type { WorkflowAvailableTool } from '@/composables/useWorkflowNodeSelectedTool'
  import WorkflowNodeRunPanel from './WorkflowNodeRunPanel.vue'
  import WorkflowNodeStatusBadge from './WorkflowNodeStatusBadge.vue'
  import WorkflowResultsReportPanel from './WorkflowResultsReportPanel.vue'
  import WorkflowRunInputPanel from './WorkflowRunInputPanel.vue'
  import WorkflowRunStatusPanel from './WorkflowRunStatusPanel.vue'

  interface SelectOption {
    value: string
    label: string
  }

  const props = defineProps<{
    preset: WorkflowCanvasPreset
    canvasPresetId: string
    canvasPresetOptions: SelectOption[]
    workflowName: string
    projectId?: string | null
    isProjectScoped?: boolean
    nodeStatuses: Record<string, WorkflowStepStatus>
    readyCount: number
    blockedCount: number
    selectedToolByNode: Record<string, string | undefined>
    nodeFormDrafts?: Record<string, Record<string, unknown>>
    availableTools: WorkflowAvailableTool[]
    inputRequirements: WorkflowArtifactSemanticType[]
    artifactRequirements: WorkflowInputRequirement[]
    inputSelections: Record<string, string | undefined>
    optionsBySemanticType: Record<string, Array<{ value: string; label: string }>>
    inputOptionsLoading: boolean
    hasInputOptions: boolean
    canUpload: boolean
    uploadingKey?: string | null
    selectedFileNames?: Record<string, string | undefined>
    saving: boolean
    running: boolean
    activeRun?: WorkflowRun | null
    syncingRun: boolean
    cancelingRun: boolean
    retryingNodeId?: string | null
    reportRows: WorkflowReportRow[]
    formatNodeTitle: (key: string) => string
  }>()

  const emit = defineEmits<{
    'update:canvasPresetId': [value: unknown]
    'update:workflowName': [value: string]
    'switch-to-canvas': []
    'auto-fill': []
    'select-input': [key: string, value: string | undefined]
    'upload-input': [key: string, file: File]
    'toggle-skip-step': [nodeId: string, skipped: boolean]
    save: []
    run: []
    'sync-run': []
    'cancel-run': []
    'retry-node': [nodeId: string]
  }>()

  const { t, te } = useI18n()
  const expandedNodeId = ref<string | null>(null)

  const presetName = computed(() =>
    resolveWorkflowLabel(props.preset.nameKey, t, te, t('workflow.workbenchHeader.titleFallback'))
  )
  const presetDescription = computed(() =>
    props.preset.descriptionKey ? resolveWorkflowLabel(props.preset.descriptionKey, t, te, '') : ''
  )
  const basePreset = computed(
    () => getWorkflowCanvasPresetById(props.canvasPresetId) ?? props.preset
  )
  const skippedNodeIdSet = computed(
    () => new Set(inferSkippedNodeIdsFromCanvas(basePreset.value, props.preset.nodes))
  )
  type PipelineStage =
    | { kind: 'node'; key: string; node: WorkflowCanvasNode }
    | { kind: 'parallel'; key: string; branches: Array<{ key: string; nodes: WorkflowCanvasNode[] }> }

  const pipelineStages = computed<PipelineStage[]>(() => {
    const nodes = basePreset.value.nodes
    const byId = new Map(nodes.map(node => [node.id, node]))
    const pick = (...ids: string[]) => ids.map(id => byId.get(id)).filter((n): n is WorkflowCanvasNode => Boolean(n))
    if (basePreset.value.id === 'aidd-template') {
      return [
        ...pick('input-protein', 'tool-protein-preparation', 'tool-pocket-exploration', 'tool-molecule-generation').map(
          node => ({ kind: 'node' as const, key: node.id, node })
        ),
        {
          kind: 'parallel',
          key: 'denovo-eval-parallel',
          branches: [
            { key: 'dock', nodes: pick('tool-docking') },
            { key: 'admet', nodes: pick('tool-rdkit-properties', 'tool-molp-pc-admet') }
          ].filter(branch => branch.nodes.length > 0)
        },
        ...pick('result-summary').map(node => ({ kind: 'node' as const, key: node.id, node }))
      ]
    }
    if (basePreset.value.id === 'fragment-template-docking-template') {
      return [
        ...pick('input-protein', 'tool-protein-preparation', 'tool-fragment-generation').map(
          node => ({ kind: 'node' as const, key: node.id, node })
        ),
        {
          kind: 'parallel',
          key: 'fragment-eval-parallel',
          branches: [
            { key: 'template-dock', nodes: pick('tool-template-docking') },
            { key: 'admet', nodes: pick('tool-rdkit-properties', 'tool-molp-pc-admet') }
          ].filter(branch => branch.nodes.length > 0)
        },
        ...pick('result-summary').map(node => ({ kind: 'node' as const, key: node.id, node }))
      ]
    }
    return nodes.map(node => ({ kind: 'node' as const, key: node.id, node }))
  })
  const toolNodes = computed(() =>
    basePreset.value.nodes.filter(node => node.type === 'tool')
  )
  const activeToolNodes = computed(() =>
    toolNodes.value.filter(node => !skippedNodeIdSet.value.has(node.id))
  )
  const isTemplateDockMissingRef = computed(() => {
    if (basePreset.value.id !== 'fragment-template-docking-template') return false
    if (!skippedNodeIdSet.value.has('tool-protein-preparation')) return false
    if (props.inputSelections['ligand_structure@1']) return false
    const dockNode = basePreset.value.nodes.find(node => node.id === 'tool-template-docking')
    if (!dockNode) return false
    const slug = resolveNodeToolSlug(dockNode)
    if (slug !== 'gnina-docking') return false
    const mode = props.nodeFormDrafts?.['tool-template-docking']?.mode
    return !mode || mode === 'template_dock'
  })
  const vinaReceptorHint = computed(() =>
    isVinaReceptorPrepHintNeeded(basePreset.value, skippedNodeIdSet.value, props.selectedToolByNode)
      ? t('workflow.guidedRun.vinaReceptorHint')
      : undefined
  )
  const mergedInputRequirements = computed<WorkflowInputRequirement[]>(() => {
    const byKey = new Map<string, WorkflowInputRequirement>()
    for (const item of props.artifactRequirements) {
      const labelKey = getStandardArtifactTypeLabelKey(item.semanticType)
      const hint =
        item.semanticType === 'protein_structure@1' ? vinaReceptorHint.value : item.hint
      byKey.set(item.key, {
        ...item,
        label: labelKey && te(labelKey) ? t(labelKey) : item.label,
        hint,
        hintTone: item.semanticType === 'protein_structure@1' && vinaReceptorHint.value ? 'warning' : item.hintTone
      })
    }
    for (const semanticType of props.inputRequirements) {
      if (byKey.has(semanticType)) continue
      const labelKey = getStandardArtifactTypeLabelKey(semanticType)
      byKey.set(semanticType, {
        key: semanticType,
        semanticType,
        label: labelKey && te(labelKey) ? t(labelKey) : semanticType,
        hint: semanticType === 'protein_structure@1' ? vinaReceptorHint.value : undefined,
        hintTone: semanticType === 'protein_structure@1' && vinaReceptorHint.value ? 'warning' : undefined
      })
    }
    for (const opt of listPresetOptionalDirectInputs(basePreset.value, skippedNodeIdSet.value)) {
      if (byKey.has(opt.key)) continue
      const missingRefWarning = opt.key === 'ligand_structure@1' && isTemplateDockMissingRef.value
      byKey.set(opt.key, {
        key: opt.key,
        semanticType: opt.semanticType,
        label: t(opt.labelKey),
        accept: opt.accept,
        optional: true,
        hint: missingRefWarning ? t('workflow.guidedRun.templateDockMissingRefWarning') : t(opt.hintKey),
        hintTone: missingRefWarning ? 'warning' : 'info'
      })
    }
    return [...byKey.values()]
  })

  function isTemplateDockWarningNode(nodeId: string): boolean {
    return nodeId === 'tool-template-docking' && isTemplateDockMissingRef.value
  }

  const POCKET_TARGET_SLOTS = new Set(['binding_pocket', 'pocket'])

  function resolveGuidedNodeAutoBoxSource(nodeId: string): 'template_ligand' | 'binding_pocket' | null {
    const incoming = basePreset.value.edges.filter(edge => edge.target === nodeId)
    const hasTemplateLigandEdge = incoming.some(edge =>
      edge.artifactType === 'ligand_structure@1' &&
      edge.targetSlot === 'template_ligand' &&
      (!skippedNodeIdSet.value.has(edge.source) || Boolean(props.inputSelections['ligand_structure@1']))
    )
    if (hasTemplateLigandEdge) return 'template_ligand'
    if (nodeId === 'tool-template-docking' && Boolean(props.inputSelections['ligand_structure@1'])) {
      return 'template_ligand'
    }
    const hasPocketEdge = incoming.some(edge =>
      edge.artifactType === 'binding_pocket@1' &&
      POCKET_TARGET_SLOTS.has(edge.targetSlot ?? '') &&
      (!skippedNodeIdSet.value.has(edge.source) || Boolean(props.inputSelections['binding_pocket@1']))
    )
    if (hasPocketEdge) return 'binding_pocket'
    return null
  }

  watch(
    () => props.preset.id,
    () => {
      expandedNodeId.value = null
    }
  )

  function isNodeSkipped(nodeId: string): boolean {
    return skippedNodeIdSet.value.has(nodeId)
  }

  function handleToggleSkip(nodeId: string, skipped: boolean) {
    if (skipped && expandedNodeId.value === nodeId) {
      expandedNodeId.value = null
    }
    emit('toggle-skip-step', nodeId, skipped)
  }

  function resolveNodeToolSlug(node: WorkflowCanvasNode): string | null {
    return props.selectedToolByNode[node.id] ?? node.toolSlugs?.[0] ?? null
  }

  function isToolUnavailable(nodeId: string): boolean {
    if (!props.availableTools.length) return false
    const node = toolNodes.value.find(item => item.id === nodeId)
    if (!node) return false
    const slug = resolveNodeToolSlug(node)
    if (!slug) return false
    return !props.availableTools.some(tool => tool.slug === slug)
  }

  function toggleStep(nodeId: string) {
    if (isNodeSkipped(nodeId)) return
    expandedNodeId.value = expandedNodeId.value === nodeId ? null : nodeId
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .workflow-guided-view {
    display: grid;
    gap: @spacing-md;
    padding: @spacing-md;
    background: @bg-surface;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
  }

  .guided-hero {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-md;
    flex-wrap: wrap;
  }

  .guided-hero__main {
    min-width: 0;
    display: grid;
    gap: @spacing-xs;
  }

  .guided-hero__preset-row {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .guided-kicker {
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
    font-weight: 800;
  }

  .guided-preset-select {
    min-width: 240px;
  }

  .guided-title {
    margin: 0;
    color: @text-color-light-primary;
    font-size: @font-size-xl;
    font-weight: 800;
    line-height: 1.25;
  }

  .guided-subtitle {
    margin: 0;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .guided-pipeline-strip {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
    padding: @spacing-sm @spacing-md;
    border-radius: @border-radius-sm;
    background: @bg-light-secondary;
    border: 1px solid @border-color-light;
  }

  .guided-pipeline-pill {
    display: inline-flex;
    align-items: center;
    padding: 3px @spacing-sm;
    border-radius: 999px;
    background: @bg-surface;
    border: 1px solid @border-color-hover;
    color: @text-color-light-primary;
    font-size: @font-size-xs;
    font-weight: 600;
  }

  .guided-pipeline-pill.is-ready {
    border-color: rgba(59, 130, 246, 0.35);
    color: @primary-color;
  }

  .guided-pipeline-pill.is-completed {
    border-color: rgba(16, 185, 129, 0.4);
    color: @success-color;
  }

  .guided-pipeline-pill.is-failed {
    border-color: rgba(239, 68, 68, 0.4);
    color: @error-color;
  }

  .guided-pipeline-pill.is-skipped {
    opacity: 0.6;
    background: @bg-light-secondary;
    color: @text-color-light-tertiary;
    text-decoration: line-through;
    border-style: dashed;
  }

  .guided-pipeline-arrow {
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
  }

  .guided-pipeline-parallel {
    display: inline-flex;
    align-items: center;
    gap: @spacing-xs;
    padding: 4px 8px;
    border: 1px dashed @accent-color-border;
    border-radius: @border-radius-sm;
    background: @bg-surface;
  }

  .guided-pipeline-parallel__label {
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
    font-weight: 700;
    white-space: nowrap;
  }

  .guided-pipeline-parallel__branches {
    display: grid;
    gap: 4px;
  }

  .guided-pipeline-branch {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .guided-steps {
    display: grid;
    gap: @spacing-md;
  }

  .guided-step-card {
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
    background: @bg-elevated;
    overflow: hidden;
  }

  .guided-step-card__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-md;
    padding: @spacing-md;
    border-bottom: 1px solid @border-color-light;
    background: @bg-surface;
  }

  .guided-step-card__header h3 {
    margin: 0;
    color: @text-color-light-primary;
    font-size: @font-size-md;
    font-weight: 800;
  }

  .guided-step-card__header p {
    margin: 4px 0 0;
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
  }

  .guided-step-card__body {
    padding: @spacing-md;
  }

  .guided-muted {
    margin: 0;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .guided-tool-list {
    display: grid;
    gap: @spacing-xs;
  }

  .guided-tool-item {
    border: 1px solid @border-color-light;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    overflow: hidden;
  }

  .guided-tool-item.is-expanded {
    border-color: @accent-color-border;
  }

  .guided-tool-item.is-skipped {
    opacity: 0.72;
    background: @bg-light-secondary;
  }

  .guided-tool-item__summary-row {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    padding-right: @spacing-md;
  }

  .guided-tool-item__summary {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    padding: @spacing-sm @spacing-md;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .guided-tool-item__summary:disabled {
    cursor: default;
  }

  .guided-tool-item__summary:not(:disabled):hover {
    background: @bg-light-secondary;
  }

  .guided-tool-item__skip-slot {
    flex: 0 0 132px;
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }

  .guided-tool-item__skip-control {
    display: inline-flex;
    align-items: center;
    gap: @spacing-xs;
    font-size: @font-size-xs;
    color: @text-color-light-secondary;
    white-space: nowrap;
    cursor: pointer;
  }

  .guided-tool-item__desc.is-warning {
    color: @warning-color;
    white-space: normal;
  }

  .guided-tool-item__index {
    flex: 0 0 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: @primary-color-light;
    color: @primary-color;
    font-size: @font-size-xs;
    font-weight: 800;
  }

  .guided-tool-item__copy {
    flex: 1 1 auto;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  .guided-tool-item__title-row {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .guided-tool-item__desc {
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .guided-tool-item__right {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: @spacing-sm;
  }

  .guided-tool-item__action {
    color: @primary-color;
    font-size: @font-size-xs;
    font-weight: 700;
  }

  .guided-tool-item__panel {
    padding: @spacing-md;
    border-top: 1px solid @border-color-light;
    background: @bg-light-secondary;
  }

  .guided-ready-summary {
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
    font-weight: 700;
    white-space: nowrap;
  }

  .guided-run-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-md;
    flex-wrap: wrap;
    padding: @spacing-md;
  }

  .guided-name-input {
    width: 240px;
  }

  .guided-results-body {
    display: grid;
    gap: @spacing-md;
  }
</style>
