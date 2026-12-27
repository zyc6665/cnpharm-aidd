<template>
  <div v-if="inventory.complete" class="prepare-empty" data-testid="prepare-empty">
    <p class="prepare-empty__title">{{ t('targets.prepare.empty') }}</p>
    <p class="field-hint">{{ t('targets.prepare.emptyHint') }}</p>
    <div v-if="inventory.importableProteins.length > 0" class="prepare-empty__links">
      <router-link
        v-for="protein in inventory.importableProteins"
        :key="protein.proteinId"
        :to="buildTargetImportPath(protein.targetId, protein.proteinId, projectId)"
        data-testid="prepare-empty-import-link"
        @click="emit('navigate')"
      >
        <a-button size="small">
          {{ t('targets.prepare.goImport') }} · {{ protein.targetName }} / {{ protein.proteinName }}
        </a-button>
      </router-link>
    </div>
    <div v-if="inventory.targetsWithoutProteins.length > 0" class="prepare-empty__links">
      <router-link
        v-for="target in inventory.targetsWithoutProteins"
        :key="target.targetId"
        :to="buildTargetAddProteinPath(target.targetId, projectId)"
        data-testid="prepare-empty-add-protein-link"
        @click="emit('navigate')"
      >
        <a-button size="small">
          {{ t('targets.prepare.goAddProtein') }} · {{ target.targetName }}
        </a-button>
      </router-link>
    </div>
    <a-button
      v-if="trueEmptyProject"
      type="primary"
      data-testid="prepare-empty-create-target"
      @click="emit('create-target')"
    >
      {{ t('targets.prepare.goCreateTarget') }}
    </a-button>
  </div>

  <div v-else class="prepare-empty" data-testid="prepare-incomplete">
    <p class="prepare-empty__title">{{ t('targets.prepare.incompleteTitle') }}</p>
    <p class="field-hint" data-testid="prepare-incomplete-hint">{{ incompleteReasonText }}</p>
    <div class="prepare-incomplete__actions">
      <a-button
        v-if="inventory.hasMoreTargets"
        size="small"
        :loading="loadingMore"
        data-testid="prepare-load-more"
        @click="emit('load-more')"
      >
        {{ t('targets.prepare.loadMore') }}
      </a-button>
      <a-button
        v-if="hasFailures"
        size="small"
        :loading="loading"
        data-testid="prepare-retry-load"
        @click="emit('retry')"
      >
        {{ t('targets.prepare.retry') }}
      </a-button>
    </div>
    <StructurePrepareImportLinks
      :project-id="projectId"
      :importable-proteins="inventory.importableProteins"
      :targets-without-proteins="inventory.targetsWithoutProteins"
      @navigate="emit('navigate')"
    />
  </div>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import StructurePrepareImportLinks from '@/components/targets/StructurePrepareImportLinks.vue'
  import {
    buildTargetAddProteinPath,
    buildTargetImportPath
  } from '@/domain/targets/project-attribution'
  import type { ProjectStructureInventory } from '@/composables/useProjectStructures'

  defineProps<{
    inventory: ProjectStructureInventory
    projectId: string
    trueEmptyProject: boolean
    hasFailures: boolean
    incompleteReasonText: string
    loading?: boolean
    loadingMore?: boolean
  }>()

  const emit = defineEmits<{
    (e: 'load-more'): void
    (e: 'retry'): void
    (e: 'create-target'): void
    (e: 'navigate'): void
  }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .field-hint {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .prepare-empty {
    margin-top: @spacing-md;

    &__title {
      margin: 0 0 @spacing-xs;
      color: @text-primary;
      font-weight: @font-weight-medium;
    }

    &__links {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: @spacing-xs;
      margin-top: @spacing-sm;
    }
  }

  .prepare-incomplete__actions {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
    margin-top: @spacing-sm;
  }
</style>
