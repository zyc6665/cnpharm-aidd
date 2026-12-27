<template>
  <section class="preparation-section" data-testid="structure-preparation-section">
    <h2 class="section-title">{{ t('targets.prepare.statusLabel') }}</h2>
    <p
      v-if="missingSourceFile"
      class="preparation-blocker"
      data-testid="structure-detail-missing-file"
    >
      {{ t('targets.prepare.missingFileHint') }}
    </p>
    <StructurePreparationStatus
      :state="state"
      :loading="loading"
      :project-id="projectId"
      :structure-id="structureId"
      :show-result-link="false"
      @recheck="emit('recheck')"
    />
    <a-button
      v-if="state?.status === 'ready'"
      type="link"
      size="small"
      class="preparation-result-link"
      data-testid="structure-ready-view-result"
      @click="emit('view-result')"
    >
      {{ t('targets.prepare.viewResult') }}
    </a-button>
  </section>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'
  import StructurePreparationStatus from '@/components/targets/StructurePreparationStatus.vue'
  import type { StructurePreparationState } from '@/domain/targets/preparation'

  withDefaults(
    defineProps<{
      state?: StructurePreparationState | null
      loading?: boolean
      projectId: string
      structureId: string
      missingSourceFile?: boolean
    }>(),
    { state: null, loading: false, missingSourceFile: false }
  )

  const emit = defineEmits<{
    (e: 'recheck'): void
    (e: 'view-result'): void
  }>()

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .preparation-section {
    margin-top: @spacing-lg;
  }

  .section-title {
    margin: 0 0 @spacing-sm;
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .preparation-blocker {
    margin: 0 0 @spacing-xs;
    color: @warning-color;
    font-size: @font-size-xs;
  }

  .preparation-result-link {
    margin-top: @spacing-xs;
    padding: 0;
  }
</style>
