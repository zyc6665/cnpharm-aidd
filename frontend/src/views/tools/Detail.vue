<template>
  <div class="tool-detail-page">
    <div class="container">
      <SkeletonDetail v-if="loading && !tool" />
      <div v-else-if="tool" class="tool-detail-shell">
        <AppPageHeader :title="tool.name" :subtitle="detailSubtitle" show-back>
          <template #actions>
            <ToolDetailHeaderActions
              :tool="tool"
              :favorite-loading="favoriteLoading"
              :can-open-workbench="canOpenWorkbench"
              @view-documentation="documentationOpen = true"
              @toggle-favorite="handleFavorite"
              @open-workbench="openWorkbench"
            />
          </template>
        </AppPageHeader>

        <div class="tool-detail">
          <div class="tool-main">
            <ToolDetailOverview :tool="tool" :show-stats="false" />

            <div class="tool-form card">
              <div class="section-header">
                <h2 class="section-title">{{ t('tools.parameters') }}</h2>
              </div>

              <div
                v-if="userStore.isLoggedIn && (hasArtifactInputs || Boolean(currentProjectId))"
                class="tool-project-context"
                data-testid="tool-project-context"
              >
                <div class="tool-project-context__row">
                  <span class="tool-project-context__label">{{ t('tools.projectContext') }}</span>
                  <router-link
                    to="/workspace"
                    target="_blank"
                    class="tool-project-context__create"
                  >
                    {{ t('workspace.createProject') }}
                  </router-link>
                </div>
                <a-select
                  :value="currentProjectId"
                  :options="projectOptions"
                  :loading="projectsLoading"
                  allow-clear
                  show-search
                  option-filter-prop="label"
                  class="tool-project-context__select"
                  :placeholder="t('tools.projectContextPlaceholder')"
                  data-testid="tool-project-context-select"
                  @change="handleProjectContextChange"
                />
                <p class="tool-project-context__hint">
                  {{ currentProjectId ? t('tools.projectContextReady') : t('tools.projectContextHint') }}
                </p>
                <div v-if="standardArtifactsError" class="tool-project-context__error">
                  <span>{{ projectArtifactsErrorMessage }}</span>
                  <a-button type="link" size="small" @click="loadStandardProjectArtifacts">
                    {{ t('common.retry') }}
                  </a-button>
                </div>
                <div v-else-if="projectsError" class="tool-project-context__error">
                  <span>{{ t('tools.projectListLoadFailed') }}</span>
                  <a-button type="link" size="small" @click="refreshProjects">
                    {{ t('common.retry') }}
                  </a-button>
                </div>
              </div>

              <ToolAccessNotice
                v-if="submitBlockedReasonKey"
                :reason-key="submitBlockedReasonKey"
                :retryable="projectAccessRetryable"
                :retrying="projectsLoading"
                test-id="tool-project-access"
                retry-test-id="tool-project-access-retry"
                @retry="retryProjectAccess"
              />

              <ToolExamplePanel
                v-if="showExamplePanel"
                :example="example"
                :applying="applyingExample"
                @preview-file="handlePreviewExampleFile"
                @use-example="handleUseExample"
              />

              <!-- 运行前固定汇总：目标项目、必填输入与可提交状态，不用在长表单里来回找。 -->
              <section class="tool-run-summary" data-testid="tool-run-summary">
                <div class="tool-run-summary__head">
                  <h3>{{ t('tools.runSummary.title') }}</h3>
                  <a-tag
                    :color="runReadyState.color"
                    data-testid="tool-run-summary-status"
                  >
                    {{ runReadyState.text }}
                  </a-tag>
                </div>
                <dl class="tool-run-summary__grid">
                  <div class="tool-run-summary__item">
                    <dt>{{ t('tools.runSummary.project') }}</dt>
                    <dd data-testid="tool-run-summary-project">
                      <span v-if="currentProjectName">{{ currentProjectName }}</span>
                      <span v-else class="tool-run-summary__muted">
                        {{ t('tools.runSummary.projectUnset') }}
                      </span>
                    </dd>
                  </div>
                  <div class="tool-run-summary__item">
                    <dt>{{ t('tools.runSummary.requiredInputs') }}</dt>
                    <dd data-testid="tool-run-summary-inputs">
                      <template v-if="requiredInputItems.length">
                        <a-tag
                          v-for="item in requiredInputItems"
                          :key="item.key"
                          :color="item.kind === 'file' ? 'blue' : 'default'"
                        >
                          {{ item.label }}
                        </a-tag>
                      </template>
                      <span v-else class="tool-run-summary__muted">
                        {{ t('tools.runSummary.noRequiredInputs') }}
                      </span>
                    </dd>
                  </div>
                </dl>
                <p v-if="runReadyState.hint" class="tool-run-summary__hint">
                  {{ runReadyState.hint }}
                </p>
              </section>

              <a-form ref="formRef" :model="formState" layout="vertical" @finish="onRunSubmit">
                <a-form-item :label="t('tasks.name')">
                  <a-input
                    v-model:value="taskName"
                    :placeholder="t('tasks.namePlaceholder')"
                  />
                </a-form-item>
                <ToolRunInputForm
                  :schema="flattenedSchema"
                  :form-state="formState"
                  :file-list="fileList"
                  :selected-artifacts="selectedArtifacts"
                  :standard-input-slots="standardInputSlots"
                  :show-standard-artifact-inputs="showStandardArtifactInputs"
                  :current-project-id="currentProjectId"
                  :project-artifact-placeholder="t('tools.selectProjectArtifact')"
                  :project-artifacts="standardProjectArtifacts"
                  :project-artifacts-error="Boolean(standardArtifactsError)"
                  :standard-artifacts-loading="standardArtifactsLoading"
                  :selected-standard-artifacts="selectedStandardArtifacts"
                  :standard-input-file-list="standardInputFileList"
                  :allow-artifacts="userStore.isLoggedIn"
                  :allow-uploads="true"
                  :tool-id="tool?.id"
                  :tool-slug="tool?.slug"
                  :example-files="exampleFiles"
                  :get-file-accept="getFileAccept"
                  :is-file-field-satisfied="isFileFieldSatisfied"
                  :required-message="requiredFieldMessage"
                  :min-length-message="minLengthMessage"
                  :max-length-message="maxLengthMessage"
                  @select-standard-artifact="handleStandardArtifactSelection"
                  @update-standard-upload-list="handleStandardInputFileListChange"
                  @update:file-list="handleFileListChange"
                  @update:selected-artifact="handleArtifactSelection"
                  @clear-example="clearExampleFile"
                >
                  <template #file-field-extra="{ fieldKey, property }">
                    <ToolFileFieldExtras
                      :field-key="String(fieldKey)"
                      :property="property"
                      :show-sdf-converter="showSdfToPdbConverter(String(fieldKey))"
                      :sdf-conversion-loading="Boolean(sdfConversionLoading[String(fieldKey)])"
                      :sdf-conversion-status-text="sdfConversionStatusText(String(fieldKey))"
                      :sdf-conversion-error="sdfConversionErrors[String(fieldKey)]"
                      :example-file="exampleFiles[String(fieldKey)]"
                      :converted-file="convertedFiles[String(fieldKey)]"
                      :create-sdf-upload-before="createSdfUploadBefore"
                      @clear-example="clearExampleFile"
                      @clear-converted="clearConvertedFile"
                    />
                  </template>
                </ToolRunInputForm>

                <ToolRunFormActions
                  :submitting="submitting"
                  :can-submit="canSubmitAll"
                  :disabled-reason="
                    !userStore.isAuthenticated
                      ? t('auth.loginRequired')
                      : submitBlockedReasonKey
                        ? t(submitBlockedReasonKey)
                        : undefined
                  "
                  :login-required="!userStore.isAuthenticated"
                  @login="handleLogin"
                  @reset="resetForm"
                />
              </a-form>
            </div>
          </div>

        </div>
      </div>
      <!-- 工具不可用不是「暂无数据」：要么已被下架，要么当前账号无权访问，
           两种都需要说清楚，否则用户会以为是自己点错了。 -->
      <AppEmptyState
        v-else
        :title="t('common.noData')"
        :description="t('tools.detailUnavailableHint')"
      />
    </div>
    <ToolDetailModals
      v-model:preview-open="previewOpen"
      v-model:documentation-open="documentationOpen"
      :preview-loading="previewLoading"
      :preview="preview"
      :documentation-html="documentationHtml"
    />
  </div>
</template>

<script setup lang="ts">
  import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import type { FormInstance } from 'ant-design-vue/es/form'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import ToolDetailOverview from '@/components/tools/ToolDetailOverview.vue'
  import ToolDetailHeaderActions from '@/components/tools/ToolDetailHeaderActions.vue'
  import ToolFileFieldExtras from '@/components/tools/ToolFileFieldExtras.vue'
  import ToolDetailModals from '@/components/tools/ToolDetailModals.vue'
  import ToolRunInputForm from '@/components/tools/ToolRunInputForm.vue'
  import ToolRunFormActions from '@/components/tools/ToolRunFormActions.vue'
  import ToolAccessNotice from '@/components/tools/ToolAccessNotice.vue'
  import ToolExamplePanel from '@/components/tools/ToolExamplePanel.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import { useToolsStore, useTasksStore, useUserStore } from '@/stores'
  import type {
    SchemaProperty,
  } from '@/types/models'
  import { uploadFile, convertSdfToPdb } from '@/api/files'
  import { resolveToolWorkspace } from '@/domain/design/toolWorkspaces'
  import { getAllProjectArtifacts } from '@/api/artifacts'
  import { applyToolExample, getToolExample, previewToolExampleFile } from '@/api/tools'
  import { useToolDetailExamples } from '@/composables/useToolDetailExamples'
  import {
    useToolDetailPresentation,
    type ToolDetailPresentationLabels,
  } from '@/composables/useToolDetailPresentation'
  import { useToolDetailRunForm } from '@/composables/useToolDetailRunForm'
  import { useToolDetailStandardArtifacts } from '@/composables/useToolDetailStandardArtifacts'
  import { useToolDetailSubmission } from '@/composables/useToolDetailSubmission'
  import { useProjectAccess } from '@/composables/useProjectAccess'
  import { listProjects } from '@/api/projects'
  import {
    getToolFileAccept,
    getToolRequestErrorMessage,
    isFileSchemaProperty,
    hasApplicableToolExample,
  } from '@/domain/tools'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const toolsStore = useToolsStore()
  const tasksStore = useTasksStore()
  const userStore = useUserStore()
  const currentProjectId = computed(() => {
    const raw = route.query.project_id ?? route.query.projectId ?? route.params.projectId
    const value = Array.isArray(raw) ? raw[0] : raw
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  })
  /** 工具目录允许不带项目直开；带 project_id 时必须按真实项目角色确认能否提交。 */
  const projectAccess = useProjectAccess({
    projectId: computed(() => currentProjectId.value ?? ''),
    action: 'run',
    required: false,
    enabled: computed(() => userStore.isLoggedIn),
    loader: async () => (await listProjects()).data.items ?? []
  })
  const projectsLoading = projectAccess.loading
  const projectsError = projectAccess.loadFailed
  const projectOptions = computed(() =>
    projectAccess.projects.value.map(project => ({ label: project.name, value: project.id }))
  )
  const refreshProjects = (): void => {
    void projectAccess.retry()
  }
  const submitBlockedReasonKey = computed(() =>
    projectAccess.allowed.value
      ? ''
      : projectAccess.blockedReasonKey.value || 'tools.access.projectUnknown'
  )
  const projectAccessRetryable = computed(() => projectAccess.retryable.value)
  async function retryProjectAccess(): Promise<void> {
    await projectAccess.retry()
  }

  const formRef = ref<FormInstance>()
  const loading = ref(false)
  const favoriteLoading = ref(false)
  const tool = computed(() => toolsStore.currentTool)
  const workspaceTarget = computed(() => {
    const current = tool.value
    return current ? resolveToolWorkspace(current) : null
  })
  const canOpenWorkbench = computed(() => Boolean(workspaceTarget.value))

  function openWorkbench() {
    const target = workspaceTarget.value
    if (!target) return
    const query = { ...target.query }
    if (currentProjectId.value) query.project_id = currentProjectId.value
    void router.push({ path: target.path, query })
  }
  const documentationOpen = ref(false)

  function clearFieldValidation(key: string) {
    const form = formRef.value as (FormInstance & { clearValidate?: (names?: string[]) => void }) | undefined
    form?.clearValidate?.([key])
  }

  async function revalidateField(key: string) {
    await nextTick()
    await formRef.value?.validateFields([key]).catch(() => undefined)
  }

  const {
    taskName,
    formState,
    fileList,
    selectedArtifacts,
    selectedStandardArtifacts,
    selectedStandardVersionIds,
    standardInputFileList,
    exampleFiles,
    convertedFiles,
    sdfConversionLoading,
    sdfConversionErrors,
    flattenedSchema,
    standardInputSlots,
    standardInputFileFieldBindings,
    showStandardArtifactInputs,
    missingRequiredStandardSlots,
    canSubmit,
    initializeFromSurface,
    reset: resetRunForm,
    clearInputFiles,
    selectStandardArtifact,
    updateStandardInputFileList,
    handleFileListChange,
    handleArtifactSelection,
    isFileFieldSatisfied,
    clearExampleFile: clearExampleFileState,
    clearConvertedFile,
    showSdfToPdbConverter,
    sdfConversionStatusText,
    createSdfUploadBefore,
  } = useToolDetailRunForm({
    tool,
    isAuthenticated: computed(() => userStore.isAuthenticated),
    sdfConversion: {
      convert: async file => (await convertSdfToPdb(file)).data,
      getErrorMessage: getToolRequestErrorMessage,
      clearFieldValidation,
      revalidateField,
      onInvalidFile: () => message.warning('请上传 SDF 文件'),
      onSuccess: () => message.success('SDF 已转换为 PDB'),
    },
  })

  const hasArtifactInputs = computed(() => {
    if (standardInputSlots.value.length > 0) {
      return true
    }
    const properties = flattenedSchema.value?.properties
    return Boolean(properties && Object.values(properties).some(isFileSchemaProperty))
  })

  const {
    example,
    applyingExample,
    previewOpen,
    previewLoading,
    preview,
    fetchExample,
    handleUseExample,
    handlePreviewExampleFile,
  } = useToolDetailExamples({
    tool,
    isLoggedIn: computed(() => userStore.isLoggedIn),
    flattenedSchema,
    formState,
    fileList,
    selectedArtifacts,
    exampleFiles,
    convertedFiles,
    api: {
      getExample: getToolExample,
      applyExample: applyToolExample,
      previewFile: previewToolExampleFile,
    },
    onRequireLogin: () => {
      message.warning(t('auth.loginRequired'))
      router.push('/login')
    },
    onExampleLoaded: () => message.success(t('tools.exampleLoaded')),
  })

  const showExamplePanel = computed(() => hasApplicableToolExample({
    example: example.value,
    flattenedSchema: flattenedSchema.value,
    standardInputSlots: standardInputSlots.value,
  }))

  const presentationLabels = computed<ToolDetailPresentationLabels>(() => ({
    detailFallback: t('tools.detail'),
    usageCount: t('tools.usageCount'),
    viewCount: t('tools.viewCount'),
    title: t('tools.introduction'),
    overview: t('tools.modelOverview'),
    parameters: t('tools.parameterDocs'),
    outputs: t('tools.outputDocs'),
    outputPatterns: t('tools.outputPatterns'),
    name: t('common.name'),
    required: t('common.required'),
    optional: t('common.optional'),
    defaultValue: t('tools.defaultValue'),
    type: t('tools.fieldType'),
    description: t('common.description'),
    range: t('tools.valueRange'),
    noDocumentation: t('tools.noDocumentation'),
  }))

  const {
    executorType,
    detailSubtitle,
    documentationHtml,
  } = useToolDetailPresentation({
    tool,
    inputSchema: flattenedSchema,
    labels: presentationLabels,
  })

  function handleProjectContextChange(value: unknown) {
    const projectId = typeof value === 'string' && value.trim() ? value.trim() : undefined
    if ((projectId ?? undefined) !== currentProjectId.value) {
      // 换项目：作废在途提交并清掉旧项目选中的文件/产物。
      cancelRunSubmit()
      clearInputFiles()
    }
    const query = { ...route.query }
    // `projectId` 是旧链接（/tools/:id?projectId=）的驼峰别名；新链接统一写 `project_id`。
    delete query.projectId
    if (projectId) {
      query.project_id = projectId
    } else {
      delete query.project_id
    }
    void router.replace({ query })
  }

  const {
    standardProjectArtifacts,
    standardArtifactsLoading,
    standardArtifactsError,
    loadStandardProjectArtifacts,
    handleStandardArtifactSelection,
    handleStandardInputFileListChange,
  } = useToolDetailStandardArtifacts({
    projectId: currentProjectId,
    standardInputSlots,
    api: { getAllProjectArtifacts },
    selectStandardArtifact,
    updateStandardInputFileList,
  })

  const projectArtifactsErrorMessage = computed(() => {
    switch (standardArtifactsError.value) {
      case 'not_found':
        return t('tools.projectNotFound')
      case 'forbidden':
        return t('tools.projectForbidden')
      case 'unknown':
        return t('tools.projectArtifactsLoadFailed')
      default:
        return ''
    }
  })

  const { submitting, handleSubmit, cancel: cancelRunSubmit } = useToolDetailSubmission({
    isLoggedIn: computed(() => userStore.isLoggedIn),
    toolId: computed(() => tool.value?.id),
    taskName,
    projectId: currentProjectId,
    flattenedSchema,
    formState,
    fileList,
    selectedArtifacts,
    resolvedFiles: {
      example: exampleFiles,
      converted: convertedFiles,
    },
    standardInputSlots,
    standardInputFileFieldBindings,
    selectedStandardArtifacts,
    selectedStandardVersionIds,
    standardInputFileList,
    executorType,
    missingRequiredStandardSlots,
    api: {
      uploadFile: async file => (await uploadFile(file)).data,
      prepareTaskRun: payload => tasksStore.prepareTaskRun(payload),
      createTask: payload => tasksStore.createTask(payload),
    },
    onRequireLogin: () => {
      message.warning(t('auth.loginRequired'))
      router.push('/login')
    },
    onNoSchema: () => message.error(t('common.noData')),
    onMissingStandardInputs: slotNames => message.error(
      t('tasks.missingInputs', { inputs: slotNames.join(', ') })
    ),
    onBlocked: blockedMessage => message.error(blockedMessage),
    onTaskCreated: task => {
      message.success(t('tasks.created'))
      router.push(`/tasks/${task.id}`)
    },
    getSnapshot: buildSubmissionSnapshot,
  })

  /** 提交关键输入快照：切项目、切来源/文件后快照变化，旧提交不得继续发请求或跳转。 */
  function buildSubmissionSnapshot(): string {
    const listSig = (record: Record<string, Array<{ uid?: string; name?: string }> | undefined>) =>
      Object.keys(record)
        .sort()
        .map(key => [key, (record[key] ?? []).map(item => `${item.uid ?? ''}:${item.name ?? ''}`)])
    return JSON.stringify({
      projectId: currentProjectId.value ?? '',
      toolId: tool.value?.id ?? '',
      versionId: tool.value?.current_version?.id ?? tool.value?.current_version_id ?? '',
      taskName: taskName.value,
      formState,
      fileList: listSig(fileList),
      selectedArtifacts: Object.keys(selectedArtifacts)
        .sort()
        .map(key => [key, selectedArtifacts[key]?.id ?? '', selectedArtifacts[key]?.artifact_version_id ?? '']),
      standardSlots: standardInputSlots.value.map(slot => [slot.name, slot.type, Boolean(slot.required)]),
      selectedStandardArtifacts: Object.keys(selectedStandardArtifacts)
        .sort()
        .map(key => [
          key,
          selectedStandardArtifacts[key]?.id ?? '',
          selectedStandardVersionIds[key] ?? selectedStandardArtifacts[key]?.latest_version?.id ?? '',
        ]),
      standardInputFileList: listSig(standardInputFileList),
      exampleFiles: Object.keys(exampleFiles)
        .sort()
        .map(key => [key, exampleFiles[key]?.id ?? '']),
      convertedFiles: Object.keys(convertedFiles)
        .sort()
        .map(key => [key, convertedFiles[key]?.id ?? '']),
      executorType: executorType.value ?? ''
    })
  }

  const canSubmitAll = computed(() => canSubmit.value && projectAccess.allowed.value)

  const currentProjectName = computed(() => {
    const id = currentProjectId.value
    if (!id) return ''
    return projectOptions.value.find(project => project.value === id)?.label || id
  })

  interface RequiredInputItem {
    key: string
    label: string
    kind: 'file' | 'param'
  }

  const requiredInputItems = computed<RequiredInputItem[]>(() => {
    const items: RequiredInputItem[] = []
    const seen = new Set<string>()
    const add = (key: string, label: string, kind: RequiredInputItem['kind']) => {
      const normalized = `${kind}:${label.trim().toLowerCase()}`
      if (!label.trim() || seen.has(normalized)) return
      seen.add(normalized)
      items.push({ key, label: label.trim(), kind })
    }
    const schema = flattenedSchema.value
    const schemaRequired = schema?.required ?? []
    const schemaRequiredFileKeys = schemaRequired.filter(key => {
      const property = schema?.properties?.[key]
      return property ? isFileSchemaProperty(property) : false
    })
    // 标准产物输入以槽位为准；旧版具体文件字段以 schema 必填项为准，避免同一输入列两遍。
    if (showStandardArtifactInputs.value || schemaRequiredFileKeys.length === 0) {
      for (const slot of standardInputSlots.value) {
        if (!slot.required) continue
        add(`slot:${slot.name}`, slot.title || slot.name, 'file')
      }
    }
    for (const key of schemaRequired) {
      const property = schema?.properties?.[key]
      if (!property) continue
      add(
        `field:${key}`,
        property.title || key,
        isFileSchemaProperty(property) ? 'file' : 'param'
      )
    }
    return items
  })

  const runReadyState = computed<{ color: string; text: string; hint: string }>(() => {
    if (!userStore.isAuthenticated) {
      return {
        color: 'default',
        text: t('tools.runSummary.loginRequired'),
        hint: ''
      }
    }
    if (submitBlockedReasonKey.value) {
      return {
        color: 'error',
        text: t('tools.runSummary.blocked'),
        hint: t(submitBlockedReasonKey.value)
      }
    }
    if (missingRequiredStandardSlots.value.length > 0) {
      return {
        color: 'warning',
        text: t('tools.runSummary.missingInputs'),
        hint: t('tasks.missingInputs', {
          inputs: missingRequiredStandardSlots.value.map(slot => slot.title || slot.name).join(', ')
        })
      }
    }
    if (canSubmitAll.value) {
      return {
        color: 'success',
        text: t('tools.runSummary.ready'),
        hint: ''
      }
    }
    return {
      color: 'warning',
      text: t('tools.runSummary.notReady'),
      hint: ''
    }
  })

  function onRunSubmit(): void {
    if (!tool.value) {
      message.error(t('tools.access.toolUnavailable'))
      return
    }
    if (submitBlockedReasonKey.value) {
      message.warning(t(submitBlockedReasonKey.value))
      return
    }
    void handleSubmit()
  }

  const requiredFieldMessage = (title: string) => `${title} ${t('common.required')}`
  const minLengthMessage = (min: number) => t('validation.minLength', { min })
  const maxLengthMessage = (max: number) => t('validation.maxLength', { max })

  const handleFavorite = async () => {
    if (!userStore.isLoggedIn) {
      message.warning(t('auth.loginRequired'))
      router.push('/login')
      return
    }
    favoriteLoading.value = true
    try {
      await toolsStore.toggleFavorite(tool.value!.id)
    } finally {
      favoriteLoading.value = false
    }
  }

  const handleLogin = () => {
    router.push({ name: 'Login', query: { redirect: route.fullPath } })
  }

  const resetForm = () => {
    cancelRunSubmit()
    formRef.value?.resetFields()
    resetRunForm()
  }

  const getFileAccept = (key: string, prop: SchemaProperty): string | undefined => {
    return getToolFileAccept({ key, property: prop, toolSlug: tool.value?.slug })
  }

  const clearExampleFile = (key: string) => {
    clearExampleFileState(key)
  }

  let detailLoadId = 0
  watch(
    () => route.params.id,
    async rawId => {
      const id = Array.isArray(rawId) ? rawId[0] : rawId
      const requestId = ++detailLoadId
      if (typeof id !== 'string' || !id.trim()) {
        toolsStore.clearCurrentTool()
        return
      }

      loading.value = true
      cancelRunSubmit()
      toolsStore.clearCurrentTool()
      resetRunForm()
      example.value = null
      try {
        await toolsStore.fetchToolDetail(id)
        if (requestId !== detailLoadId || String(route.params.id) !== id) {
          return
        }

        initializeFromSurface()
        await Promise.allSettled([
          userStore.isLoggedIn ? loadStandardProjectArtifacts() : Promise.resolve(),
          fetchExample(tool.value?.id ?? id)
        ])
      } finally {
        if (requestId === detailLoadId) {
          loading.value = false
        }
      }
    },
    { immediate: true }
  )

  watch(currentProjectId, (nextProjectId, previousProjectId) => {
    if (!tool.value) return
    // 项目切换后，作废在途提交并清掉上一个项目选中的产物/文件，避免跟着提交到新项目。
    if (nextProjectId !== previousProjectId) {
      cancelRunSubmit()
      clearInputFiles()
    }
    if (userStore.isLoggedIn) {
      void loadStandardProjectArtifacts()
    }
  })

  onBeforeUnmount(() => {
    cancelRunSubmit()
    detailLoadId += 1
    toolsStore.clearCurrentTool()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .tool-detail-page {
    padding: @spacing-xl 0;
    min-height: calc(100vh - @header-height - @footer-height);
  }

  .tool-detail {
    display: flex;
    justify-content: center;
  }

  .card {
    background: @bg-elevated;
    border: 1px solid @border-color;
    border-radius: @border-radius-lg;
    padding: @spacing-lg;
    box-shadow: @shadow-sm;
  }

  .tool-main {
    display: flex;
    width: 100%;
    max-width: @page-max-width;
    min-width: 0;
    flex-direction: column;
    gap: @spacing-xl;
  }

  .tool-form {
    .section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: @spacing-md;
      margin-bottom: @spacing-lg;
      flex-wrap: wrap;
    }

    .section-title {
      font-size: @font-size-lg;
      font-weight: @font-weight-semibold;
      margin-bottom: 0;
    }

  }

  .tool-run-summary {
    position: sticky;
    top: 0;
    z-index: 2;
    margin-bottom: @spacing-lg;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
    box-shadow: @shadow-sm;
  }

  .tool-run-summary__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-xs;

    h3 {
      margin: 0;
      color: @text-primary;
      font-size: @font-size-sm;
      font-weight: @font-weight-semibold;
    }
  }

  .tool-run-summary__grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
    gap: @spacing-sm @spacing-lg;
    margin: 0;
  }

  .tool-run-summary__item {
    min-width: 0;

    dt {
      margin-bottom: 4px;
      color: @text-tertiary;
      font-size: @font-size-xs;
    }

    dd {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: @spacing-xs;
      margin: 0;
      color: @text-primary;
      font-size: @font-size-sm;
      line-height: 1.5;
    }
  }

  .tool-run-summary__muted {
    color: @text-tertiary;
  }

  .tool-run-summary__hint {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
    line-height: 1.5;
  }

  .tool-project-context {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: @spacing-lg;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @accent-color-light;
  }

  .tool-project-context__label {
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
  }

  .tool-project-context__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .tool-project-context__create {
    color: @accent-color;
    font-size: @font-size-xs;
  }

  .tool-project-context__select {
    width: 100%;
  }

  .tool-project-context__hint {
    margin: 0;
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
    line-height: 1.5;
  }

  .tool-project-context__error {
    display: flex;
    align-items: center;
    gap: 4px;
    color: @error-color;
    font-size: @font-size-xs;
    line-height: 1.5;
  }

  :deep(.ant-btn-primary) {
    background: @accent-color;
    border-color: @accent-color;

    &:hover {
      background: @accent-color-hover;
      border-color: @accent-color-hover;
    }
  }

  @media (max-width: @screen-md) {
    .tool-detail-page {
      padding: @spacing-lg 0;
    }

    .card {
      padding: @spacing-md;
    }

    .tool-form .section-header {
      align-items: stretch;

      :deep(.ant-btn) {
        width: 100%;
      }
    }
  }
</style>
