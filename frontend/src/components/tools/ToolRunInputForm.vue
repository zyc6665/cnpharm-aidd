<template>
  <div class="tool-run-input-form">
    <StandardArtifactInputs
      v-if="showStandardArtifactInputs"
      :slots="standardInputSlots"
      :current-project-id="currentProjectId"
      :project-artifact-placeholder="projectArtifactPlaceholder"
      :project-artifacts="projectArtifacts"
      :project-artifacts-error="projectArtifactsError"
      :loading="standardArtifactsLoading"
      :selected-artifacts="selectedStandardArtifacts"
      :upload-lists="standardInputFileList"
      :tool-slug="toolSlug"
      :example-files="exampleFiles"
      @select-artifact="(slotName, versionId) => emit('select-standard-artifact', slotName, versionId)"
      @update-upload-list="(slotName, files) => emit('update-standard-upload-list', slotName, files)"
      @clear-example="(slotName) => emit('clear-example', slotName)"
    />
    <ToolParameterForm
      v-if="schema"
      :schema="schema"
      :form-state="formState"
      :file-list="fileList"
      :selected-artifacts="selectedArtifacts"
      :allow-artifacts="allowArtifacts"
      :allow-uploads="allowUploads"
      :tool-id="toolId"
      :tool-slug="toolSlug"
      :preferred-group-id="preferredGroupId"
      :preferred-tool-slug="preferredToolSlug"
      :external-selection-path="externalSelectionPath"
      :hidden-field-keys="hiddenFieldKeys"
      :auto-box-source="effectiveAutoBoxSource"
      :get-file-accept="getFileAccept"
      :is-file-field-satisfied="isFileFieldSatisfied"
      :required-message="requiredMessage"
      :min-length-message="minLengthMessage"
      :max-length-message="maxLengthMessage"
      @update:file-list="(key, files) => emit('update:fileList', key, files)"
      @update:selected-artifact="(key, artifact) => emit('update:selectedArtifact', key, artifact)"
    >
      <template #file-field-extra="slotProps">
        <slot name="file-field-extra" v-bind="slotProps" />
      </template>
    </ToolParameterForm>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import type { UploadFile } from 'ant-design-vue'
  import type { TypedArtifact } from '@/types/artifacts'
  import type { ArtifactFile, FileUploadResponse, SchemaProperty, ToolSchema } from '@/types/models'
  import type { WorkflowArtifactSelectionPath } from '@/workflow/artifact-hierarchy'
  import type { StandardArtifactInputSlot } from '@/domain/tools'
  import StandardArtifactInputs from './StandardArtifactInputs.vue'
  import ToolParameterForm from './ToolParameterForm.vue'

  const props = withDefaults(
    defineProps<{
      schema?: ToolSchema
      formState: Record<string, unknown>
      fileList: Record<string, UploadFile[]>
      selectedArtifacts: Record<string, ArtifactFile | undefined>
      standardInputSlots: readonly StandardArtifactInputSlot[]
      showStandardArtifactInputs: boolean
      currentProjectId?: string
      projectArtifactPlaceholder?: string
      projectArtifacts: readonly TypedArtifact[]
      projectArtifactsError?: boolean
      standardArtifactsLoading?: boolean
      selectedStandardArtifacts: Record<string, TypedArtifact | undefined>
      standardInputFileList: Record<string, UploadFile[]>
      allowArtifacts?: boolean
      allowUploads?: boolean
      toolId?: string | null
      toolSlug?: string | null
      preferredGroupId?: string | null
      preferredToolSlug?: string | null
      externalSelectionPath?: WorkflowArtifactSelectionPath | null
      hiddenFieldKeys?: string[]
      autoBoxSource?: 'template_ligand' | 'binding_pocket' | null
      getFileAccept?: (key: string, property: SchemaProperty) => string | undefined
      isFileFieldSatisfied?: (key: string, property: SchemaProperty) => boolean
      requiredMessage?: (title: string) => string
      minLengthMessage?: (min: number) => string
      maxLengthMessage?: (max: number) => string
      exampleFiles?: Record<string, FileUploadResponse | undefined>
    }>(),
    {
      schema: undefined,
      currentProjectId: undefined,
      projectArtifactPlaceholder: 'Select a project file',
      projectArtifactsError: false,
      standardArtifactsLoading: false,
      allowArtifacts: true,
      allowUploads: true,
      toolId: null,
      toolSlug: null,
      preferredGroupId: null,
      preferredToolSlug: null,
      externalSelectionPath: null,
      hiddenFieldKeys: () => [],
      autoBoxSource: null,
      getFileAccept: undefined,
      isFileFieldSatisfied: undefined,
      requiredMessage: undefined,
      minLengthMessage: undefined,
      maxLengthMessage: undefined,
      exampleFiles: () => ({}),
    }
  )

  const TEMPLATE_LIGAND_SLOT_KEYS = ['template_ligand', 'ref_ligand', 'reference_ligand']
  const BINDING_POCKET_SLOT_KEYS = ['binding_pocket', 'pocket']

  function isSlotSatisfied(keys: readonly string[]): boolean {
    return keys.some(key => Boolean(
      props.selectedStandardArtifacts[key] ||
      props.standardInputFileList[key]?.length ||
      props.exampleFiles[key] ||
      props.selectedArtifacts[key] ||
      props.fileList[key]?.length ||
      props.formState[key]
    ))
  }

  const effectiveAutoBoxSource = computed<'template_ligand' | 'binding_pocket' | null>(() => {
    if (props.autoBoxSource) return props.autoBoxSource
    if (isSlotSatisfied(TEMPLATE_LIGAND_SLOT_KEYS)) return 'template_ligand'
    if (isSlotSatisfied(BINDING_POCKET_SLOT_KEYS)) return 'binding_pocket'
    return null
  })

  const emit = defineEmits<{
    'select-standard-artifact': [slotName: string, versionId: string | undefined]
    'update-standard-upload-list': [slotName: string, files: UploadFile[]]
    'update:fileList': [key: string, files: UploadFile[]]
    'update:selectedArtifact': [key: string, artifact: ArtifactFile | null]
    'clear-example': [slotName: string]
  }>()
</script>
