<template>
  <div class="standard-artifact-inputs">
    <a-form-item
      v-for="slot in slots"
      :key="slot.name"
      :label="slot.title || standardArtifactTypeLabel(slot.type) || slot.name"
      :required="slot.required"
      :extra="slot.description"
    >
      <div class="standard-artifact-input-control">
        <p
          v-if="!currentProjectId"
          class="standard-artifact-project-hint"
          data-testid="standard-artifact-project-hint"
        >
          {{ t('tools.chooseProjectForArtifacts') }}
        </p>
        <ToolInputSourceSelector
          :model-value="sourceFor(slot)"
          :options="sourceOptionsFor(slot)"
          :test-id="`standard-artifact-source-${slot.name}`"
          :root-test-id="`standard-artifact-source-${slot.name}-root`"
          @update:model-value="(value: string) => setSlotSource(slot.name, value)"
          @change="(next: string, previous: string) => handleSlotSourceChange(slot.name, next, previous)"
        >
          <template #project>
            <a-select
              v-if="currentProjectId"
              data-testid="standard-artifact-select"
              :value="selectedArtifacts[slot.name]?.latest_version.id"
              :loading="loading"
              allow-clear
              show-search
              option-filter-prop="label"
              :placeholder="projectArtifactPlaceholder"
              @change="selectArtifact(slot.name, $event)"
            >
              <a-select-option
                v-for="artifact in compatibleArtifacts(slot)"
                :key="artifact.latest_version.id"
                :value="artifact.latest_version.id"
                :label="formatStandardArtifactLabel(artifact)"
              >
                <div class="standard-artifact-option">
                  <span>{{ artifact.name || artifact.latest_version.filename }}</span>
                  <small>{{ artifact.latest_version.filename }} · v{{ artifact.latest_version.version }}</small>
                </div>
              </a-select-option>
            </a-select>
            <LibraryMoleculeSelect
              v-if="libraryArtifact(slot)"
              :artifact="libraryArtifact(slot)!"
              :project-artifacts="projectArtifacts"
              @select="handleLibraryMolecule(slot.name, $event)"
            />
            <p v-if="libraryArtifact(slot)" class="standard-artifact-library-hint">
              {{ t('tools.libraryMoleculeHint') }}
            </p>
            <p
              v-if="currentProjectId && !projectArtifactsError && compatibleArtifacts(slot).length === 0"
              class="standard-artifact-empty"
              data-testid="standard-artifact-empty"
            >
              {{ t('tools.noCompatibleArtifact') }}
            </p>
          </template>
          <template #upload>
            <ArtifactFilePicker
              :upload-list="uploadLists[slot.name] ?? []"
              :selected-artifact="null"
              :accept="getStandardInputAccept(slot)"
              :allow-artifacts="false"
              :allow-uploads="true"
              :current-tool-slug="toolSlug"
              @update:upload-list="(files) => handleUploadListChange(slot.name, files)"
            />
            <p
              v-if="exampleFiles?.[slot.name]"
              class="standard-artifact-example"
              data-testid="standard-artifact-example"
            >
              <FileTextOutlined />
              {{ t('tools.exampleFileBound') }}: {{ exampleFiles[slot.name]?.filename }}
              <a-button type="link" size="small" @click="emit('clear-example', slot.name)">
                {{ t('common.clear') }}
              </a-button>
            </p>
          </template>
        </ToolInputSourceSelector>
      </div>
    </a-form-item>
  </div>
</template>

<script setup lang="ts">
  import { reactive, watch } from 'vue'
  import type { UploadFile } from 'ant-design-vue'
  import { FileTextOutlined } from '@ant-design/icons-vue'
  import { useI18n } from 'vue-i18n'
  import type { TypedArtifact } from '@/types/artifacts'
  import type { FileUploadResponse } from '@/types/models'
  import {
    filterCompatibleProjectArtifacts,
    formatStandardArtifactLabel,
    getStandardArtifactTypeLabelKey,
    getStandardInputAccept,
    type StandardArtifactInputSlot,
  } from '@/domain/tools'
  import {
    buildToolInputSourceOptions,
    toolSourceOption,
    type ToolInputSourceOption,
  } from '@/domain/tools/input-sources'
  import { isMoleculeLibrary } from '@/domain/artifacts/molecule-library'
  import ArtifactFilePicker from './ArtifactFilePicker.vue'
  import LibraryMoleculeSelect from './LibraryMoleculeSelect.vue'
  import ToolInputSourceSelector from './ToolInputSourceSelector.vue'

  const { t } = useI18n()

  const props = withDefaults(
    defineProps<{
      slots: readonly StandardArtifactInputSlot[]
      currentProjectId?: string
      projectArtifacts: readonly TypedArtifact[]
      projectArtifactsError?: boolean
      loading?: boolean
      selectedArtifacts: Record<string, TypedArtifact | undefined>
      uploadLists: Record<string, UploadFile[]>
      projectArtifactPlaceholder?: string
      toolSlug?: string | null
      exampleFiles?: Record<string, FileUploadResponse | undefined>
    }>(),
    {
      currentProjectId: undefined,
      projectArtifactsError: false,
      loading: false,
      projectArtifactPlaceholder: 'Select a project file',
      toolSlug: null,
      exampleFiles: () => ({}),
    }
  )

  const emit = defineEmits<{
    'select-artifact': [slotName: string, versionId: string | undefined]
    'update-upload-list': [slotName: string, files: UploadFile[]]
    'clear-example': [slotName: string]
  }>()

  type SlotSourceMode = 'project' | 'upload'
  const slotSource = reactive<Record<string, SlotSourceMode>>({})

  function sourceFor(slot: StandardArtifactInputSlot): SlotSourceMode {
    const current = slotSource[slot.name]
    if (current === 'project' && !props.currentProjectId) return 'upload'
    return current ?? (props.currentProjectId ? 'project' : 'upload')
  }

  /** 只展示当前槽位支持的方式：有项目上下文才有「项目数据」，本地上传始终可用。 */
  function sourceOptionsFor(slot: StandardArtifactInputSlot): ToolInputSourceOption[] {
    const slotSourceId = `standard-artifact-source-${slot.name}`
    void slot
    return buildToolInputSourceOptions([
      ...(props.currentProjectId
        ? [toolSourceOption('project', 'project', { testId: `${slotSourceId}-project` })]
        : []),
      toolSourceOption('upload', 'upload', { testId: `${slotSourceId}-upload` })
    ])
  }

  function setSlotSource(slotName: string, value: string) {
    if (value === 'project' || value === 'upload') slotSource[slotName] = value
  }

  /** 切换来源后清空旧来源的文件/产物与已绑定示例，保证提交只用当前来源的数据。 */
  function handleSlotSourceChange(slotName: string, next: string, previous: string) {
    if (next === previous) return
    if (next === 'project') {
      emit('update-upload-list', slotName, [])
      emit('clear-example', slotName)
    } else if (next === 'upload') {
      emit('select-artifact', slotName, undefined)
    }
  }

  watch(
    () => props.currentProjectId,
    (nextProjectId, previousProjectId) => {
      if (nextProjectId === previousProjectId) return
      const nextMode: SlotSourceMode = nextProjectId ? 'project' : 'upload'
      for (const slot of props.slots) {
        slotSource[slot.name] = nextMode
        // 项目切换：清掉旧项目的产物选择、上传文件与示例绑定。
        emit('select-artifact', slot.name, undefined)
        emit('update-upload-list', slot.name, [])
        emit('clear-example', slot.name)
      }
    }
  )

  function handleUploadListChange(slotName: string, files: UploadFile[]) {
    if (files.length > 0 && props.exampleFiles?.[slotName]) {
      emit('clear-example', slotName)
    }
    emit('update-upload-list', slotName, files)
  }

  const compatibleArtifacts = (slot: StandardArtifactInputSlot) => {
    return filterCompatibleProjectArtifacts(slot, props.projectArtifacts)
  }

  const standardArtifactTypeLabel = (type: string) => {
    const key = getStandardArtifactTypeLabelKey(type)
    return key ? t(key) : undefined
  }

  const selectArtifact = (slotName: string, value: unknown) => {
    emit('select-artifact', slotName, typeof value === 'string' ? value : undefined)
  }

  const libraryArtifact = (slot: StandardArtifactInputSlot): TypedArtifact | undefined => {
    const artifact = props.selectedArtifacts[slot.name]
    return isMoleculeLibrary(artifact) ? artifact : undefined
  }

  /**
   * 工具输入槽只接受一个文件。选中库里的某一行后，把它物化成单条 SDF
   * 交给现有上传链路，父层的 updateStandardInputFileList 会清空
   * selectedArtifact，提交时走 standard_input_uploads。
   */
  const handleLibraryMolecule = (
    slotName: string,
    payload: { file: File; row: { moleculeId: string } }
  ) => {
    const { file, row } = payload
    emit('update-upload-list', slotName, [
      {
        uid: `library-${slotName}-${row.moleculeId}-${Date.now()}`,
        name: file.name,
        status: 'done',
        size: file.size,
        originFileObj: file,
      } as UploadFile,
    ])
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .standard-artifact-inputs {
    margin-bottom: @spacing-md;

    :deep(.ant-form-item:last-child) {
      margin-bottom: 0;
    }
  }

  .standard-artifact-input-control {
    display: flex;
    flex-direction: column;
    gap: @spacing-sm;
  }

  .standard-artifact-option {
    display: flex;
    flex-direction: column;
    gap: 2px;

    small {
      color: @text-color-light-tertiary;
      font-size: @font-size-sm;
    }
  }

  .standard-artifact-library-hint {
    margin: 0;
    color: @text-color-light-tertiary;
    font-size: @font-size-sm;
  }

  .standard-artifact-project-hint {
    margin: 0;
    color: @text-color-light-tertiary;
    font-size: @font-size-sm;
    line-height: 1.5;
  }

  .standard-artifact-example {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    color: @primary-color;
    font-size: @font-size-sm;
  }
</style>
