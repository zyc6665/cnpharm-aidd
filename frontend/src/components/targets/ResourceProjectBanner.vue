<template>
  <div v-if="projectId || mismatch || ownershipUnknown" class="resource-project-banner">
    <div
      v-if="projectId"
      class="resource-project-banner__row"
      data-testid="resource-project-banner"
      :data-project-id="projectId"
    >
      <span class="resource-project-banner__label">{{ t('targets.project.belongsTo') }}</span>
      <router-link
        :to="`/projects/${projectId}`"
        class="resource-project-banner__link"
        data-testid="resource-project-overview-link"
      >
        {{ t('targets.project.openOverview') }}
      </router-link>
    </div>
    <a-alert
      v-if="ownershipUnknown"
      class="resource-project-banner__alert"
      type="warning"
      show-icon
      data-testid="project-ownership-unknown"
      :message="t('targets.project.unknown')"
      :description="t('targets.project.unknownHint')"
    >
      <template #action>
        <router-link to="/workspace" data-testid="project-unknown-verify-link">
          {{ t('targets.project.verify') }}
        </router-link>
      </template>
    </a-alert>
    <a-alert
      v-if="mismatch"
      class="resource-project-banner__alert"
      type="warning"
      show-icon
      data-testid="project-attribution-mismatch"
      :message="t('targets.project.mismatch')"
      :description="t('targets.project.mismatchHint')"
    />
  </div>
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'

  withDefaults(
    defineProps<{
      projectId: string
      mismatch?: boolean
      ownershipUnknown?: boolean
    }>(),
    { mismatch: false, ownershipUnknown: false }
  )

  const { t } = useI18n()
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .resource-project-banner {
    margin-bottom: @spacing-md;
  }

  .resource-project-banner__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
    font-size: @font-size-sm;
  }

  .resource-project-banner__label {
    color: @text-tertiary;
  }

  .resource-project-banner__link {
    color: @accent-color;
    font-weight: @font-weight-medium;
  }

  .resource-project-banner__alert {
    & + & {
      margin-top: @spacing-sm;
    }
  }
</style>
