<template>
  <section class="protein-section" data-testid="protein-section">
    <h2 class="section-title">
      {{ t('targets.detail.proteins', { count: proteins.length }) }}
    </h2>

    <AppEmptyState
      v-if="proteins.length === 0"
      class="protein-empty"
      data-testid="protein-empty"
      :title="t('targets.detail.empty')"
      description="一条蛋白记录对应一个靶点的氨基酸序列；有了序列才能发起结构预测或导入实测结构。"
    >
      <a-button type="primary" data-testid="empty-add-protein-button" @click="emit('add-protein')">
        {{ t('targets.detail.addProtein') }}
      </a-button>
    </AppEmptyState>

    <a-spin v-else :spinning="structuresLoading">
      <div class="protein-list">
        <article
          v-for="protein in proteins"
          :key="protein.id"
          class="protein-card"
          data-testid="protein-card"
        >
          <header class="protein-card-head">
            <div class="protein-title">
              <h3>{{ protein.name }}</h3>
              <span class="protein-meta">
                {{ t('targets.detail.seqLength') }}: {{ protein.seq_length ?? '-' }}
                · {{ t('targets.detail.currentVersion') }}: {{ protein.current_version ?? '-' }}
              </span>
            </div>
            <div class="protein-actions">
              <router-link :to="buildProteinPredictPath(protein.id, projectId)">
                <a-button size="small" data-testid="protein-predict-entry">
                  {{ t('targets.detail.predict') }}
                </a-button>
              </router-link>
              <a-button
                size="small"
                data-testid="protein-import-entry"
                @click="emit('import', protein)"
              >
                {{ t('targets.detail.importStructure') }}
              </a-button>
            </div>
          </header>

          <p v-if="protein.sequence" class="protein-sequence">
            {{ truncateSequence(protein.sequence) }}
          </p>

          <div class="structure-block">
            <span class="structure-label">
              {{ t('targets.detail.structures', { count: structureCount(protein.id) }) }}
            </span>
            <div
              v-if="structureErrors[protein.id]"
              class="structure-error"
              data-testid="protein-structures-error"
            >
              <span>
                {{ t('targets.detail.structuresLoadFailed') }}：{{ structureErrors[protein.id] }}
              </span>
              <a-button
                type="link"
                size="small"
                data-testid="protein-structures-retry"
                @click="emit('retry-structures', protein.id)"
              >
                {{ t('common.retry') }}
              </a-button>
            </div>
            <p
              v-else-if="structuresOf(protein.id).length === 0"
              class="structure-empty"
              data-testid="protein-structures-empty"
            >
              {{ t('targets.detail.structuresEmpty') }}
            </p>
            <ul v-else class="structure-list">
              <li v-for="structure in structuresOf(protein.id)" :key="structure.id">
                <router-link
                  :to="buildStructureDetailPath(structure.id, projectId)"
                  data-testid="structure-link"
                >
                  {{ formatSourceType(structure.source_type, key => t(key)) }}
                  · {{ formatTargetDateTime(structure.created_at) }}
                  · pLDDT {{ formatPlddtMean(structure.plddt_mean) }}<span v-if="plddtBand(structure.plddt_mean)">（{{ t(`targets.structure.plddtBand.${plddtBand(structure.plddt_mean)}`) }}）</span>
                </router-link>
              </li>
            </ul>
          </div>
        </article>
      </div>
    </a-spin>
  </section>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import {
    buildProteinPredictPath,
    buildStructureDetailPath
  } from '@/domain/targets/project-attribution'
  import {
    formatPlddtMean,
    formatSourceType,
    formatTargetDateTime,
    plddtBand
  } from '@/domain/targets/display'
  import type { ProteinDetail, ProteinStructureDetail } from '@/types/targets'

  const props = defineProps<{
    projectId: string
    proteins: ProteinDetail[]
    structures: Record<string, ProteinStructureDetail[]>
    structureErrors: Record<string, string>
    structuresLoading?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'add-protein'): void
    (e: 'import', protein: ProteinDetail): void
    (e: 'retry-structures', proteinId: string): void
  }>()

  const { t } = useI18n()
  const SEQUENCE_PREVIEW_LENGTH = 120

  function structuresOf(proteinId: string): ProteinStructureDetail[] {
    return props.structures[proteinId] ?? []
  }

  function structureCount(proteinId: string): number | string {
    return props.structureErrors[proteinId] ? '-' : structuresOf(proteinId).length
  }

  function truncateSequence(sequence: string): string {
    if (sequence.length <= SEQUENCE_PREVIEW_LENGTH) {
      return sequence
    }
    return `${sequence.slice(0, SEQUENCE_PREVIEW_LENGTH)}…`
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .section-title {
    margin: 0 0 @spacing-md;
    color: @text-primary;
    font-size: @font-size-lg;
    font-weight: @font-weight-semibold;
  }

  .protein-empty {
    padding: @spacing-xl 0;
  }

  .protein-list {
    display: flex;
    flex-direction: column;
    gap: @spacing-md;
  }

  .protein-card {
    padding: @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-surface;
  }

  .protein-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .protein-title h3 {
    margin: 0 0 2px;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .protein-meta {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .protein-actions {
    display: flex;
    gap: @spacing-xs;
  }

  .protein-sequence {
    margin: @spacing-sm 0;
    color: @text-secondary;
    font-family: @font-family-mono;
    font-size: @font-size-xs;
    word-break: break-all;
  }

  .structure-block {
    margin-top: @spacing-sm;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color;
  }

  .structure-label {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .structure-empty {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .structure-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
    margin-top: @spacing-xs;
    color: @error-color;
    font-size: @font-size-sm;
  }

  .structure-list {
    margin: @spacing-xs 0 0;
    padding-left: @spacing-md;

    li {
      color: @text-secondary;
      font-size: @font-size-sm;
      line-height: @line-height-loose;
    }

    a {
      color: @accent-color;
    }
  }
</style>
