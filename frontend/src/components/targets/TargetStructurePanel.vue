<template>
  <div class="target-tree" data-testid="target-tree">
    <div class="target-tree__head">
      <span class="target-tree__title">{{ t('targets.tree.title') }}</span>
      <a-button size="small" :loading="loading" data-testid="target-tree-refresh" @click="load">
        {{ t('targets.refresh') }}
      </a-button>
    </div>

    <p v-if="loading && !tree" class="target-tree__hint" data-testid="target-tree-loading">
      {{ t('targets.tree.loading') }}
    </p>

    <div v-else-if="loadError" class="target-tree__error" data-testid="target-tree-error">
      <span>{{ t('targets.tree.loadFailed') }}</span>
      <a-button size="small" @click="load">{{ t('common.retry') }}</a-button>
    </div>

    <template v-else-if="tree">
      <a-alert
        v-if="tree.failedProteinIds.length > 0"
        class="target-tree__warning"
        type="warning"
        show-icon
        data-testid="target-tree-partial-warning"
        :message="t('targets.tree.partialWarning')"
      />

      <div v-if="tree.proteins.length === 0" class="target-tree__empty" data-testid="target-tree-no-proteins">
        <span>{{ t('targets.tree.noProteins') }}</span>
        <a-button size="small" type="primary" data-testid="tree-add-protein-button" @click="emit('add-protein')">
          {{ t('targets.detail.addProtein') }}
        </a-button>
      </div>

      <article
        v-for="item in tree.proteins"
        :key="item.protein.id"
        class="tree-protein"
        data-testid="tree-protein-card"
      >
        <header class="tree-protein__head">
          <div class="tree-protein__title">
            <strong>{{ item.protein.name }}</strong>
            <span class="tree-protein__meta">
              {{ t('targets.detail.seqLength') }}: {{ item.protein.seq_length ?? '-' }}
              · {{ t('targets.detail.currentVersion') }}: {{ item.protein.current_version ?? '-' }}
            </span>
          </div>
          <div class="tree-protein__actions">
            <router-link
              :to="buildProteinPredictPath(item.protein.id, projectId)"
              data-testid="tree-predict-link"
            >
              <a-button size="small">{{ t('targets.detail.predict') }}</a-button>
            </router-link>
            <a-button
              size="small"
              data-testid="tree-import-structure-button"
              @click="emit('import-structure', item.protein.id)"
            >
              {{ t('targets.detail.importStructure') }}
            </a-button>
          </div>
        </header>

        <p v-if="item.loadFailed" class="tree-protein__failed" data-testid="tree-protein-load-failed">
          {{ t('targets.tree.proteinLoadFailed') }}
        </p>
        <p
          v-else-if="item.structures.length === 0"
          class="tree-protein__empty"
          data-testid="tree-protein-no-structures"
        >
          {{ t('targets.tree.noStructures') }} · {{ t('targets.detail.importStructure') }}
        </p>

        <ul v-else class="tree-structures">
          <li
            v-for="structure in item.structures"
            :key="structure.id"
            class="tree-structure"
            data-testid="tree-structure-row"
            :data-structure-id="structure.id"
          >
            <div class="tree-structure__info">
              <router-link
                :to="buildStructureDetailPath(structure.id, projectId)"
                class="tree-structure__name"
                data-testid="tree-structure-name"
              >
                {{ item.protein.name }} · {{ structure.id.slice(0, 8) }}
              </router-link>
              <span class="tree-structure__meta">
                {{ t('targets.prepare.source') }}：{{ formatSourceType(structure.source_type) }}
                · {{ t('targets.prepare.version') }}：{{ formatStructureVersion(structure, key => t(key)) }}
                · {{ formatTargetDateTime(structure.created_at) }}
              </span>
              <span class="tree-structure__id">
                {{ t('targets.prepare.structureId') }}：<code>{{ structure.id }}</code>
              </span>
            </div>

            <div class="tree-structure__status">
              <StructurePreparationStatus
                :state="preparationStates[structure.id]"
                :loading="Boolean(preparationLoadingIds[structure.id])"
                :project-id="projectId"
                :structure-id="structure.id"
                @recheck="emit('recheck', structure)"
              />

              <p
                v-if="missingSourceFile(structure)"
                class="tree-structure__blocker"
                data-testid="tree-missing-file"
              >
                {{ t('targets.prepare.missingFileHint') }}
              </p>
              <div class="tree-structure__actions">
                <a-button
                  v-if="canPrepare(structure)"
                  size="small"
                  type="primary"
                  :loading="Boolean(preparationSubmittingIds[structure.id])"
                  data-testid="tree-prepare-button"
                  @click="emit('prepare', structure)"
                >
                  {{
                    preparationStates[structure.id]?.status === 'failed'
                      ? t('targets.prepare.retrySubmit')
                      : t('targets.prepare.submit')
                  }}
                </a-button>
              </div>
            </div>
          </li>
        </ul>
      </article>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import StructurePreparationStatus from '@/components/targets/StructurePreparationStatus.vue'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { loadTargetStructureTree } from '@/composables/useProjectStructures'
  import {
    formatSourceType,
    formatStructureVersion,
    formatTargetDateTime
  } from '@/domain/targets/display'
  import {
    canSubmitPreparation,
    type StructurePreparationState
  } from '@/domain/targets/preparation'
  import {
    buildProteinPredictPath,
    buildStructureDetailPath
  } from '@/domain/targets/project-attribution'
  import type { ProteinStructureDetail } from '@/types/targets'

  const props = defineProps<{
    projectId: string
    targetId: string
    preparationStates: Record<string, StructurePreparationState | undefined>
    preparationLoadingIds: Record<string, boolean | undefined>
    preparationSubmittingIds: Record<string, boolean | undefined>
  }>()

  const emit = defineEmits<{
    (e: 'structures-loaded', structures: ProteinStructureDetail[]): void
    (e: 'prepare', structure: ProteinStructureDetail): void
    (e: 'recheck', structure: ProteinStructureDetail): void
    (e: 'import-structure', proteinId: string): void
    (e: 'add-protein'): void
  }>()

  const { t } = useI18n()
  const requests = useRequestSequence()
  const tree = ref<Awaited<ReturnType<typeof loadTargetStructureTree>> | null>(null)
  const loading = ref(false)
  const loadError = ref(false)

  function missingSourceFile(structure: ProteinStructureDetail): boolean {
    return !structure.structure_urn?.trim() && !structure.structure_file_id?.trim()
  }

  function canPrepare(structure: ProteinStructureDetail): boolean {
    const state = props.preparationStates[structure.id]
    if (
      !state ||
      props.preparationSubmittingIds[structure.id] ||
      props.preparationLoadingIds[structure.id]
    ) {
      return false
    }
    return canSubmitPreparation(state, structure)
  }

  async function load(): Promise<void> {
    if (!props.targetId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    try {
      const result = await loadTargetStructureTree(props.projectId, props.targetId)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      tree.value = result
      const structures = result.proteins.flatMap(item =>
        item.loadFailed ? [] : item.structures
      )
      emit('structures-loaded', structures)
    } catch {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      tree.value = null
      loadError.value = true
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  watch(
    () => props.targetId,
    () => {
      tree.value = null
      void load()
    },
    { immediate: true }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .target-tree {
    padding: @spacing-sm @spacing-xs;
    font-size: @font-size-sm;
  }

  .target-tree__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-xs;
  }

  .target-tree__title {
    color: @text-primary;
    font-weight: @font-weight-semibold;
  }

  .target-tree__hint,
  .target-tree__error,
  .target-tree__empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    margin: @spacing-xs 0;
    color: @text-tertiary;
  }

  .target-tree__warning {
    margin-bottom: @spacing-xs;
  }

  .tree-protein {
    padding: @spacing-sm 0;
    border-top: 1px dashed @border-color;
  }

  .tree-protein__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-xs;
  }

  .tree-protein__title {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: @spacing-xs;
  }

  .tree-protein__meta {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .tree-protein__actions {
    display: flex;
    gap: @spacing-xs;
  }

  .tree-protein__failed {
    margin: @spacing-xs 0;
    color: @error-color;
  }

  .tree-protein__empty {
    margin: @spacing-xs 0;
    color: @text-tertiary;
  }

  .tree-structures {
    margin: @spacing-xs 0 0;
    padding: 0;
    list-style: none;
  }

  .tree-structure {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: @spacing-sm;
    padding: @spacing-xs 0;
    border-bottom: 1px dashed @border-color;

    &:last-child {
      border-bottom: none;
    }
  }

  .tree-structure__info,
  .tree-structure__status {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .tree-structure__name {
    color: @accent-color;
    font-weight: @font-weight-medium;
  }

  .tree-structure__meta,
  .tree-structure__id {
    color: @text-tertiary;
    font-size: @font-size-xs;

    code {
      font-family: @font-family-mono;
      word-break: break-all;
    }
  }

  .tree-structure__blocker {
    margin: 0;
    color: @warning-color;
    font-size: @font-size-xs;
  }

  .tree-structure__actions {
    display: flex;
    gap: @spacing-xs;
  }
</style>
