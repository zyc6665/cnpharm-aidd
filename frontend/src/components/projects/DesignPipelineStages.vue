<template>
  <section class="stage-summary" data-testid="design-stage-summary">
    <AppInlineError
      v-if="error"
      data-testid="design-pipeline-error"
      :title="t('design.pipeline.loadError')"
      :description="errorDescription"
    >
      <a-button size="small" data-testid="design-pipeline-retry" @click="emit('retry')">
        {{ t('projectWorkspace.pipeline.retryStage') }}
      </a-button>
    </AppInlineError>
    <a-spin v-else :spinning="loading">
      <div
        v-if="showGuided && nextStage"
        class="next-hint"
        data-testid="design-pipeline-next"
      >
        {{ t('design.pipeline.nextHint', { stage: t(nextStage.labelKey) }) }}
      </div>

      <div class="pipeline-board">
        <div
          v-for="stage in stages"
          :key="stage.key"
          class="stage-card"
          :class="[`is-${stage.readiness}`, { 'is-guided': showGuided }]"
          data-testid="design-stage-card"
        >
          <div class="stage-top">
            <span class="stage-order">STEP 0{{ stage.order }}</span>
            <span v-if="showGuided" class="stage-badge">
              {{ t(`design.pipeline.readiness.${stage.readiness}`) }}
            </span>
          </div>
          <h4 class="stage-name">{{ t(stage.labelKey) }}</h4>
          <p class="stage-count" data-testid="design-stage-missing-count">
            {{ t('design.pipeline.stageCount', { count: stage.count }) }}
          </p>
          <a-space class="stage-actions">
            <a-button
              :type="showGuided && stage.readiness !== 'ready' ? 'primary' : 'default'"
              class="stage-action"
              :data-testid="`design-stage-use-${stage.key}`"
              @click="emit('use', stage)"
            >
              {{
                showGuided
                  ? t('design.pipeline.goStage')
                  : t('projectWorkspace.pipeline.useTool')
              }}
            </a-button>
            <a-button
              type="link"
              size="small"
              :data-testid="`design-stage-guide-${stage.key}`"
              @click="emit('guide', stage)"
            >
              {{ t('projectWorkspace.pipeline.guidedFromStage') }}
            </a-button>
          </a-space>
        </div>
      </div>
    </a-spin>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppInlineError from '@/components/common/AppInlineError.vue'
import type { DesignStageState } from '@/domain/design/pipeline'

defineProps<{
  stages: DesignStageState[]
  nextStage: DesignStageState | null
  showGuided: boolean
  loading: boolean
  error: boolean
  errorDescription: string
}>()

const emit = defineEmits<{
  retry: []
  use: [stage: DesignStageState]
  guide: [stage: DesignStageState]
}>()

const { t } = useI18n()
</script>

<style scoped lang="less">
@import '@/assets/styles/variables.less';

.stage-summary {
  margin-top: @spacing-lg;
}

.next-hint {
  margin-bottom: @spacing-md;
  padding: @spacing-sm @spacing-md;
  border: 1px solid @accent-color-border;
  border-radius: @border-radius-md;
  background: @accent-color-light;
  color: @accent-color;
  font-size: @font-size-sm;
}

.pipeline-board {
  display: flex;
  gap: @spacing-md;
  align-items: stretch;
}

.stage-card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: @spacing-sm;
  padding: @spacing-md;
  border: 1px solid @border-color;
  border-radius: @border-radius-lg;
  background: @bg-surface;

  &.is-ready {
    border-color: @success-color-light;
  }

  &.is-missing {
    border-style: dashed;
  }
}

.stage-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.stage-order {
  font-size: @font-size-xs;
  font-weight: @font-weight-bold;
  color: @accent-color;
}

.stage-badge {
  font-size: @font-size-xs;
  padding: 1px 8px;
  border-radius: 999px;
  background: @bg-elevated;
  color: @text-secondary;
}

.stage-name {
  margin: 0;
  font-size: @font-size-md;
  font-weight: @font-weight-semibold;
}

.stage-count {
  margin: 0;
  flex: 1;
  color: @text-secondary;
  font-size: @font-size-sm;
}

.stage-action {
  width: 100%;
}

.stage-actions {
  width: 100%;
  flex-wrap: wrap;
}

@media (max-width: @screen-md) {
  .pipeline-board {
    flex-direction: column;
  }
}
</style>
