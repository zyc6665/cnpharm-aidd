<template>
  <div
    v-if="text"
    class="tool-access-notice"
    role="alert"
    :data-testid="testId || 'tool-access-notice'"
    :data-status="status"
  >
    <span class="tool-access-notice__text">{{ text }}</span>
    <a-button
      v-if="retryable"
      size="small"
      class="tool-access-notice__retry"
      :loading="retrying"
      :data-testid="retryTestId || 'tool-access-retry'"
      @click="emit('retry')"
    >
      {{ t('tools.access.retry') }}
    </a-button>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'

  const props = withDefaults(
    defineProps<{
      /** i18n key；与 `message` 二选一。 */
      reasonKey?: string
      message?: string
      retryable?: boolean
      retrying?: boolean
      status?: string
      testId?: string
      retryTestId?: string
    }>(),
    {
      reasonKey: '',
      message: '',
      retryable: false,
      retrying: false,
      status: '',
      testId: '',
      retryTestId: ''
    }
  )

  const emit = defineEmits<{ retry: [] }>()
  const { t } = useI18n()
  const text = computed(() => props.message || (props.reasonKey ? t(props.reasonKey) : ''))
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .tool-access-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid @warning-color;
    border-radius: @border-radius-md;
    background: @warning-color-light;
    color: @text-primary;
    font-size: @font-size-sm;
    line-height: 1.5;
  }

  .tool-access-notice__text {
    flex: 1 1 240px;
    min-width: 0;
  }
</style>
