<template>
  <a-drawer
    :open="open"
    class="compatible-tools-drawer"
    width="560"
    data-testid="compatible-tools-drawer"
    :title="t('results.compatibleTools.title')"
    destroy-on-close
    @update:open="handleOpenChange"
    @close="handleOpenChange(false)"
  >
    <template v-if="artifact">
      <p class="compat-subject" data-testid="compatible-tools-subject">
        {{ artifactTitle }} · v{{ artifact.version ?? '-' }}
      </p>
      <a-alert
        v-if="source === 'type_only'"
        class="compat-alert"
        type="warning"
        show-icon
        data-testid="compatible-tools-type-only-hint"
        :message="t('results.compatibleTools.typeOnlyTitle')"
        :description="t('results.compatibleTools.typeOnlyHint')"
      />
      <a-alert
        v-if="loadError"
        class="compat-alert"
        type="error"
        show-icon
        data-testid="compatible-tools-error"
        :message="t('results.compatibleTools.loadFailed')"
      >
        <template #action>
          <a-button size="small" data-testid="compatible-tools-retry" @click="loadRecommendations">
            {{ t('results.compatibleTools.retry') }}
          </a-button>
        </template>
      </a-alert>

      <a-spin :spinning="loading">
        <p v-if="loading" class="compat-empty">{{ t('results.compatibleTools.loading') }}</p>
        <AppEmptyState
          v-else-if="!loadError && items.length === 0"
          data-testid="compatible-tools-empty"
          :title="t('results.compatibleTools.empty')"
          :description="t('results.compatibleTools.emptyHint')"
        />
        <ul v-else-if="items.length > 0" class="compat-list">
          <li
            v-for="item in items"
            :key="`${item.tool_id || item.tool_slug}:${item.input_slot}`"
            class="compat-item"
            data-testid="compatible-tool-item"
          >
            <div class="compat-item__head">
              <button type="button" class="compat-item__open" data-testid="compatible-tool-open" @click="openCompatibleTool(item)">
                {{ item.tool_name || item.tool_slug }}
              </button>
              <a-tag :color="compatibleToolStatusColor(item.status)" data-testid="compatible-tool-status">
                {{ t(compatibleToolStatusKey(item.status)) }}
              </a-tag>
            </div>
            <div class="compat-item__meta">
              <span>{{ t('results.compatibleTools.inputSlot') }}: <span class="mono-cell">{{ item.input_slot }}</span></span>
              <span v-if="item.selected_role">{{ t('results.compatibleTools.selectedRole') }}: {{ item.selected_role }}</span>
            </div>
            <p v-if="item.reason" class="compat-item__reason">{{ item.reason }}</p>
            <p v-if="item.suggested_tool_slug" class="compat-item__suggest">
              {{ t('results.compatibleTools.suggested', { slug: item.suggested_tool_slug }) }}
            </p>
          </li>
        </ul>
      </a-spin>
      <p class="compat-jump-hint">{{ t('results.compatibleTools.jumpHint') }}</p>
    </template>

    <div class="compat-footer">
      <a-space wrap>
        <a-button v-if="artifact?.versionId" :loading="downloading" data-testid="compatible-tools-download" @click="handleDownload">
          {{ t('results.compatibleTools.download') }}
        </a-button>
        <a-button data-testid="compatible-tools-close" @click="handleOpenChange(false)">
          {{ t('common.cancel') }}
        </a-button>
      </a-space>
    </div>
  </a-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { message } from 'ant-design-vue'
import AppEmptyState from '@/components/common/AppEmptyState.vue'
import { buildArtifactVersionDownloadUrl } from '@/api/artifacts'
import { buildArtifactDisplay } from '@/domain/artifacts/presentation'
import {
  buildCompatibleToolPath,
  compatibleToolStatusColor,
  compatibleToolStatusKey,
  loadCompatibleToolRecommendations,
  type CompatibleToolItem,
  type CompatibleToolSource
} from '@/domain/results'
import { triggerProtectedFileDownload } from '@/utils/protected-file-access'

export interface CompatibleToolsDrawerSubject {
  id: string
  versionId?: string | null
  version?: number | null
  name?: string | null
  filename?: string | null
  artifactType?: string | null
  semanticType?: string | null
  standardType?: string | null
}

const props = defineProps<{
  open: boolean
  projectId?: string | null
  artifact: CompatibleToolsDrawerSubject | null
}>()
const emit = defineEmits<{ (event: 'update:open', value: boolean): void }>()

const router = useRouter()
const { t } = useI18n()
const loading = ref(false)
const loadError = ref(false)
const downloading = ref(false)
const source = ref<CompatibleToolSource>('server')
const items = ref<CompatibleToolItem[]>([])
let requestToken = 0

const artifactTitle = computed(() => {
  const s = props.artifact
  return s ? buildArtifactDisplay({ name: s.name, artifactType: s.artifactType, semanticType: s.semanticType, standardType: s.standardType, version: s.version, filename: s.filename }, t).title : ''
})

function handleOpenChange(value: boolean): void {
  emit('update:open', value)
}

async function loadRecommendations(): Promise<void> {
  const s = props.artifact
  if (!props.open || !s?.id) return
  const token = ++requestToken
  loading.value = true
  loadError.value = false
  source.value = 'server'
  items.value = []
  try {
    const result = await loadCompatibleToolRecommendations(
      { id: s.id, version_id: s.versionId ?? null, artifact_type: s.artifactType ?? null, semantic_type: s.semanticType ?? null, standard_type: s.standardType ?? null },
      s.versionId ?? null
    )
    if (token !== requestToken) return
    source.value = result.source
    items.value = result.items
  } catch {
    if (token === requestToken) loadError.value = true
  } finally {
    if (token === requestToken) loading.value = false
  }
}

watch(
  () => [props.open, props.artifact?.id ?? '', props.artifact?.versionId ?? ''] as const,
  ([isOpen]) => {
    if (!isOpen) {
      requestToken += 1
      return
    }
    void loadRecommendations()
  },
  { immediate: true }
)

function openCompatibleTool(item: CompatibleToolItem): void {
  const toolId = item.tool_id || item.tool_slug
  if (!toolId || !router || typeof router.push !== 'function') return
  emit('update:open', false)
  void router.push(
    buildCompatibleToolPath(toolId, {
      projectId: props.projectId ?? undefined,
      artifactId: props.artifact?.id ?? null,
      versionId: item.artifact_version_id || props.artifact?.versionId || null,
      inputSlot: item.input_slot
    })
  )
}

async function handleDownload(): Promise<void> {
  const s = props.artifact
  if (!s?.id || !s.versionId || downloading.value) return
  downloading.value = true
  try {
    await triggerProtectedFileDownload({
      url: buildArtifactVersionDownloadUrl(s.id, s.versionId),
      filename: s.filename || s.name || undefined
    })
    message.success(t('results.detail.downloadStarted'))
  } catch {
    message.error(t('results.detail.downloadFailed'))
  } finally {
    downloading.value = false
  }
}
</script>

<style scoped lang="less">
@import '@/assets/styles/variables.less';
.compat-subject { margin: 0 0 @spacing-md; color: @text-secondary; font-weight: @font-weight-medium; }
.compat-alert { margin-bottom: @spacing-md; }
.compat-empty { padding: @spacing-lg; color: @text-tertiary; text-align: center; background: @bg-surface; border: 1px dashed @border-color; border-radius: @border-radius-md; }
.compat-list { display: flex; flex-direction: column; gap: @spacing-md; padding: 0; margin: 0 0 @spacing-md; list-style: none; }
.compat-item { padding: @spacing-md; border: 1px solid @border-color; border-radius: @border-radius-md; background: @bg-elevated; }
.compat-item__head { display: flex; align-items: center; justify-content: space-between; gap: @spacing-sm; }
.compat-item__open { padding: 0; border: none; background: none; color: @primary-color; font-size: @font-size-md; font-weight: @font-weight-medium; text-align: left; cursor: pointer; }
.compat-item__meta { display: flex; flex-wrap: wrap; gap: @spacing-md; margin-top: @spacing-xs; color: @text-tertiary; font-size: @font-size-xs; }
.compat-item__reason, .compat-item__suggest { margin: @spacing-xs 0 0; color: @text-secondary; font-size: @font-size-sm; }
.compat-jump-hint { margin: 0; color: @text-tertiary; font-size: @font-size-xs; }
.compat-footer { padding-top: @spacing-md; margin-top: @spacing-md; border-top: 1px solid @border-color; }
.mono-cell { font-family: @font-family-mono; font-size: @font-size-xs; word-break: break-all; }
</style>
