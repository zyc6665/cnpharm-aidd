<template>
  <div class="protein-form-fields">
    <a-form-item
      :label="t('targets.detail.name')"
      :validate-status="nameError ? 'error' : undefined"
      :help="nameError || undefined"
      required
      data-testid="protein-name-item"
    >
      <a-input
        :value="name"
        :placeholder="t('targets.detail.namePlaceholder')"
        :disabled="disabled"
        data-testid="protein-name-input"
        allow-clear
        @update:value="emit('update:name', $event)"
      />
    </a-form-item>

    <a-form-item
      :label="t('targets.detail.sequence')"
      :validate-status="sequenceError ? 'error' : undefined"
      :help="sequenceError || undefined"
      data-testid="protein-sequence-item"
    >
      <p class="field-hint sequence-methods-hint" data-testid="protein-sequence-hint">
        {{ t('targets.detail.sequenceMethodsHint') }}
      </p>

      <div class="sequence-method" data-testid="protein-sequence-text-method">
        <span class="sequence-method__label">{{ t('targets.detail.sequenceTextMethod') }}</span>
        <a-textarea
          :value="sequenceText"
          :placeholder="t('targets.detail.sequencePlaceholder')"
          :rows="6"
          :disabled="disabled"
          data-testid="protein-sequence-input"
          @update:value="emit('update:sequenceText', $event)"
        />
      </div>

      <div class="sequence-method" data-testid="protein-sequence-file-method">
        <span class="sequence-method__label">{{ t('targets.detail.sequenceFileMethod') }}</span>
        <a-upload
          :file-list="fileList"
          accept=".fasta,.fa,.txt,.seq"
          :before-upload="() => false"
          :max-count="1"
          :disabled="disabled"
          @update:file-list="handleFileList"
        >
          <a-button :disabled="disabled" data-testid="protein-upload-button">
            {{ t('targets.detail.uploadFile') }}
          </a-button>
        </a-upload>
        <p v-if="selectedFileName" class="field-hint" data-testid="protein-file-selected">
          {{ t('targets.detail.fileSelected', { name: selectedFileName }) }}
        </p>
      </div>
      <p class="field-hint">{{ t('targets.detail.sequenceHint') }}</p>
    </a-form-item>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useI18n } from 'vue-i18n'
  import type { UploadFile } from 'ant-design-vue'

  const props = withDefaults(
    defineProps<{
      name: string
      sequenceText: string
      fileList: UploadFile[]
      nameError?: string
      sequenceError?: string
      disabled?: boolean
    }>(),
    { nameError: '', sequenceError: '', disabled: false }
  )

  const emit = defineEmits<{
    (e: 'update:name', value: string): void
    (e: 'update:sequenceText', value: string): void
    (e: 'update:fileList', value: UploadFile[]): void
  }>()

  const { t } = useI18n()

  const selectedFileName = computed(() => {
    const file = props.fileList[0]
    return file?.name ? String(file.name) : ''
  })

  function handleFileList(files: UploadFile[]): void {
    emit('update:fileList', files.slice(-1))
  }
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .sequence-methods-hint {
    margin: 0 0 @spacing-sm;
  }

  .sequence-method {
    display: flex;
    flex-direction: column;
    gap: @spacing-xs;
    margin-bottom: @spacing-sm;
  }

  .sequence-method__label {
    color: @text-secondary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .field-hint {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
</style>
