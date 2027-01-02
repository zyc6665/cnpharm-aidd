<template>
  <section class="task-artifact-outputs" data-testid="task-artifact-outputs">
    <header class="task-artifact-outputs__header">
      <h4>{{ t('tasks.taskOutputs.title') }}</h4>
      <span
        v-if="items.length"
        class="task-artifact-outputs__count"
        data-testid="task-artifact-outputs-count"
      >
        {{ t('tasks.taskOutputs.count', { count: summary.total }) }}
      </span>
    </header>

    <p v-if="loading" class="task-artifact-outputs__hint" data-testid="task-artifact-outputs-loading">
      {{ t('tasks.taskOutputs.loading') }}
    </p>
    <p v-else-if="loadError" class="task-artifact-outputs__hint is-warning" data-testid="task-artifact-outputs-error">
      {{ t('tasks.taskOutputs.loadFailed') }}
    </p>

    <div v-if="items.length" class="task-artifact-outputs__list">
      <article
        v-for="item in items"
        :key="item.key"
        class="task-artifact-output"
        data-testid="task-artifact-output-item"
        :data-artifact-id="item.artifactId"
        :data-version-id="item.versionId ?? ''"
      >
        <div class="task-artifact-output__meta">
          <strong class="task-artifact-output__title">{{ displayTitle(item) }}</strong>
          <span v-if="item.filename" class="task-artifact-output__file">{{ item.filename }}</span>
          <span class="task-artifact-output__tags">
            <span class="task-artifact-output__tag">{{ displayType(item) }}</span>
            <span v-if="item.version !== null" class="task-artifact-output__tag">
              {{ t('tasks.taskOutputs.versionLabel', { version: item.version }) }}
            </span>
            <span v-if="item.versionId" class="task-artifact-output__tag mono">
              {{ shortId(item.versionId) }}
            </span>
            <span v-if="item.sizeBytes !== null" class="task-artifact-output__tag">
              {{ formatSize(item.sizeBytes) }}
            </span>
          </span>
        </div>

        <div class="task-artifact-output__actions">
          <a
            v-if="item.downloadable && item.downloadUrl"
            class="task-artifact-output__link"
            data-testid="task-output-download"
            :href="item.downloadUrl"
            @click.prevent="download(item)"
          >
            {{ t('tasks.taskOutputs.download') }}
          </a>
          <span
            v-else
            class="task-artifact-output__disabled"
            data-testid="task-output-download-disabled"
          >
            {{ t('tasks.taskOutputs.noVersion') }}
          </span>

          <button
            v-if="canOpenCompatibleTools(item)"
            type="button"
            class="task-artifact-output__next-btn"
            data-testid="task-output-compatible-tools"
            @click="openCompatibleTools(item)"
          >
            {{ t('tasks.taskOutputs.nextStep') }}
          </button>

          <router-link
            v-if="item.lineageLink"
            class="task-artifact-output__link"
            data-testid="task-output-lineage-link"
            :to="item.lineageLink"
          >
            {{ t('tasks.taskOutputs.lineage') }}
          </router-link>

          <router-link
            class="task-artifact-output__link"
            data-testid="task-output-result-link"
            :to="item.resultDetailLink"
          >
            {{ t('tasks.taskOutputs.resultDetail') }}
          </router-link>
        </div>
      </article>
    </div>

    <div
      v-else-if="!loading"
      class="task-artifact-outputs__empty"
      data-testid="task-artifact-outputs-empty"
    >
      <strong>{{ t('tasks.taskOutputs.emptyTitle') }}</strong>
      <p>{{ t('tasks.taskOutputs.emptyHint') }}</p>
      <router-link
        v-if="detailPath"
        class="task-artifact-output__link"
        data-testid="task-output-empty-detail-link"
        :to="detailPath"
      >
        {{ t('tasks.viewDetail') }}
      </router-link>
    </div>

    <CompatibleToolsDrawer
      v-if="compatOpen"
      v-model:open="compatOpen"
      :project-id="projectId"
      :artifact="compatArtifact"
    />
  </section>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import CompatibleToolsDrawer, {
    type CompatibleToolsDrawerSubject
  } from './CompatibleToolsDrawer.vue'
  import { buildArtifactDisplay } from '@/domain/artifacts/presentation'
  import {
    buildTaskArtifactOutputs,
    summarizeTaskArtifactOutputs,
    type TaskArtifactOutputItem
  } from '@/domain/artifacts/task-links'
  import { formatTaskFileSize } from '@/domain/tasks'
  import type { ResultOutputArtifact } from '@/types/compounds'
  import { triggerProtectedFileDownload } from '@/utils/protected-file-access'

  const props = defineProps<{
    taskId: string
    projectId?: string | null
    outputs?: ResultOutputArtifact[] | null
    loading?: boolean
    loadError?: boolean
    /** 结果页缺输出时用于回到任务详情/日志的路径。 */
    detailPath?: string | null
  }>()

  const { t } = useI18n()

  const items = computed(() =>
    buildTaskArtifactOutputs(props.outputs ?? [], {
      projectId: props.projectId,
      taskId: props.taskId
    })
  )
  const summary = computed(() => summarizeTaskArtifactOutputs(items.value))

  function display(item: TaskArtifactOutputItem) {
    return buildArtifactDisplay(
      {
        name: item.name,
        artifactType: item.artifactType,
        semanticType: item.semanticType,
        standardType: item.standardType,
        version: item.version,
        filename: item.filename
      },
      t
    )
  }

  function displayTitle(item: TaskArtifactOutputItem): string {
    return display(item).title
  }

  function displayType(item: TaskArtifactOutputItem): string {
    return t(display(item).typeKey)
  }

  function shortId(value: string): string {
    return value.length > 8 ? value.slice(0, 8) : value
  }

  function formatSize(bytes: number | null): string {
    if (typeof bytes !== 'number') return '-'
    return formatTaskFileSize(bytes)
  }

  const compatOpen = ref(false)
  const compatArtifact = ref<CompatibleToolsDrawerSubject | null>(null)

  function isRunReportOutput(item: TaskArtifactOutputItem): boolean {
    const candidates = [item.semanticType, item.standardType, item.artifactType]
    return candidates.some((raw) => {
      if (typeof raw !== 'string') return false
      return raw.trim().split('@')[0] === 'run_report'
    })
  }

  function canOpenCompatibleTools(item: TaskArtifactOutputItem): boolean {
    return Boolean(item.artifactId && item.versionId) && !isRunReportOutput(item)
  }

  function openCompatibleTools(item: TaskArtifactOutputItem): void {
    if (!canOpenCompatibleTools(item)) return
    compatArtifact.value = {
      id: item.artifactId,
      versionId: item.versionId,
      version: item.version,
      name: item.name,
      filename: item.filename,
      artifactType: item.artifactType,
      semanticType: item.semanticType,
      standardType: item.standardType
    }
    compatOpen.value = true
  }

  async function download(item: TaskArtifactOutputItem): Promise<void> {
    if (!item.downloadable || !item.downloadUrl) return
    try {
      await triggerProtectedFileDownload({
        url: item.downloadUrl,
        filename: item.filename || `${item.versionId ?? item.artifactId}.artifact`
      })
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .task-artifact-outputs {
    display: grid;
    gap: @spacing-sm;
    padding: @spacing-sm 0;

    &__header {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: @spacing-sm;

      h4 {
        margin: 0;
        color: @text-primary;
        font-size: @font-size-sm;
        font-weight: @font-weight-semibold;
      }
    }

    &__count {
      color: @text-tertiary;
      font-size: @font-size-xs;
    }

    &__hint {
      margin: 0;
      color: @text-tertiary;
      font-size: @font-size-xs;

      &.is-warning {
        color: @warning-color;
      }
    }

    &__list {
      display: grid;
      gap: @spacing-xs;
    }

    &__empty {
      display: grid;
      gap: 4px;
      padding: @spacing-sm;
      border: 1px dashed @border-color;
      border-radius: @border-radius-md;
      background: @bg-elevated;

      strong {
        color: @text-primary;
        font-size: @font-size-sm;
      }

      p {
        margin: 0;
        color: @text-secondary;
        font-size: @font-size-xs;
        line-height: 1.5;
      }
    }
  }

  .task-artifact-output {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-surface;

    &__meta {
      min-width: 0;
      display: grid;
      gap: 2px;
    }

    &__title {
      color: @text-primary;
      font-size: @font-size-sm;
      overflow-wrap: anywhere;
    }

    &__file {
      color: @text-tertiary;
      font-size: @font-size-xs;
      overflow-wrap: anywhere;
    }

    &__tags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    &__tag {
      padding: 0 6px;
      border-radius: 10px;
      background: @bg-elevated;
      color: @text-secondary;
      font-size: @font-size-xs;
      line-height: 18px;
    }

    &__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: @spacing-sm;
    }

    &__link {
      color: @accent-color;
      font-size: @font-size-xs;
      font-weight: @font-weight-medium;
    }

    &__next-btn {
      padding: 2px 8px;
      border: 1px solid @accent-color;
      border-radius: @border-radius-base;
      background: @accent-color-light;
      color: @accent-color;
      font-size: @font-size-xs;
      font-weight: @font-weight-medium;
      line-height: 1.4;
      cursor: pointer;

      &:hover {
        opacity: 0.88;
      }
    }

    &__disabled {
      color: @text-tertiary;
      font-size: @font-size-xs;
    }
  }

  .mono {
    font-family: monospace;
  }
</style>
