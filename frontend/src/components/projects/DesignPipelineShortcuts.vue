<template>
  <section class="design-shortcuts" data-testid="design-pipeline-shortcuts">
    <div class="shortcuts-head">
      <span class="shortcuts-title">{{ t('projectWorkspace.pipeline.shortcutsTitle') }}</span>
      <span
        v-if="!showGuided"
        class="shortcuts-hint"
        data-testid="design-pipeline-direct-hint"
      >
        {{ t('projectWorkspace.pipeline.nonGuidedHint') }}
      </span>
    </div>
    <div class="shortcut-groups">
      <div v-for="group in groups" :key="group.groupKey" class="shortcut-group">
        <span class="shortcut-group__label">{{ t(group.labelKey) }}</span>
        <div class="shortcut-group__items">
          <router-link
            v-for="item in group.items"
            :key="item.key"
            :to="item.to"
            class="shortcut-link"
            :data-testid="`design-shortcut-${item.key}`"
          >
            {{ t(item.labelKey) }}
          </router-link>
        </div>
      </div>
      <div class="shortcut-group">
        <span class="shortcut-group__label">{{ t('projectWorkspace.pipeline.prepareGroup') }}</span>
        <div class="shortcut-group__items">
          <router-link
            :to="structurePreparePath"
            class="shortcut-link"
            data-testid="design-pipeline-structure-prepare"
          >
            {{ t('projectWorkspace.pipeline.structurePrepare') }}
          </router-link>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { DesignNavGroup } from '@/domain/design/navigation'

defineProps<{
  groups: DesignNavGroup[]
  structurePreparePath: string
  showGuided: boolean
}>()

const { t } = useI18n()
</script>

<style scoped lang="less">
@import '@/assets/styles/variables.less';

.design-shortcuts {
  display: flex;
  flex-direction: column;
  gap: @spacing-sm;
  padding: @spacing-md;
  border: 1px solid @border-color;
  border-radius: @border-radius-lg;
  background: @bg-surface;
}

.shortcuts-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: @spacing-md;
  flex-wrap: wrap;
}

.shortcuts-title {
  color: @text-primary;
  font-size: @font-size-md;
  font-weight: @font-weight-semibold;
}

.shortcuts-hint {
  color: @text-tertiary;
  font-size: @font-size-xs;
}

.shortcut-groups {
  display: flex;
  flex-wrap: wrap;
  gap: @spacing-md;
}

.shortcut-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: @spacing-xs;
}

.shortcut-group__label {
  color: @text-tertiary;
  font-size: @font-size-xs;
  font-weight: @font-weight-semibold;
  margin-right: @spacing-xs;
}

.shortcut-group__items {
  display: flex;
  flex-wrap: wrap;
  gap: @spacing-xs;
}

.shortcut-link {
  padding: 4px 10px;
  border: 1px solid @border-color-split;
  border-radius: @border-radius-base;
  color: @text-secondary;
  font-size: @font-size-sm;
  text-decoration: none;

  &:hover {
    border-color: @accent-color;
    color: @accent-color;
  }
}
</style>
