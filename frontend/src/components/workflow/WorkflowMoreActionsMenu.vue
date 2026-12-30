<template>
  <a-dropdown :trigger="['click']">
    <a-button>
      {{ t('workflow.workbenchHeader.moreActions') }}
    </a-button>
    <template #overlay>
      <a-menu>
        <a-menu-item key="new" @click="emit('new')">
          {{ t('workflow.definition.new') }}
        </a-menu-item>
        <a-menu-item
          key="duplicate"
          :disabled="!hasSelected || saving"
          @click="emit('duplicate')"
        >
          {{ t('workflow.definition.duplicate') }}
        </a-menu-item>
        <a-menu-divider />
        <a-menu-item
          key="archive"
          :disabled="!hasSelected || loading"
          @click="confirmArchive"
        >
          {{ t('workflow.definition.archive') }}
        </a-menu-item>
        <a-menu-item
          key="delete"
          danger
          :disabled="!hasSelected || loading"
          @click="confirmDelete"
        >
          {{ t('workflow.definition.delete') }}
        </a-menu-item>
      </a-menu>
    </template>
  </a-dropdown>
</template>

<script setup lang="ts">
  import { Modal } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'

  defineProps<{
    hasSelected: boolean
    saving: boolean
    loading: boolean
  }>()

  const emit = defineEmits<{
    new: []
    duplicate: []
    archive: []
    delete: []
  }>()

  const { t } = useI18n()

  function confirmArchive() {
    Modal.confirm({
      title: t('workflow.definition.archiveConfirm'),
      okText: t('workflow.definition.archive'),
      cancelText: t('common.cancel'),
      onOk: () => emit('archive'),
    })
  }

  function confirmDelete() {
    Modal.confirm({
      title: t('workflow.canvasPresets.deleteConfirm'),
      okText: t('common.delete'),
      cancelText: t('common.cancel'),
      okType: 'danger',
      onOk: () => emit('delete'),
    })
  }
</script>
