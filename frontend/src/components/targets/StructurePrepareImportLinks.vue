<template>
  <section
    v-if="importableProteins.length > 0 || targetsWithoutProteins.length > 0"
    class="prepare-import-section"
    data-testid="prepare-import-section"
  >
    <h4 class="prepare-import-title">{{ t('targets.prepare.importOtherTitle') }}</h4>
    <div class="prepare-import-links">
      <router-link
        v-for="protein in importableProteins"
        :key="`${protein.targetId}:${protein.proteinId}`"
        :to="buildTargetImportPath(protein.targetId, protein.proteinId, projectId)"
        data-testid="prepare-import-link"
        @click="emit('navigate')"
      >
        {{ t('targets.prepare.goImport') }} · {{ protein.targetName }} / {{ protein.proteinName }}
      </router-link>
      <router-link
        v-for="target in targetsWithoutProteins"
        :key="target.targetId"
        :to="buildTargetAddProteinPath(target.targetId, projectId)"
        data-testid="prepare-add-protein-link"
        @click="emit('navigate')"
      >
        {{ t('targets.prepare.goAddProtein') }} · {{ target.targetName }}
      </router-link>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import { buildTargetAddProteinPath, buildTargetImportPath } from '@/domain/targets/project-attribution'
  import type {
    ProjectImportableProtein,
    ProjectTargetWithoutProteins
  } from '@/composables/useProjectStructures'

  defineProps<{
    projectId: string
    importableProteins: ProjectImportableProtein[]
    targetsWithoutProteins: ProjectTargetWithoutProteins[]
  }>()

  const emit = defineEmits<{ (e: 'navigate'): void }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .prepare-import-section {
    margin-top: @spacing-md;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color;
  }

  .prepare-import-title {
    margin: 0 0 @spacing-xs;
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .prepare-import-links {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs @spacing-sm;
    max-height: 18vh;
    overflow-y: auto;

    a {
      color: @accent-color;
      font-size: @font-size-xs;
    }
  }
</style>
