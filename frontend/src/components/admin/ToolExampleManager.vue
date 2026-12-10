<template>
  <section class="detail-section tool-example-section">
    <h3>示例输入</h3>
    <a-alert
      show-icon
      type="info"
      message="示例会出现在工具详情页的「使用示例」面板。"
      description="params 必须符合该版本 parameters_schema；文件按输入槽上传，两阶段上传完成前示例不可用。详情页只读取当前版本的首条可用示例。"
    />
    <a-alert
      v-if="forbidden"
      show-icon
      type="warning"
      message="没有示例管理权限"
      description="示例管理仅限管理员操作，请使用管理员账号登录。"
    />

    <a-space class="tool-example-toolbar" wrap>
      <a-select
        v-model:value="versionId"
        :options="versionOptions"
        :loading="versionsLoading"
        style="width: 220px"
        placeholder="选择工具版本"
        @change="handleVersionChange"
      />
      <a-button :loading="loading" :disabled="!versionId" @click="loadVersionData()">
        刷新
      </a-button>
      <a-button
        type="primary"
        :disabled="!versionId || forbidden || busy"
        @click="openCreate"
      >
        新建示例
      </a-button>
    </a-space>

    <a-alert
      v-if="loadError"
      show-icon
      type="warning"
      message="示例列表加载失败"
      :description="loadError"
    >
      <template #action>
        <a-button size="small" :disabled="!versionId" @click="loadVersionData()">
          重试
        </a-button>
      </template>
    </a-alert>

    <a-table
      v-if="examples.length"
      :data-source="examples"
      :columns="columns"
      row-key="id"
      size="small"
      :pagination="false"
      :loading="loading"
      class="tool-example-table"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'files'">
          <a-space v-if="record.files.length" wrap size="small">
            <a-tag v-for="file in record.files" :key="file.field">
              {{ file.field }} · {{ file.filename }}
            </a-tag>
          </a-space>
          <span v-else class="muted-action">未上传文件</span>
        </template>
        <template v-else-if="column.key === 'usable'">
          <a-tag :color="record.usable ? 'green' : 'orange'">
            {{ record.usable ? '可用' : '未完成' }}
          </a-tag>
        </template>
        <template v-else-if="column.key === 'actions'">
          <a-popconfirm
            title="删除后示例及其文件将退役，确定删除？"
            ok-text="删除"
            cancel-text="取消"
            :disabled="busy || forbidden"
            @confirm="handleDelete(record)"
          >
            <a-button size="small" type="link" danger :disabled="busy || forbidden">
              删除
            </a-button>
          </a-popconfirm>
        </template>
      </template>
      <template #expandedRowRender="{ record }">
        <div class="tool-example-slots">
          <div v-for="slot in slots" :key="slot.name" class="tool-example-slot">
            <div class="tool-example-slot-meta">
              <strong>{{ slot.name }}</strong>
              <a-tag v-if="slot.required" color="red">必填</a-tag>
              <span class="muted-action">
                {{ uploadedFilename(record, slot.name) || '未上传' }}
              </span>
            </div>
            <a-upload
              :show-upload-list="false"
              :disabled="busy || forbidden"
              :before-upload="(file: File) => {
                void handleUpload(record, slot.name, file)
                return false
              }"
            >
              <a-button
                size="small"
                :loading="uploadingKey === `${record.id}:${slot.name}`"
                :disabled="busy || forbidden"
              >
                上传/替换文件
              </a-button>
            </a-upload>
          </div>
          <span v-if="!slots.length" class="muted-action">
            该工具版本未声明输入槽，只能配置参数
          </span>
        </div>
      </template>
    </a-table>
    <AppEmptyState
      v-else-if="!loading && !loadError"
      size="compact"
      title="暂无示例"
      description="新建示例并按槽位上传文件后，示例才会在工具详情页展示。"
    />

    <a-modal
      v-model:open="createOpen"
      title="新建示例"
      :confirm-loading="creating"
      ok-text="创建"
      cancel-text="取消"
      :ok-button-props="{ disabled: busy }"
      @ok="handleCreate"
    >
      <a-form layout="vertical">
        <a-form-item label="目标版本">
          <a-tag>{{ createVersionLabel }}</a-tag>
        </a-form-item>
        <a-form-item label="名称" required>
          <a-input v-model:value="draft.name" placeholder="例如 default" />
        </a-form-item>
        <a-form-item label="说明">
          <a-input v-model:value="draft.description" placeholder="展示给用户的示例说明" />
        </a-form-item>
        <a-form-item label="参数 JSON" required>
          <a-textarea v-model:value="draft.paramsText" :rows="8" />
        </a-form-item>
        <a-alert v-if="paramsError" show-icon type="error" :message="paramsError" />
      </a-form>
    </a-modal>
  </section>
</template>

<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { message } from 'ant-design-vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import {
    createToolVersionExample,
    deleteToolVersionExample,
    getToolVersionExampleSchema,
    getToolVersions,
    listToolVersionExamples,
    uploadToolVersionExampleFile
  } from '@/api/tools'
  import {
    extractToolExampleErrorMessage,
    parseToolExampleParams
  } from '@/domain/tool-packages/example-inputs'
  import type { ToolExampleInput, ToolExampleSlot } from '@/types/tool-packages'
  import type { ToolVersion } from '@/types/models'

  const props = defineProps<{
    toolId: string
    defaultVersionId?: string | null
  }>()

  const versions = ref<ToolVersion[]>([])
  const versionsLoading = ref(false)
  const versionId = ref<string | undefined>()
  const examples = ref<ToolExampleInput[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const forbidden = ref(false)
  const busy = ref(false)
  const uploadingKey = ref('')
  const createOpen = ref(false)
  const creating = ref(false)
  const createVersionId = ref<string | undefined>()
  const paramsError = ref('')
  const draft = reactive({ name: '', description: '', paramsText: '{}' })
  let loadSeq = 0

  const versionOptions = computed(() =>
    versions.value.map(item => ({ value: item.id, label: item.version }))
  )
  const slots = ref<ToolExampleSlot[]>([])
  const createVersionLabel = computed(
    () =>
      versions.value.find(item => item.id === createVersionId.value)?.version ?? '-'
  )
  const columns = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 160 },
    { title: '文件', key: 'files' },
    { title: '状态', key: 'usable', width: 100 },
    { title: '创建时间', dataIndex: 'created_at', key: 'created_at', width: 180 },
    { title: '操作', key: 'actions', width: 90 }
  ]

  function axiosStatus(error: unknown): number | undefined {
    if (typeof error === 'object' && error && 'response' in error) {
      return (error as { response?: { status?: number } }).response?.status
    }
    return undefined
  }

  async function loadVersions() {
    if (!props.toolId) return
    versionsLoading.value = true
    try {
      const res = await getToolVersions(props.toolId)
      versions.value = res.data ?? []
      const preferred =
        versions.value.find(item => item.id === props.defaultVersionId) ??
        versions.value.find(item => item.is_active) ??
        versions.value[0]
      versionId.value = preferred?.id
      await loadVersionData()
    } catch (error) {
      if (axiosStatus(error) === 403) forbidden.value = true
      loadError.value = extractToolExampleErrorMessage(error, '工具版本加载失败')
    } finally {
      versionsLoading.value = false
    }
  }

  async function loadVersionData() {
    const targetVersion = versionId.value
    const seq = ++loadSeq
    examples.value = []
    slots.value = []
    loadError.value = ''
    if (!props.toolId || !targetVersion) return
    loading.value = true
    try {
      const [schemaRes, listRes] = await Promise.all([
        getToolVersionExampleSchema(props.toolId, targetVersion),
        listToolVersionExamples(props.toolId, targetVersion)
      ])
      if (seq !== loadSeq || targetVersion !== versionId.value) return
      slots.value = schemaRes.data?.slots ?? []
      examples.value = listRes.data ?? []
    } catch (error) {
      if (seq !== loadSeq || targetVersion !== versionId.value) return
      if (axiosStatus(error) === 403) forbidden.value = true
      loadError.value = extractToolExampleErrorMessage(error, '示例数据加载失败')
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  function handleVersionChange(value: unknown) {
    if (creating.value) return
    versionId.value = String(value)
    void loadVersionData()
  }

  function openCreate() {
    if (busy.value || forbidden.value) return
    createVersionId.value = versionId.value
    draft.name = ''
    draft.description = ''
    draft.paramsText = '{}'
    paramsError.value = ''
    createOpen.value = true
  }

  async function handleCreate() {
    if (creating.value || busy.value || !createVersionId.value) return
    if (!draft.name.trim()) {
      paramsError.value = '示例名称不能为空'
      return
    }
    let params: Record<string, unknown>
    try {
      params = parseToolExampleParams(draft.paramsText)
    } catch (error) {
      paramsError.value = extractToolExampleErrorMessage(error, '参数 JSON 无效')
      return
    }
    paramsError.value = ''
    creating.value = true
    try {
      await createToolVersionExample(props.toolId, createVersionId.value, {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        params
      })
      message.success('示例已创建')
      createOpen.value = false
      if (createVersionId.value === versionId.value) {
        await loadVersionData()
      }
    } catch (error) {
      if (axiosStatus(error) === 403) forbidden.value = true
      paramsError.value = extractToolExampleErrorMessage(error, '创建失败')
    } finally {
      creating.value = false
    }
  }

  async function handleUpload(record: ToolExampleInput, field: string, file: File) {
    const targetVersion = versionId.value
    if (!targetVersion || busy.value || forbidden.value) return
    const key = `${record.id}:${field}`
    busy.value = true
    uploadingKey.value = key
    try {
      const res = await uploadToolVersionExampleFile(
        props.toolId,
        targetVersion,
        record.id,
        field,
        file
      )
      const updated = res.data
      if (updated && targetVersion === versionId.value) {
        examples.value = examples.value.map(item =>
          item.id === updated.id ? updated : item
        )
      }
      message.success(`${field} 已上传`)
    } catch (error) {
      if (axiosStatus(error) === 403) forbidden.value = true
      message.error(extractToolExampleErrorMessage(error, '上传失败'))
    } finally {
      uploadingKey.value = ''
      busy.value = false
    }
  }

  async function handleDelete(record: ToolExampleInput) {
    const targetVersion = versionId.value
    if (!targetVersion || busy.value || forbidden.value) return
    busy.value = true
    try {
      await deleteToolVersionExample(props.toolId, targetVersion, record.id)
      message.success('示例已删除')
      if (targetVersion === versionId.value) {
        await loadVersionData()
      }
    } catch (error) {
      if (axiosStatus(error) === 403) forbidden.value = true
      message.error(extractToolExampleErrorMessage(error, '删除失败'))
    } finally {
      busy.value = false
    }
  }

  function uploadedFilename(record: ToolExampleInput, field: string): string {
    return record.files.find(item => item.field === field)?.filename ?? ''
  }

  watch(
    () => [props.toolId, props.defaultVersionId] as const,
    () => {
      examples.value = []
      forbidden.value = false
      void loadVersions()
    },
    { immediate: true }
  )
</script>

<style scoped>
  .tool-example-toolbar {
    margin: 12px 0;
  }

  .tool-example-table {
    margin-top: 8px;
  }

  .tool-example-slots {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .tool-example-slot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .tool-example-slot-meta {
    display: flex;
    align-items: center;
    gap: 8px;
  }
</style>
