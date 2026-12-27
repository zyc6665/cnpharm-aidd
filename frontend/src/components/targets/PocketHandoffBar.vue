<template>
  <div v-if="pocket" class="pocket-summary-bar" data-testid="pockets-selected-summary">
    <p class="pocket-summary">
      {{ t('targets.pockets.selectedBadge') }}：{{ t('targets.pockets.rank') }}
      #{{ pocket.rank ?? '-' }} ·
      {{ t('targets.pockets.score') }} {{ formatPocketScore(pocket.score) }} ·
      {{ t('targets.pockets.center') }} {{ formatPocketCenter(pocket.center) }} ·
      {{ t('targets.pockets.volume') }} {{ formatPocketVolume(pocket.volume) }}
    </p>
    <div class="pocket-summary-actions">
      <a-button
        size="small"
        type="primary"
        :loading="loading"
        :disabled="loading || !ready"
        data-testid="pockets-handoff-generation"
        @click="emit('generation')"
      >
        {{ t('targets.pockets.useForGeneration') }}
      </a-button>
      <a-button
        size="small"
        :loading="loading"
        :disabled="loading || !ready"
        data-testid="pockets-handoff-screening"
        @click="emit('screening')"
      >
        {{ t('targets.pockets.useForScreening') }}
      </a-button>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import {
    formatPocketCenter,
    formatPocketScore,
    formatPocketVolume
  } from '@/domain/targets'
  import type { PocketSummary } from '@/types/targets'

  defineProps<{
    pocket: PocketSummary | null
    loading?: boolean
    ready?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'generation'): void
    (e: 'screening'): void
  }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .pocket-summary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm @spacing-md;
    margin: 0 0 @spacing-sm;
  }

  .pocket-summary {
    margin: 0;
    color: @text-secondary;
    font-family: @font-family-mono;
    font-size: @font-size-sm;
  }

  .pocket-summary-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
  }
</style>
