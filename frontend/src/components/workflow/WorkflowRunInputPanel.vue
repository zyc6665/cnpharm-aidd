<template>
  <div class="workflow-run-input-panel">
    <div class="run-input-header">
      <span>{{ t('workflow.canvasPresets.requiredInputs') }}</span>
      <a-button
        v-if="displayRequirements.length > 0"
        size="small"
        :disabled="autoFillDisabled"
        @click="emit('auto-fill')"
      >
        {{ t('workflow.canvasPresets.autoFillInputs') }}
      </a-button>
    </div>
    <a-empty
      v-if="displayRequirements.length === 0"
      class="run-input-empty"
      :description="t('workflow.canvasPresets.emptyRunInputs')"
    />
    <div v-else class="run-input-grid">
      <div
        v-for="requirement in displayRequirements"
        :key="requirement.key"
        class="run-input-field"
        :data-testid="`workflow-input-field-${requirement.key}`"
      >
        <div class="run-input-label-row">
          <span class="run-input-label">{{ resolveRequirementLabel(requirement) }}</span>
          <a-tag v-if="requirement.optional" class="run-input-optional-tag">
            {{ t('workflow.guidedRun.optionalTag') }}
          </a-tag>
        </div>

        <ToolInputSourceSelector
          :model-value="resolveSourceMode(requirement)"
          :options="sourceOptions"
          :test-id="`workflow-input-source-${requirement.key}`"
          :root-test-id="`workflow-input-source-${requirement.key}-root`"
          :source-empty="isProjectSourceEmpty(requirement)"
          :empty-hint="projectEmptyHint"
          @update:model-value="(value: string) => setSourceMode(requirement.key, value)"
        >
          <template #project>
            <a-select
              :value="selections[requirement.key]"
              :options="resolveOptions(requirement.semanticType)"
              :placeholder="t('workflow.canvasPresets.selectInputArtifact')"
              :loading="loading"
              allow-clear
              show-search
              option-filter-prop="label"
              @change="emit('select', requirement.key, $event)"
            />
          </template>
          <template #upload>
            <div class="run-input-upload-row">
              <a-upload
                :show-upload-list="false"
                :accept="resolveAccept(requirement)"
                :before-upload="(file: File) => beforeUpload(requirement.key, file)"
              >
                <a-button
                  size="small"
                  :disabled="!canUpload"
                  :loading="uploadingKey === requirement.key"
                >
                  {{
                    t(
                      uploadingKey === requirement.key
                        ? 'workflow.canvasPresets.uploadingInput'
                        : 'workflow.canvasPresets.uploadInput'
                    )
                  }}
                </a-button>
              </a-upload>
              <span
                v-if="resolveSelectedUploadLabel(requirement)"
                class="run-input-uploaded-chip"
                :data-testid="`workflow-input-selected-${requirement.key}`"
              >
                <span>{{ t('workflow.guidedRun.uploadSelectedFile', { name: resolveSelectedUploadLabel(requirement) }) }}</span>
                <button
                  type="button"
                  class="run-input-clear-btn"
                  @click="emit('select', requirement.key, undefined)"
                >
                  {{ t('workflow.guidedRun.clearSelection') }}
                </button>
              </span>
            </div>
          </template>
        </ToolInputSourceSelector>

        <p
          v-if="requirement.hint"
          class="run-input-hint"
          :class="{ 'is-warning': requirement.hintTone === 'warning' }"
        >
          {{ requirement.hint }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, reactive } from 'vue'
  import { useI18n } from 'vue-i18n'
  import ToolInputSourceSelector from '@/components/tools/ToolInputSourceSelector.vue'
  import { getStandardInputAccept, getStandardArtifactTypeLabelKey } from '@/domain/tools'
  import { buildToolInputSourceOptions, toolSourceOption } from '@/domain/tools/input-sources'
  import type { WorkflowArtifactSemanticType } from '@/workflow/artifact-types'
  import type { WorkflowInputRequirement } from '@/workflow/workflow-definitions'

  const props = defineProps<{
    requirements: string[]
    artifactRequirements?: WorkflowInputRequirement[]
    selections: Record<string, string | undefined>
    optionsBySemanticType: Record<string, Array<{ value: string; label: string }>>
    loading?: boolean
    autoFillDisabled?: boolean
    canUpload?: boolean
    uploadingKey?: string | null
    hasProject?: boolean
    selectedFileNames?: Record<string, string | undefined>
  }>()

  const emit = defineEmits<{
    'auto-fill': []
    select: [semanticType: string, artifactId: string | undefined]
    upload: [semanticType: string, file: File]
  }>()

  const { t, te } = useI18n()

  const sourceOptions = computed(() =>
    buildToolInputSourceOptions([
      toolSourceOption('project'),
      toolSourceOption('upload')
    ])
  )

  const sourceModeByKey = reactive<Record<string, 'project' | 'upload'>>({})

  const displayRequirements = computed<WorkflowInputRequirement[]>(() => {
    if (props.artifactRequirements?.length) {
      return [...props.artifactRequirements]
    }

    return props.requirements.map(semanticType => ({
      key: semanticType,
      semanticType,
      label: semanticType
    }))
  })

  const projectEmptyHint = computed(() =>
    props.hasProject === false
      ? t('workflow.guidedRun.noProjectContextHint')
      : t('workflow.guidedRun.noProjectDataHint')
  )

  function resolveRequirementLabel(requirement: WorkflowInputRequirement): string {
    if (requirement.label && requirement.label !== requirement.semanticType) {
      return requirement.label
    }
    const labelKey = getStandardArtifactTypeLabelKey(requirement.semanticType)
    if (labelKey && te(labelKey)) {
      return t(labelKey)
    }
    return requirement.label || requirement.semanticType
  }

  function resolveOptions(semanticType: string) {
    return props.optionsBySemanticType[semanticType] ?? []
  }

  function resolveSourceMode(requirement: WorkflowInputRequirement): 'project' | 'upload' {
    const explicit = sourceModeByKey[requirement.key]
    if (explicit) return explicit

    const selected = props.selections[requirement.key]
    if (selected?.startsWith('artifact_version:')) return 'project'
    if (props.selectedFileNames?.[requirement.key]) return 'upload'
    if (props.hasProject === false && resolveOptions(requirement.semanticType).length === 0) {
      return 'upload'
    }
    return resolveOptions(requirement.semanticType).length > 0 ? 'project' : 'upload'
  }

  function setSourceMode(key: string, value: string) {
    if (value === 'project' || value === 'upload') {
      sourceModeByKey[key] = value
    }
  }

  function isProjectSourceEmpty(requirement: WorkflowInputRequirement): boolean {
    if (resolveSourceMode(requirement) !== 'project') return false
    if (props.loading) return false
    return resolveOptions(requirement.semanticType).length === 0
  }

  function resolveAccept(requirement: WorkflowInputRequirement): string | undefined {
    if (requirement.accept) return requirement.accept
    return getStandardInputAccept({
      name: requirement.slotName ?? requirement.key,
      type: requirement.semanticType as WorkflowArtifactSemanticType,
      required: !requirement.optional
    })
  }

  function resolveSelectedUploadLabel(requirement: WorkflowInputRequirement): string | undefined {
    const customName = props.selectedFileNames?.[requirement.key]
    if (customName) return customName
    const selected = props.selections[requirement.key]
    if (!selected || selected.startsWith('artifact_version:')) return undefined
    const matched = resolveOptions(requirement.semanticType).find(option => option.value === selected)
    return matched?.label ?? selected
  }

  function beforeUpload(semanticType: string, file: File) {
    sourceModeByKey[semanticType] = 'upload'
    emit('upload', semanticType, file)
    return false
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .workflow-run-input-panel {
    padding: @spacing-md;
    margin-bottom: @spacing-md;
    border: 1px solid @border-color-hover;
    border-radius: @border-radius-md;
    background: @bg-surface;
    box-shadow: @shadow-sm;
  }

  .run-input-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-sm;
  }

  .run-input-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: @spacing-md;
  }

  .run-input-empty {
    padding: @spacing-lg @spacing-sm;
  }

  .run-input-field {
    display: grid;
    gap: @spacing-xs;
    align-content: start;
    min-width: 0;
  }

  .run-input-field :deep(.ant-select) {
    width: 100%;
    max-width: 100%;
  }

  .run-input-label-row {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .run-input-label {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
    font-weight: 600;
  }

  .run-input-optional-tag {
    margin-inline-end: 0;
    font-size: @font-size-xs;
  }

  .run-input-upload-row {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .run-input-uploaded-chip {
    display: inline-flex;
    align-items: center;
    gap: @spacing-xs;
    font-size: @font-size-xs;
    color: @text-color-light-secondary;
  }

  .run-input-clear-btn {
    border: 0;
    padding: 0;
    background: transparent;
    color: @primary-color;
    cursor: pointer;
    font-size: @font-size-xs;
  }

  .run-input-hint {
    margin: 0;
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
    line-height: 1.45;
  }

  .run-input-hint.is-warning {
    color: @warning-color;
    font-weight: 600;
  }
</style>
