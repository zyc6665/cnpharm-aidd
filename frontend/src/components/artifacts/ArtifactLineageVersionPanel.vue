<template>
  <aside class="lineage-panel lineage-version-panel" data-testid="lineage-version-panel">
    <h3 class="lineage-panel__title">{{ t('artifacts.lineage.versionList.title') }}</h3>
    <input
      :value="search"
      type="search"
      class="lineage-version-search"
      data-testid="lineage-version-search"
      :placeholder="t('artifacts.lineage.versionList.searchPlaceholder')"
      :aria-label="t('artifacts.lineage.versionList.searchPlaceholder')"
      @input="onSearchInput"
    />
    <div class="lineage-version-list" role="listbox">
      <button
        v-for="option in versions"
        :key="option.versionNodeId"
        type="button"
        class="lineage-version-option"
        :class="{ 'is-selected': option.versionNodeId === selectedVersionNodeId }"
        data-testid="lineage-version-option"
        :data-version-id="option.versionId ?? option.versionNodeId"
        :data-node-id="option.versionNodeId"
        role="option"
        :aria-selected="option.versionNodeId === selectedVersionNodeId"
        @click="emit('select', option.versionNodeId)"
      >
        <span class="lineage-version-option__artifact">{{ option.artifactLabel || option.label }}</span>
        <span class="lineage-version-option__label">
          {{ option.label }}
          <em v-if="option.isLatest" class="lineage-badge is-latest">
            {{ t('artifacts.lineage.versionList.latest') }}
          </em>
        </span>
        <span class="lineage-version-option__meta">
          <span v-if="option.versionId" class="mono">{{ shortId(option.versionId) }}</span>
          <span
            v-if="option.provenance === 'artifact_fallback'"
            class="lineage-badge is-fallback"
          >{{ t('artifacts.lineage.badges.fallback') }}</span>
          <span
            v-else-if="option.provenance === 'unknown'"
            class="lineage-badge is-unknown"
          >{{ t('artifacts.lineage.badges.unknown') }}</span>
          <span v-if="!option.download.canDownload" class="lineage-badge is-blocked">
            {{ t('artifacts.lineage.badges.downloadBlocked') }}
          </span>
        </span>
      </button>
      <p v-if="!versions.length" class="lineage-empty-hint" data-testid="lineage-version-empty">
        {{ t('artifacts.lineage.versionList.empty') }}
      </p>
    </div>
  </aside>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import type { LineageVersionOption } from '@/domain/artifacts/lineage'

  defineProps<{
    versions: LineageVersionOption[]
    selectedVersionNodeId: string | null
    search: string
  }>()

  const emit = defineEmits<{
    (event: 'update:search', value: string): void
    (event: 'select', versionNodeId: string): void
  }>()

  const { t } = useI18n()

  function onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null
    emit('update:search', target?.value ?? '')
  }

  function shortId(value: string): string {
    return value.length > 8 ? value.slice(0, 8) : value
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .lineage-panel {
    min-width: 0;
    display: grid;
    gap: @spacing-sm;
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .lineage-panel__title {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
  }

  .lineage-version-search {
    width: 100%;
    padding: 4px 8px;
    border: 1px solid @border-color;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    color: @text-primary;
    font-size: @font-size-xs;
  }

  .lineage-version-list {
    display: grid;
    gap: 4px;
    max-height: 400px;
    overflow: auto;
  }

  .lineage-version-option {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 6px 8px;
    border: 1px solid @border-color;
    border-left: 3px solid transparent;
    border-radius: @border-radius-sm;
    background: @bg-surface;
    text-align: left;
    cursor: pointer;
  }

  .lineage-version-option.is-selected {
    border-left-color: @primary-color;
    background: @primary-color-light;
  }

  .lineage-version-option__artifact {
    color: @text-tertiary;
    font-size: @font-size-xs;
    overflow-wrap: anywhere;
  }

  .lineage-version-option__label {
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
    overflow-wrap: anywhere;
  }

  .lineage-version-option__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .lineage-badge {
    display: inline-block;
    padding: 0 6px;
    border-radius: 10px;
    background: @bg-surface;
    color: @text-secondary;
    font-size: @font-size-xs;
    font-style: normal;
    line-height: 18px;
  }

  .lineage-badge.is-latest {
    background: @success-color;
    color: #fff;
  }

  .lineage-badge.is-fallback {
    background: @warning-color-light;
    color: @text-primary;
  }

  .lineage-badge.is-unknown,
  .lineage-badge.is-blocked {
    background: @error-color-light;
    color: @text-primary;
  }

  .lineage-empty-hint {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .mono {
    font-family: monospace;
  }
</style>
