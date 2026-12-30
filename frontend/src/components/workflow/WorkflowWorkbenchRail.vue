<template>
  <aside class="workflow-workbench-rail">
    <div class="canvas-preset-selector">
      <span class="rail-kicker">{{ t('workflow.definition.templateLabel') }}</span>
      <a-select
        class="canvas-preset-select"
        data-testid="workflow-preset-select"
        :value="canvasPresetId"
        :options="canvasPresetOptions"
        @change="emit('update:canvasPresetId', $event)"
      />
      <p class="rail-hint">
        {{
          canvasPresetId === 'free-canvas'
            ? t('workflow.workbenchRail.freeCanvasHint')
            : t('workflow.workbenchRail.presetGuideHint')
        }}
      </p>
    </div>

    <div class="rail-advanced-section">
      <button
        type="button"
        class="rail-advanced-toggle"
        data-testid="rail-advanced-tools-toggle"
        :aria-expanded="showAdvancedTools"
        @click="showAdvancedTools = !showAdvancedTools"
      >
        <span>{{ t('workflow.workbenchRail.advancedTools') }}</span>
        <span class="rail-advanced-caret">{{ showAdvancedTools ? '▾' : '▸' }}</span>
      </button>

      <div v-if="showAdvancedTools" class="rail-advanced-body">
        <WorkflowControlNodePalette @add-control-node="emit('add-control-node', $event)" />

        <WorkflowToolPalette
          :search-keyword="toolSearchKeyword"
          :stage-options="stageOptions"
          :input-options="inputOptions"
          :output-options="outputOptions"
          :stage-filter="stageFilter"
          :input-filter="inputFilter"
          :output-filter="outputFilter"
          :tools="tools"
          @update:search-keyword="emit('update:toolSearchKeyword', $event)"
          @update:stage-filter="emit('update:stageFilter', $event)"
          @update:input-filter="emit('update:inputFilter', $event)"
          @update:output-filter="emit('update:outputFilter', $event)"
          @add-tool="emit('add-tool', $event)"
        />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
  import { ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import type { WorkflowStepStatus } from '@/workflow/artifact-types'
  import type { WorkflowCanvasNode, WorkflowCanvasNodeType } from '@/workflow/canvas-types'
  import WorkflowControlNodePalette from './WorkflowControlNodePalette.vue'
  import WorkflowToolPalette from './WorkflowToolPalette.vue'

  interface SelectOption {
    value: string
    label: string
  }

  interface WorkflowWorkbenchRailTool {
    slug: string
    name: string
    description?: string
    category_id?: string
    category?: string
    tags?: Array<{ id?: string; name: string; color?: string }>
    capability?: string
    stage?: string
    resourceProfile?: Record<string, unknown>
  }

  const props = defineProps<{
    canvasPresetId: string
    canvasPresetOptions: SelectOption[]
    nodes: readonly WorkflowCanvasNode[]
    activeNodeId?: string | null
    nodeStatuses: Record<string, WorkflowStepStatus>
    readyCount: number
    blockedCount: number
    runningCount: number
    completedCount: number
    failedCount: number
    toolSearchKeyword: string
    stageFilter?: string
    inputFilter?: string
    outputFilter?: string
    stageOptions: SelectOption[]
    inputOptions: SelectOption[]
    outputOptions: SelectOption[]
    tools: WorkflowWorkbenchRailTool[]
    formatNodeTitle: (key: string) => string
    resolveNodeStatusReason: (nodeId: string) => string
  }>()

  const emit = defineEmits<{
    'update:canvasPresetId': [value: unknown]
    'update:toolSearchKeyword': [value: string]
    'update:stageFilter': [value: string | undefined]
    'update:inputFilter': [value: string | undefined]
    'update:outputFilter': [value: string | undefined]
    'select-node': [nodeId: string]
    'add-control-node': [type: Extract<WorkflowCanvasNodeType, 'condition' | 'map'>]
    'add-tool': [toolSlug: string]
  }>()

  const { t } = useI18n()
  const showAdvancedTools = ref(props.canvasPresetId === 'free-canvas')

  watch(
    () => props.canvasPresetId,
    (next) => {
      showAdvancedTools.value = next === 'free-canvas'
    }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .workflow-workbench-rail {
    min-width: 0;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .canvas-preset-selector {
    flex-shrink: 0;
    padding: @spacing-md;
    border-bottom: 1px solid @border-color-light;
  }

  .rail-kicker {
    display: block;
    margin-bottom: @spacing-xs;
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
    font-weight: 800;
    letter-spacing: 0;
    text-transform: uppercase;
  }

  .canvas-preset-select {
    width: 100%;
  }

  .rail-hint {
    margin: @spacing-xs 0 0;
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
    line-height: 1.5;
  }

  .rail-advanced-section {
    min-height: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
  }

  .rail-advanced-toggle {
    flex-shrink: 0;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: @spacing-sm @spacing-md;
    border: 0;
    border-bottom: 1px solid @border-color-light;
    background: @bg-elevated;
    color: @text-color-light-primary;
    font-size: @font-size-xs;
    font-weight: 700;
    cursor: pointer;
    text-align: left;
  }

  .rail-advanced-toggle:hover {
    background: @primary-color-light;
  }

  .rail-advanced-caret {
    color: @text-color-light-tertiary;
    font-size: 12px;
  }

  .rail-advanced-body {
    min-height: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
</style>
