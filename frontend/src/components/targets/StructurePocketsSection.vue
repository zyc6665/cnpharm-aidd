<template>
  <section class="pocket-section" data-testid="structure-pockets">
    <div class="pocket-head">
      <h2 class="section-title">
        {{ t('targets.structure.pockets', { count: pockets.length }) }}
      </h2>
      <router-link
        v-if="pockets.length > 0"
        :to="buildStructurePocketsPath(structureId, projectId)"
        data-testid="view-all-pockets"
      >
        {{ t('targets.structure.viewAllPockets') }}
      </router-link>
    </div>

    <AppEmptyState
      v-if="pockets.length === 0"
      :title="t('targets.structure.pocketsEmpty')"
      description="口袋由口袋预测任务产出，按评分降序排列；选定一个口袋后才能发起分子生成或对接。"
      size="compact"
    />
    <ul v-else class="pocket-list">
      <li v-for="pocket in pockets" :key="pocket.id" class="pocket-item">
        <router-link
          :to="buildPocketResiduesPath(pocket.id, projectId)"
          data-testid="pocket-residues-link"
        >
          <span class="pocket-rank">#{{ pocket.rank ?? '-' }}</span>
          <span class="pocket-score" :class="`tone-${pocketScoreTone(pocket.score)}`">
            {{ formatPocketScore(pocket.score) }}
          </span>
          <span class="pocket-meta">
            {{ pocket.residue_count ?? '-' }} {{ t('targets.pockets.residueCount') }}
          </span>
        </router-link>
        <a-tag v-if="pocket.selected" color="green" class="pocket-selected">
          {{ t('targets.pockets.selectedBadge') }}
        </a-tag>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import {
    buildPocketResiduesPath,
    buildStructurePocketsPath
  } from '@/domain/targets/project-attribution'
  import { formatPocketScore, pocketScoreTone, sortPocketsByScore } from '@/domain/targets'
  import type { PocketSummary } from '@/types/targets'

  const props = defineProps<{
    structureId: string
    projectId: string
    pocketsInput: PocketSummary[]
  }>()

  const { t } = useI18n()
  const pockets = computed(() => sortPocketsByScore(props.pocketsInput))
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .pocket-section {
    margin-top: @spacing-lg;
  }

  .section-title {
    margin: 0 0 @spacing-sm;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .pocket-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .pocket-list {
    margin: 0;
    padding: 0;
    list-style: none;

    li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: @spacing-sm;
      padding: @spacing-xs 0;
      border-bottom: 1px dashed @border-color;
    }

    a {
      display: flex;
      align-items: center;
      gap: @spacing-sm;
      color: @text-secondary;
    }
  }

  .pocket-rank {
    color: @text-tertiary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .pocket-score {
    font-family: @font-family-mono;
    font-weight: @font-weight-semibold;

    &.tone-strong {
      color: @success-color;
    }

    &.tone-medium {
      color: @warning-color;
    }

    &.tone-weak {
      color: @text-tertiary;
    }
  }

  .pocket-meta {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
</style>
