<template>
  <a-modal
    :open="open"
    :title="t('workspace.createProject')"
    :confirm-loading="submitting"
    :mask-closable="false"
    @ok="submit('only')"
    @cancel="close"
  >
    <a-form layout="vertical" @submit.prevent="submit('only')">
      <a-form-item
        :label="t('workspace.project.name')"
        :validate-status="nameError ? 'error' : undefined"
        :help="nameError"
        required
      >
        <a-input
          v-model:value="name"
          :maxlength="160"
          :placeholder="t('workspace.project.namePlaceholder')"
          data-testid="project-name-input"
          @input="nameError = ''"
        />
      </a-form-item>
      <a-form-item :label="t('workspace.project.goal')">
        <a-textarea
          v-model:value="goal"
          :maxlength="20000"
          :rows="4"
          :placeholder="t('workspace.project.goalPlaceholder')"
          data-testid="project-goal-input"
        />
      </a-form-item>
      <a-alert v-if="submitError" type="error" show-icon :message="submitError" />
      <p class="create-hint" data-testid="project-create-hint">
        {{ t('targets.createProject.createAndAddHint') }}
      </p>
    </a-form>

    <template #footer>
      <a-button
        data-testid="project-create-cancel"
        :disabled="submitting"
        @click="close"
      >
        {{ t('common.cancel') }}
      </a-button>
      <a-button
        data-testid="project-create-only"
        :loading="submitting && submitMode === 'only'"
        :disabled="submitting && submitMode !== 'only'"
        @click="submit('only')"
      >
        {{ t('targets.createProject.createOnly') }}
      </a-button>
      <a-button
        type="primary"
        data-testid="project-create-and-add-target"
        :loading="submitting && submitMode === 'targets'"
        :disabled="submitting && submitMode !== 'targets'"
        @click="submit('targets')"
      >
        {{ t('targets.createProject.createAndAddTarget') }}
      </a-button>
    </template>
  </a-modal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { createProject } from '@/api/projects'
import { resolveTargetErrorMessage } from '@/domain/targets/display'
import type { ResearchProject } from '@/types/projects'

type CreateProjectMode = 'only' | 'targets'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  // 仅创建项目路径：只发 created(project)，与连续录入事件互斥。
  created: [project: ResearchProject]
  // 连续录入快捷路径：只发 create-and-add-target(project)，由调用方导航到
  // `/projects/:projectId/targets?create=with-protein`。
  'create-and-add-target': [project: ResearchProject]
}>()

const { t } = useI18n()
const name = ref('')
const goal = ref('')
const nameError = ref('')
const submitError = ref('')
const submitting = ref(false)
const submitMode = ref<CreateProjectMode | null>(null)

watch(
  () => props.open,
  value => {
    if (value) {
      name.value = ''
      goal.value = ''
      nameError.value = ''
      submitError.value = ''
      submitMode.value = null
    }
  }
)

const close = () => {
  if (submitting.value) {
    return
  }
  emit('update:open', false)
}

async function submit(mode: CreateProjectMode = 'only') {
  if (submitting.value) {
    return
  }
  const normalizedName = name.value.trim()
  if (!normalizedName) {
    nameError.value = t('workspace.project.nameRequired')
    return
  }

  submitting.value = true
  submitMode.value = mode
  submitError.value = ''
  try {
    const response = await createProject({
      name: normalizedName,
      ...(goal.value.trim() ? { goal: goal.value.trim() } : {})
    })
    if (mode === 'targets') {
      emit('create-and-add-target', response.data)
    } else {
      emit('created', response.data)
    }
    emit('update:open', false)
  } catch (cause) {
    submitError.value = resolveTargetErrorMessage(cause, t('workspace.project.createFailed'))
  } finally {
    submitting.value = false
    submitMode.value = null
  }
}
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .create-hint {
    margin: @spacing-sm 0 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
</style>
