<template>
  <p class="prepare-select-label">{{ t('targets.prepare.selectStructure') }}</p>
  <ul class="prepare-options" data-testid="prepare-structure-list">
    <li
      v-for="entry in inventory.entries"
      :key="entry.structure.id"
      class="prepare-option"
      :class="{ 'is-selected': selectedStructureId === entry.structure.id }"
      data-testid="prepare-structure-option"
      :data-structure-id="entry.structure.id"
    >
      <label class="prepare-option__main">
        <input
          type="radio"
          name="prepare-structure"
          :checked="selectedStructureId === entry.structure.id"
          @change="emit('select', entry.structure.id)"
        />
        <span class="prepare-option__name" data-testid="prepare-option-name">
          {{ entry.targetName }} / {{ entry.proteinName }} · {{ entry.structure.id.slice(0, 8) }}
        </span>
      </label>
      <div class="prepare-option__meta">
        <span data-testid="prepare-option-source">
          {{ t('targets.prepare.source') }}：{{ formatSourceType(entry.structure.source_type) }}
        </span>
        <span data-testid="prepare-option-version">
          {{ t('targets.prepare.version') }}：{{ formatStructureVersion(entry.structure, key => t(key)) }}
        </span>
        <span>
          {{ t('targets.prepare.createdAt') }}：{{ formatTargetDateTime(entry.structure.created_at) }}
        </span>
        <span class="prepare-option__id">
          {{ t('targets.prepare.structureId') }}：<code>{{ entry.structure.id }}</code>
        </span>
      </div>
      <StructurePreparationStatus
        :state="states[entry.structure.id]"
        :loading="Boolean(loadingIds[entry.structure.id])"
        :project-id="projectId"
        :structure-id="entry.structure.id"
        @recheck="emit('recheck', entry.structure)"
      />
    </li>
  </ul>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import StructurePreparationStatus from '@/components/targets/StructurePreparationStatus.vue'
  import {
    formatSourceType,
    formatStructureVersion,
    formatTargetDateTime
  } from '@/domain/targets/display'
  import type { ProjectStructureInventory } from '@/composables/useProjectStructures'
  import type { StructurePreparationState } from '@/domain/targets/preparation'
  import type { ProteinStructureDetail } from '@/types/targets'

  defineProps<{
    inventory: ProjectStructureInventory
    states: Record<string, StructurePreparationState | undefined>
    loadingIds: Record<string, boolean | undefined>
    projectId: string
    selectedStructureId: string
  }>()

  const emit = defineEmits<{
    (e: 'select', structureId: string): void
    (e: 'recheck', structure: ProteinStructureDetail): void
  }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .prepare-select-label {
    margin: @spacing-md 0 @spacing-xs;
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .prepare-options {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 45vh;
    overflow-y: auto;
  }

  .prepare-option {
    padding: @spacing-sm;
    margin-bottom: @spacing-xs;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    transition: border-color @transition-fast;

    &.is-selected {
      border-color: @primary-color;
      background: @accent-color-light;
    }
  }

  .prepare-option__main {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    cursor: pointer;
  }

  .prepare-option__name {
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .prepare-option__meta {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs @spacing-md;
    margin: @spacing-xs 0;
    color: @text-tertiary;
    font-size: @font-size-xs;

    code {
      font-family: @font-family-mono;
      word-break: break-all;
    }
  }
</style>
