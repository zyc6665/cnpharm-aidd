<template>
  <div class="standard-artifact-inputs">
    <div
      v-if="prefillBlocked"
      class="standard-artifact-blocked"
      role="alert"
      data-testid="standard-artifact-prefill-blocked"
    >
      <span>{{ t('tools.versionAvailability.prefillBlocked') }}</span>
      <span data-testid="standard-artifact-prefill-reasons">
        {{ versionReasonsText(prefillBlocked.reasons) }}
      </span>
    </div>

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
        <div
          v-if="blockedMessageFor(slot.name)"
          class="standard-artifact-blocked"
          role="alert"
          :data-testid="`standard-artifact-version-blocked-${slot.name}`"
        >
          {{ blockedMessageFor(slot.name) }}
        </div>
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
              :value="selectedArtifactIdFor(slot.name)"
              :loading="loading"
              allow-clear
              show-search
              option-filter-prop="label"
              :placeholder="projectArtifactPlaceholder"
              @change="(value: unknown) => handleArtifactSelect(slot.name, value)"
            >
              <a-select-option
                v-for="artifact in compatibleArtifacts(slot)"
                :key="artifact.id"
                :value="artifact.id"
                :label="artifactDisplay(artifact).searchLabel"
              >
                <div class="standard-artifact-option">
                  <span>{{ artifactDisplay(artifact).primary }}</span>
                  <small>{{ artifactDisplay(artifact).meta }}</small>
                </div>
              </a-select-option>
            </a-select>

            <div
              v-if="versionOptionsFor(slot.name).length > 1"
              class="standard-artifact-version-control"
              :data-testid="`standard-artifact-version-control-${slot.name}`"
            >
              <span class="standard-artifact-version-label">
                {{ t('tools.versionAvailability.selectVersion') }}
              </span>
              <a-select
                data-testid="standard-artifact-version-select"
                :value="selectedVersionIdFor(slot.name)"
                :placeholder="t('tools.versionAvailability.selectVersion')"
                @change="(value: unknown) => handleVersionSelect(slot.name, value)"
              >
                <a-select-option
                  v-for="option in versionOptionsFor(slot.name)"
                  :key="option.version.id"
                  :value="option.version.id"
                  :disabled="!option.eligibility.available"
                  :label="versionOptionText(option)"
                >
                  <div
                    class="standard-artifact-version-option"
                    :data-testid="`standard-artifact-version-option-${option.version.id}`"
                  >
                    <span class="standard-artifact-version-title">
                      <span>
                        {{
                          t('tools.versionAvailability.versionLabel', {
                            version: option.version.version
                          })
                        }}
                      </span>
                      <span
                        v-if="option.eligibility.isLatest"
                        class="standard-artifact-badge is-latest"
                        data-testid="standard-artifact-version-latest"
                      >
                        {{ t('tools.versionAvailability.latest') }}
                      </span>
                      <span
                        class="standard-artifact-badge"
                        :class="option.eligibility.available ? 'is-available' : 'is-unavailable'"
                        :data-testid="`standard-artifact-version-status-${option.version.id}`"
                      >
                        {{
                          option.eligibility.available
                            ? t('tools.versionAvailability.available')
                            : t('tools.versionAvailability.unavailable')
                        }}
                      </span>
                    </span>
                    <small>{{ versionOptionMeta(option) }}</small>
                    <small
                      v-if="!option.eligibility.available"
                      class="standard-artifact-version-reason"
                    >
                      {{ versionReasonsText(option.eligibility.reasons) }}
                    </small>
                  </div>
                </a-select-option>
              </a-select>
              <p
                v-if="selectedVersionSummary(slot.name)"
                class="standard-artifact-selected-version"
                data-testid="standard-artifact-selected-version"
              >
                {{ selectedVersionSummary(slot.name) }}
              </p>
            </div>

            <LibraryMoleculeSelect
              v-if="libraryArtifact(slot)"
              :artifact="libraryArtifact(slot)!"
              :project-artifacts="mergedProjectArtifacts"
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
  import { computed, getCurrentInstance, reactive, ref, watch } from 'vue'
  import type { UploadFile } from 'ant-design-vue'
  import { FileTextOutlined } from '@ant-design/icons-vue'
  import { useI18n } from 'vue-i18n'
  import type { ArtifactVersion, TypedArtifact } from '@/types/artifacts'
  import type { FileUploadResponse } from '@/types/models'
  import * as artifactsApi from '@/api/artifacts'
  import * as tasksApi from '@/api/tasks'
  import {
    evaluateArtifactVersionEligibility,
    filterCompatibleProjectArtifacts,
    findArtifactVersion,
    formatProjectArtifactDisplay,
    formatSourceTaskShortId,
    getArtifactLatestVersion,
    getStandardArtifactTypeLabelKey,
    getStandardInputAccept,
    listArtifactVersionEligibility,
    parseArtifactVersionQuery,
    resolveArtifactVersionPrefill,
    type ArtifactVersionEligibility,
    type ArtifactVersionEligibilityReason,
    type EligibleArtifactVersionEntry,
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

  interface SlotVersionSelection {
    artifactId: string
    versionId?: string
    blockedReasons: ArtifactVersionEligibilityReason[]
  }

  const slotSelections = reactive<Record<string, SlotVersionSelection | undefined>>({})
  const loadedArtifacts = ref<TypedArtifact[]>([])
  const taskNameById = ref<Record<string, string>>({})
  const versionsLoading = ref(false)
  const prefillBlocked = ref<{ reasons: ArtifactVersionEligibilityReason[] } | null>(null)
  let versionsLoadSeq = 0
  let appliedPrefillKey = ''

  // 只在真实 router 安装后读取全局 $route；测试里整体 mock vue-router 时优雅降级为无查询参数。
  const instance = getCurrentInstance()
  const currentRoute = computed(() => {
    const proxy = instance?.proxy as
      | { $route?: { query?: Record<string, unknown> } }
      | undefined
    const resolved = proxy?.$route
    return resolved && typeof resolved === 'object' ? resolved : null
  })
  const prefillQuery = computed(() => parseArtifactVersionQuery(currentRoute.value?.query))

  /**
   * 结构版本列表由本组件按 include_versions=true 拉取（复用 #589 契约），
   * 父层传入的 projectArtifacts 仍作为兜底/初始数据，二者按产物 id 合并。
   */
  const mergedProjectArtifacts = computed<TypedArtifact[]>(() => {
    if (!loadedArtifacts.value.length) return [...props.projectArtifacts]
    const byId = new Map<string, TypedArtifact>()
    for (const artifact of props.projectArtifacts) byId.set(artifact.id, artifact)
    for (const artifact of loadedArtifacts.value) byId.set(artifact.id, artifact)
    return Array.from(byId.values())
  })

  watch(
    () => props.currentProjectId,
    async (projectId) => {
      const seq = ++versionsLoadSeq
      loadedArtifacts.value = []
      taskNameById.value = {}
      if (!projectId) {
        versionsLoading.value = false
        return
      }
      let taskLoader: unknown
      try {
        taskLoader = (tasksApi as Record<string, unknown>).getTaskList
      } catch {
        taskLoader = undefined
      }
      if (typeof taskLoader === 'function') {
        try {
          const maybePromise = (taskLoader as typeof tasksApi.getTaskList)({
            project_id: projectId,
            page: 1,
            page_size: 100,
          })
          if (maybePromise && typeof maybePromise.then === 'function') {
            void maybePromise
              .then((res) => {
                if (seq !== versionsLoadSeq) return
                const nextMap: Record<string, string> = {}
                for (const task of res?.data?.items ?? []) {
                  const title = (task.name || '').trim()
                  if (task.id && title) {
                    nextMap[task.id] = title
                  }
                }
                taskNameById.value = nextMap
              })
              .catch(() => {
                // Task names are optional display enrichment.
              })
          }
        } catch {
          // Task names are optional display enrichment.
        }
      }
      let loader: unknown
      try {
        loader = (artifactsApi as Record<string, unknown>).getProjectArtifacts
      } catch {
        loader = undefined
      }
      if (typeof loader !== 'function') {
        versionsLoading.value = false
        return
      }
      versionsLoading.value = true
      try {
        const response = await (
          loader as typeof artifactsApi.getProjectArtifacts
        )(projectId, {
          include_versions: true,
          page: 1,
          page_size: 100,
        })
        if (seq !== versionsLoadSeq) return
        const items = response?.data?.items
        loadedArtifacts.value = Array.isArray(items) ? items : []
      } catch {
        if (seq === versionsLoadSeq) loadedArtifacts.value = []
      } finally {
        if (seq === versionsLoadSeq) versionsLoading.value = false
      }
    },
    { immediate: true }
  )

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

  function clearSlotSelection(slotName: string) {
    delete slotSelections[slotName]
  }

  /** 切换来源后清空旧来源的文件/产物与已绑定示例，保证提交只用当前来源的数据。 */
  function handleSlotSourceChange(slotName: string, next: string, previous: string) {
    if (next === previous) return
    if (next === 'project') {
      emit('update-upload-list', slotName, [])
      emit('clear-example', slotName)
    } else if (next === 'upload') {
      clearSlotSelection(slotName)
      emit('select-artifact', slotName, undefined)
    }
  }

  watch(
    () => props.currentProjectId,
    (nextProjectId, previousProjectId) => {
      if (nextProjectId === previousProjectId) return
      const nextMode: SlotSourceMode = nextProjectId ? 'project' : 'upload'
      appliedPrefillKey = ''
      prefillBlocked.value = null
      for (const slot of props.slots) {
        slotSource[slot.name] = nextMode
        clearSlotSelection(slot.name)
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

  const artifactDisplayLabels = computed(() => ({
    receptorPdbqt: t('tools.artifactOption.receptorPdbqt'),
    preparedPdb: t('tools.artifactOption.preparedPdb'),
    uploaded: t('tools.artifactOption.uploaded'),
    taskPrefix: (id: string) => t('tools.artifactOption.taskPrefix', { id }),
  }))

  function artifactDisplay(artifact: TypedArtifact) {
    return formatProjectArtifactDisplay(artifact, {
      taskNameById: taskNameById.value,
      labels: artifactDisplayLabels.value,
    })
  }

  const compatibleArtifacts = (slot: StandardArtifactInputSlot) => {
    return filterCompatibleProjectArtifacts(slot, mergedProjectArtifacts.value)
  }

  const standardArtifactTypeLabel = (type: string) => {
    const key = getStandardArtifactTypeLabelKey(type)
    return key ? t(key) : undefined
  }

  function selectedArtifactFor(slotName: string): TypedArtifact | undefined {
    const state = slotSelections[slotName]
    if (state?.artifactId) {
      const matched = mergedProjectArtifacts.value.find(artifact => artifact.id === state.artifactId)
      if (matched) return matched
    }
    const propArtifact = props.selectedArtifacts[slotName]
    if (propArtifact) {
      return (
        mergedProjectArtifacts.value.find(artifact => artifact.id === propArtifact.id) ??
        propArtifact
      )
    }
    return undefined
  }

  function selectedArtifactIdFor(slotName: string): string | undefined {
    return selectedArtifactFor(slotName)?.id
  }

  function selectedVersionIdFor(slotName: string): string | undefined {
    const artifact = selectedArtifactFor(slotName)
    if (!artifact) return undefined
    const state = slotSelections[slotName]
    if (state?.artifactId === artifact.id && state.versionId) return state.versionId
    return getArtifactLatestVersion(artifact)?.id ?? artifact.latest_version?.id
  }

  function versionOptionsFor(slotName: string): EligibleArtifactVersionEntry[] {
    const artifact = selectedArtifactFor(slotName)
    if (!artifact) return []
    return listArtifactVersionEligibility({ artifact })
  }

  function versionReasonsText(reasons: readonly ArtifactVersionEligibilityReason[]): string {
    if (!reasons.length) return ''
    const separator = t('tools.versionAvailability.reasonsSeparator')
    return reasons
      .map(reason => t(`tools.versionAvailability.reasons.${reason}`))
      .join(separator)
  }

  function versionOptionMeta(option: EligibleArtifactVersionEntry): string {
    const parts: string[] = [option.version.filename]
    parts.push(
      t('tools.versionAvailability.created', {
        time: option.version.created_at,
      })
    )
    parts.push(
      option.version.expires_at
        ? t('tools.versionAvailability.expires', { time: option.version.expires_at })
        : t('tools.versionAvailability.noExpiry')
    )
    const shortTaskId = formatSourceTaskShortId(
      option.eligibility.sourceTaskId ?? option.version.source_task_id
    )
    parts.push(
      shortTaskId
        ? t('tools.versionAvailability.sourceTask', { id: shortTaskId })
        : t('tools.versionAvailability.sourceTaskMissing')
    )
    return parts.join(' · ')
  }

  function versionOptionText(option: EligibleArtifactVersionEntry): string {
    return [
      t('tools.versionAvailability.versionLabel', { version: option.version.version }),
      option.version.filename,
      option.eligibility.isLatest ? t('tools.versionAvailability.latest') : '',
      versionOptionMeta(option),
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function selectedVersionSummary(slotName: string): string {
    const artifact = selectedArtifactFor(slotName)
    const versionId = selectedVersionIdFor(slotName)
    if (!artifact || !versionId) return ''
    const version = findArtifactVersion(artifact, versionId)
    if (!version) return ''
    const eligibility = evaluateArtifactVersionEligibility({ artifact, version })
    const parts = [
      t('tools.versionAvailability.selectedVersion'),
      t('tools.versionAvailability.versionLabel', { version: version.version }),
      version.filename,
    ]
    if (eligibility.isLatest) parts.push(t('tools.versionAvailability.latest'))
    const shortTaskId = formatSourceTaskShortId(
      eligibility.sourceTaskId ?? version.source_task_id
    )
    parts.push(
      shortTaskId
        ? t('tools.versionAvailability.sourceTask', { id: shortTaskId })
        : t('tools.versionAvailability.sourceTaskMissing')
    )
    parts.push(
      eligibility.available
        ? t('tools.versionAvailability.available')
        : versionReasonsText(eligibility.reasons)
    )
    return parts.join(' · ')
  }

  function blockedMessageFor(slotName: string): string {
    const reasons = slotSelections[slotName]?.blockedReasons ?? []
    if (!reasons.length) return ''
    return t('tools.versionAvailability.versionBlocked', {
      reasons: versionReasonsText(reasons),
    })
  }

  function applyVersionSelection(
    slotName: string,
    artifact: TypedArtifact,
    version: ArtifactVersion
  ) {
    const eligibility = evaluateArtifactVersionEligibility({ artifact, version })
    const blockedReasons = eligibility.available ? [] : [...eligibility.reasons]
    slotSelections[slotName] = {
      artifactId: artifact.id,
      versionId: version.id,
      blockedReasons,
    }
    emit('select-artifact', slotName, eligibility.available ? version.id : undefined)
  }

  function handleArtifactSelect(slotName: string, value: unknown) {
    const artifactId = typeof value === 'string' ? value : undefined
    if (!artifactId) {
      clearSlotSelection(slotName)
      emit('select-artifact', slotName, undefined)
      return
    }
    const artifact =
      mergedProjectArtifacts.value.find(candidate => candidate.id === artifactId) ??
      props.projectArtifacts.find(candidate => candidate.id === artifactId)
    if (!artifact) {
      slotSelections[slotName] = {
        artifactId,
        blockedReasons: ['artifact_not_found'],
      }
      emit('select-artifact', slotName, undefined)
      return
    }
    const latest = getArtifactLatestVersion(artifact)
    if (!latest) {
      slotSelections[slotName] = {
        artifactId,
        blockedReasons: ['version_not_found'],
      }
      emit('select-artifact', slotName, undefined)
      return
    }
    applyVersionSelection(slotName, artifact, latest)
  }

  function handleVersionSelect(slotName: string, value: unknown) {
    const versionId = typeof value === 'string' ? value : undefined
    const artifact = selectedArtifactFor(slotName)
    if (!artifact || !versionId) return
    const version = findArtifactVersion(artifact, versionId)
    if (!version) {
      slotSelections[slotName] = {
        artifactId: artifact.id,
        versionId,
        blockedReasons: ['version_not_found'],
      }
      emit('select-artifact', slotName, undefined)
      return
    }
    applyVersionSelection(slotName, artifact, version)
  }

  const prefillKey = computed(() => {
    const query = prefillQuery.value
    if (!query.artifactId && !query.versionId) return ''
    return `${query.artifactId ?? ''}|${query.versionId ?? ''}|${query.inputSlot ?? ''}`
  })

  function applyPrefillResolution(
    resolution: ReturnType<typeof resolveArtifactVersionPrefill>
  ) {
    if (resolution.status === 'none') return
    if (
      resolution.status === 'eligible' &&
      resolution.slotName &&
      resolution.artifact &&
      resolution.version
    ) {
      prefillBlocked.value = null
      slotSource[resolution.slotName] = 'project'
      slotSelections[resolution.slotName] = {
        artifactId: resolution.artifact.id,
        versionId: resolution.version.id,
        blockedReasons: [],
      }
      emit('select-artifact', resolution.slotName, resolution.version.id)
      return
    }

    prefillBlocked.value = { reasons: resolution.reasons }
    if (resolution.slotName) {
      const slot = props.slots.find(candidate => candidate.name === resolution.slotName)
      if (slot && resolution.artifact) {
        slotSource[slot.name] = 'project'
      }
      slotSelections[resolution.slotName] = {
        artifactId: resolution.artifact?.id ?? resolution.query.artifactId ?? '',
        ...(resolution.version?.id ?? resolution.query.versionId
          ? { versionId: resolution.version?.id ?? resolution.query.versionId }
          : {}),
        blockedReasons: resolution.reasons,
      }
      emit('select-artifact', resolution.slotName, undefined)
    }
  }

  watch(
    [prefillKey, mergedProjectArtifacts, () => props.slots, versionsLoading],
    () => {
      const query = prefillQuery.value
      const key = prefillKey.value
      if (!key || key === appliedPrefillKey) return
      if (!query.artifactId && !query.versionId) return
      if (versionsLoading.value && mergedProjectArtifacts.value.length === 0) return

      const resolution = resolveArtifactVersionPrefill({
        query,
        artifacts: mergedProjectArtifacts.value,
        slots: props.slots,
      })
      // 产物列表仍在加载时不要急着判定「找不到产物」。
      if (
        versionsLoading.value &&
        resolution.status === 'blocked' &&
        resolution.reasons.includes('artifact_not_found')
      ) {
        return
      }
      appliedPrefillKey = key
      applyPrefillResolution(resolution)
    },
    { immediate: true }
  )

  const libraryArtifact = (slot: StandardArtifactInputSlot): TypedArtifact | undefined => {
    const artifact = selectedArtifactFor(slot.name)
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

  .standard-artifact-version-control {
    display: flex;
    flex-direction: column;
    gap: @spacing-xs;
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    background: @bg-elevated;
  }

  .standard-artifact-version-label {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .standard-artifact-version-option {
    display: flex;
    flex-direction: column;
    gap: 2px;

    small {
      color: @text-color-light-tertiary;
      font-size: @font-size-sm;
    }
  }

  .standard-artifact-version-title {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .standard-artifact-badge {
    padding: 0 6px;
    border-radius: @border-radius-base;
    font-size: @font-size-xs;

    &.is-latest {
      color: @primary-color;
      background: @accent-color-light;
    }

    &.is-available {
      color: @success-color;
    }

    &.is-unavailable,
    &.standard-artifact-version-reason {
      color: @error-color;
    }
  }

  .standard-artifact-selected-version {
    margin: 0;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .standard-artifact-blocked {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: @spacing-xs @spacing-sm;
    color: @error-color;
    border: 1px solid @error-color;
    border-radius: @border-radius-base;
    background: @bg-elevated;
    font-size: @font-size-sm;
    line-height: 1.5;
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
