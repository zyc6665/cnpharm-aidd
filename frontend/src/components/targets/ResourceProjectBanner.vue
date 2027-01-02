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
        {{ projectLinkLabel }}
      </router-link>
    </div>
    <a-alert
      v-if="ownershipUnknown"
      class="resource-project-banner__alert"
      type="warning"
      show-icon
      data-testid="project-ownership-unknown"
      :message="t('targets.project.unknown')"
      :description="unknownDescription"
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
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { getActiveProjectList } from '@/composables/useActiveProject'

  const props = withDefaults(
    defineProps<{
      projectId: string
      mismatch?: boolean
      ownershipUnknown?: boolean
      ownershipUnknownReason?: string
    }>(),
    { mismatch: false, ownershipUnknown: false, ownershipUnknownReason: '' }
  )

  const { t } = useI18n()

  const projectLinkLabel = computed(() => {
    const matched = getActiveProjectList().find(project => project.id === props.projectId)
    return matched?.name?.trim() || t('targets.project.openOverview')
  })

  const unknownDescription = computed(() => {
    const hint = t('targets.project.unknownHint')
    const reason = props.ownershipUnknownReason.trim()
    return reason ? `${hint} ${reason}` : hint
  })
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
