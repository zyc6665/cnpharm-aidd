<template>
  <div
    class="tool-input-source"
    :data-testid="rootTestId || 'tool-input-source'"
    :data-source="activeValue"
  >
    <div v-if="showHeader" class="tool-input-source__header">
      <span v-if="label" class="tool-input-source__label">{{ label }}</span>
      <a-radio-group
        v-if="showOptions"
        :value="activeValue"
        size="small"
        button-style="solid"
        :disabled="disabled"
        :data-testid="testId"
        @update:value="handleSelect"
      >
        <a-radio-button
          v-for="option in normalizedOptions"
          :key="option.value"
          :value="option.value"
          :disabled="disabled || option.disabled"
          :data-testid="option.testId || defaultOptionTestId(option.value)"
        >
          {{ optionLabel(option) }}
        </a-radio-button>
      </a-radio-group>
    </div>

    <div
      v-if="activeValue && ($slots[activeValue] || (sourceEmpty && emptyHint))"
      class="tool-input-source__body"
      :data-source="activeValue"
    >
      <p
        v-if="sourceEmpty && emptyHint"
        class="tool-input-source__empty"
        data-testid="tool-input-source-empty"
      >
        {{ emptyHint }}
      </p>
      <slot :name="activeValue" :source="activeValue" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import {
    resolveActiveInputSource,
    type ToolInputSourceOption
  } from '@/domain/tools/input-sources'

  const props = withDefaults(
    defineProps<{
      modelValue: string
      /** 只传当前工具支持的方式；组件不会渲染未列出的来源。 */
      options: readonly ToolInputSourceOption[]
      label?: string
      disabled?: boolean
      /** 选项组（a-radio-group）的 data-testid，保持各业务页既有锚点。 */
      testId?: string
      /** 根节点 data-testid，缺省 `tool-input-source`。 */
      rootTestId?: string
      /** 只有一种支持方式时是否隐藏切换按钮（只展示内容）。 */
      hideWhenSingle?: boolean
      /** 当前来源暂无可用数据（如无历史结果），显示提示但保留可直接输入的能力。 */
      sourceEmpty?: boolean
      emptyHint?: string
    }>(),
    {
      label: '',
      disabled: false,
      testId: '',
      rootTestId: '',
      hideWhenSingle: true,
      sourceEmpty: false,
      emptyHint: ''
    }
  )

  const emit = defineEmits<{
    'update:modelValue': [value: string]
    change: [value: string, previous: string]
  }>()

  const { t } = useI18n()

  const normalizedOptions = computed<ToolInputSourceOption[]>(() => {
    const seen = new Set<string>()
    const next: ToolInputSourceOption[] = []
    for (const option of props.options ?? []) {
      const value = typeof option?.value === 'string' ? option.value.trim() : ''
      if (!value || seen.has(value)) continue
      seen.add(value)
      next.push({ ...option, value })
    }
    return next
  })

  const activeValue = computed(() => {
    const resolved = resolveActiveInputSource(normalizedOptions.value, props.modelValue)
    return resolved.changed ? resolved.value : props.modelValue
  })

  const showOptions = computed(
    () => normalizedOptions.value.length > 1 || (!props.hideWhenSingle && normalizedOptions.value.length > 0)
  )
  const showHeader = computed(() => Boolean(props.label) || showOptions.value)

  /**
   * 能力变化（例如切换模型后不再支持某来源）时，把不支持的旧来源纠正为第一个可用来源，
   * 并通知父级清理旧来源的输入，避免「界面显示 A、提交仍带 B」。
   */
  watch(
    [() => props.modelValue, normalizedOptions],
    ([current], [previous]) => {
      const resolved = resolveActiveInputSource(normalizedOptions.value, current)
      if (!resolved.changed) return
      if (resolved.value) emit('update:modelValue', resolved.value)
      emit('change', resolved.value, typeof previous === 'string' ? previous : current)
    },
    { immediate: true }
  )

  function optionLabel(option: ToolInputSourceOption): string {
    if (option.label) return option.label
    if (option.labelKey) return t(option.labelKey)
    return option.value
  }

  function defaultOptionTestId(value: string): string {
    return props.testId ? `${props.testId}-${value}` : `tool-source-${value}`
  }

  function handleSelect(value: unknown): void {
    if (props.disabled) return
    if (typeof value !== 'string') return
    const next = value.trim()
    if (!next || next === activeValue.value) return
    const option = normalizedOptions.value.find(item => item.value === next)
    if (!option || option.disabled) return
    emit('update:modelValue', next)
    emit('change', next, activeValue.value)
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .tool-input-source {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
  }

  .tool-input-source__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tool-input-source__label {
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .tool-input-source__body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
  }

  .tool-input-source__empty {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-sm;
    line-height: 1.5;
  }
</style>
