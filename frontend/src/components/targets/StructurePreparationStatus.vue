<template>
  <div
    class="prep-status"
    :class="`is-${displayStatus}`"
    data-testid="structure-preparation-status"
    :data-status="displayStatus"
  >
    <div class="prep-status__row">
      <span class="prep-status__label">{{ t('targets.prepare.statusLabel') }}</span>
      <a-tag :color="tagColor" data-testid="structure-preparation-label">
        {{ t(`targets.prepare.status.${displayStatus}`) }}
      </a-tag>
      <span v-if="progressText" class="prep-status__meta" data-testid="structure-preparation-progress">
        {{ progressText }}
      </span>
    </div>

    <p v-if="hintText" class="prep-status__hint" data-testid="structure-preparation-hint">
      {{ hintText }}
    </p>
    <p
      v-if="failureText"
      class="prep-status__reason"
      data-testid="structure-preparation-reason"
    >
      {{ failureText }}
    </p>

    <div v-if="showActions" class="prep-status__actions">
      <router-link
        v-if="displayStatus === 'ready' && showResultLink && structureId"
        :to="buildStructureDetailPath(structureId, projectId)"
        data-testid="structure-ready-result-link"
      >
        {{ t('targets.prepare.viewResult') }}
      </router-link>
      <router-link
        v-if="taskId"
        :to="buildTaskDetailPath(taskId)"
        data-testid="structure-preparation-task-link"
      >
        {{ t('targets.prepare.viewTask') }}
      </router-link>
      <router-link
        v-if="showTaskCenterLink"
        :to="buildProjectTaskCenterPath(projectId)"
        data-testid="structure-preparation-task-center-link"
      >
        {{ t('targets.prepare.queryTaskCenter') }}
      </router-link>
      <a-button
        v-if="displayStatus === 'unknown'"
        type="link"
        size="small"
        data-testid="structure-preparation-recheck"
        @click="emit('recheck')"
      >
        {{ t('targets.prepare.recheck') }}
      </a-button>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import {
    buildProjectTaskCenterPath,
    buildStructureDetailPath,
    buildTaskDetailPath
  } from '@/domain/targets/project-attribution'
  import type { StructurePreparationState } from '@/domain/targets/preparation'

  const props = withDefaults(
    defineProps<{
      state?: StructurePreparationState | null
      loading?: boolean
      projectId: string
      structureId?: string
      showResultLink?: boolean
    }>(),
    { state: null, loading: false, structureId: '', showResultLink: true }
  )

  const emit = defineEmits<{ (e: 'recheck'): void }>()

  const { t } = useI18n()

  const displayStatus = computed(() => {
    if (props.loading && !props.state) {
      return 'loading'
    }
    return props.state?.status ?? 'loading'
  })

  const tagColor = computed(() => {
    switch (displayStatus.value) {
      case 'ready':
        return 'green'
      case 'preparing':
        return 'blue'
      case 'failed':
        return 'red'
      case 'unknown':
        return 'orange'
      default:
        return 'default'
    }
  })

  const hintText = computed(() => {
    if (displayStatus.value === 'loading') {
      return ''
    }
    if (displayStatus.value === 'unknown' && props.state?.status === 'unknown') {
      return [
        t('targets.prepare.hint.unknown'),
        t(`targets.prepare.reason.${props.state.reason}`),
        props.state.detail ?? ''
      ]
        .filter(Boolean)
        .join(' ')
    }
    return t(`targets.prepare.hint.${displayStatus.value}`)
  })

  const failureText = computed(() => {
    if (props.state?.status !== 'failed') {
      return ''
    }
    return props.state.reason
      ? t('targets.prepare.failedReason', { reason: props.state.reason })
      : t('targets.prepare.failedNoReason')
  })

  const progressText = computed(() => {
    if (props.state?.status !== 'preparing' || props.state.progress === null) {
      return ''
    }
    return t('targets.prepare.taskProgress', { progress: props.state.progress })
  })

  const taskId = computed(() => {
    if (!props.state) {
      return ''
    }
    return 'taskId' in props.state ? props.state.taskId ?? '' : ''
  })

  const showTaskCenterLink = computed(() => {
    if (displayStatus.value === 'unknown') {
      return true
    }
    return (displayStatus.value === 'failed' || displayStatus.value === 'preparing') && !taskId.value
  })

  const showActions = computed(
    () =>
      Boolean(taskId.value) ||
      showTaskCenterLink.value ||
      displayStatus.value === 'unknown' ||
      (displayStatus.value === 'ready' && props.showResultLink && props.structureId)
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .prep-status {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: @font-size-xs;
  }

  .prep-status__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
  }

  .prep-status__label,
  .prep-status__meta {
    color: @text-tertiary;
  }

  .prep-status__hint {
    margin: 0;
    color: @text-tertiary;
    line-height: 1.5;
  }

  .prep-status__reason {
    margin: 0;
    color: @error-color;
    line-height: 1.5;
    word-break: break-word;
  }

  .prep-status__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    margin-top: 2px;

    a {
      color: @accent-color;
    }
  }
</style>
