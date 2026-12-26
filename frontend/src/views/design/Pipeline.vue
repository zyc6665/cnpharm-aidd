<template>
  <main class="design-pipeline-page" data-testid="design-pipeline-page">
    <ProjectWorkspaceNav v-if="projectId && projectAccess === 'valid'" :project-id="projectId" />
    <ProjectViewSwitcher
      v-if="projectId && projectAccess === 'valid'"
      :items="flowViewTabs"
      active="design"
    />
    <AppPageHeader :title="t('design.pipeline.title')" :subtitle="t('design.pipeline.subtitle')">
      <template #actions>
        <a-space>
          <a-select
            :value="projectAccess === 'valid' ? projectId || undefined : undefined"
            :options="projectOptions"
            :loading="projectsLoading"
            show-search
            option-filter-prop="label"
            :placeholder="t('design.pipeline.projectPlaceholder')"
            class="project-select"
            data-testid="design-pipeline-project"
            @change="handleProjectSelect"
          />
          <a-button
            :disabled="!projectId || projectAccess !== 'valid'"
            data-testid="design-pipeline-continue"
            @click="toggleGuided"
          >
            {{ showGuided ? t('design.pipeline.hideFlow') : t('design.pipeline.continueFlow') }}
          </a-button>
          <a-button type="primary" data-testid="design-pipeline-advanced" @click="goAdvanced">
            {{ t('design.pipeline.advanced') }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <AppInlineError
      v-if="projectsError && !projectId && !projectsLoading"
      data-testid="design-pipeline-projects-error"
      :title="projectsErrorMessage"
      :description="t('common.listStates.errorDescription')"
    >
      <a-button size="small" @click="reloadProjects">{{ t('common.listStates.retry') }}</a-button>
    </AppInlineError>

    <a-empty
      v-else-if="!projectId && !projectsLoading"
      :description="t('design.pipeline.noProject')"
      data-testid="design-pipeline-no-project"
    >
      <a-button type="primary" @click="goProjects">{{ t('design.pipeline.goProjects') }}</a-button>
    </a-empty>

    <a-spin v-else-if="!projectId" :spinning="projectsLoading" />

    <!-- 直链项目非法/无权：明确提示，不静默加载它，也不擅自改成其他项目。 -->
    <AppInlineError
      v-else-if="invalidProject"
      data-testid="design-pipeline-invalid-project"
      :title="t('projectWorkspace.pipeline.invalidProject')"
      :description="t('projectWorkspace.pipeline.invalidProjectHint', { projectId })"
    >
      <a-button size="small" @click="goProjects">{{ t('design.pipeline.goProjects') }}</a-button>
      <a-button size="small" @click="reloadProjects">
        {{ t('projectWorkspace.pipeline.retryProjects') }}
      </a-button>
    </AppInlineError>

    <!-- 列表尚未确认当前项目（如首次列表刷新失败且无缓存）：先提示重试，不把未知当有效。 -->
    <AppInlineError
      v-else-if="projectAccess === 'unconfirmed'"
      data-testid="design-pipeline-projects-unconfirmed"
      :title="projectsErrorMessage"
      :description="t('projectWorkspace.pipeline.projectUnconfirmedHint')"
    >
      <a-button size="small" @click="reloadProjects">{{ t('common.listStates.retry') }}</a-button>
      <a-button size="small" @click="goProjects">{{ t('design.pipeline.goProjects') }}</a-button>
    </AppInlineError>

    <template v-else>
      <a-alert
        v-if="projectsError"
        class="project-alert"
        type="warning"
        show-icon
        :message="projectsErrorMessage"
        data-testid="design-pipeline-projects-warning"
      />

      <!-- 工具入口始终可见：阶段统计只影响摘要区，不隐藏直达入口。 -->
      <DesignPipelineShortcuts
        :groups="designNavGroups"
        :structure-prepare-path="structurePreparePath"
        :show-guided="showGuided"
      />

      <DesignPipelineStages
        :stages="stages"
        :next-stage="nextStage"
        :show-guided="showGuided"
        :loading="stageLoading"
        :error="stageError"
        :error-description="stageErrorMessage"
        @retry="retryStage"
        @use="goStage"
        @guide="startGuidedFrom"
      />

      <div v-if="showGuided && projectId" class="guided-wrap" data-testid="design-pipeline-guided">
        <div class="guided-head">
          <span class="guided-title">{{ t('projectWorkspace.pipeline.guidedTitle') }}</span>
          <a-button
            size="small"
            data-testid="design-pipeline-exit-guided"
            @click="exitGuided"
          >
            {{ t('projectWorkspace.pipeline.exitGuided') }}
          </a-button>
        </div>
        <!-- key 带项目编号与会话序号：切换项目时整块重挂，旧项目填写的输入不会带进新项目。 -->
        <GuidedWorkflow :key="guidedKey" :project-id="projectId" :initial-step="guidedInitialStep" />
      </div>
    </template>
  </main>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppPageHeader from '@/components/common/AppPageHeader.vue'
import AppInlineError from '@/components/common/AppInlineError.vue'
import DesignPipelineShortcuts from '@/components/projects/DesignPipelineShortcuts.vue'
import DesignPipelineStages from '@/components/projects/DesignPipelineStages.vue'
import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
import GuidedWorkflow from '@/views/workflow/GuidedWorkflow.vue'
import { useDesignPipelineProject } from '@/composables/useDesignPipelineProject'

const { t } = useI18n()
const {
  projectId,
  projectAccess,
  invalidProject,
  stageLoading,
  stageError,
  stageErrorMessage,
  projectsError,
  projectsErrorMessage,
  projectsLoading,
  projectOptions,
  stages,
  nextStage,
  designNavGroups,
  flowViewTabs,
  structurePreparePath,
  guidedKey,
  showGuided,
  guidedInitialStep,
  handleProjectSelect,
  reloadProjects,
  retryStage,
  toggleGuided,
  exitGuided,
  startGuidedFrom,
  goStage,
  goProjects,
  goAdvanced
} = useDesignPipelineProject()
</script>

<style scoped lang="less">
@import '@/assets/styles/variables.less';

.design-pipeline-page {
  max-width: @page-max-width;
  margin: 0 auto;
  padding: @spacing-xl @spacing-lg @spacing-xxl;

  .project-alert {
    margin-bottom: @spacing-md;
  }

  .project-select {
    width: 260px;
  }

  .guided-wrap {
    margin-top: @spacing-lg;
  }

  .guided-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-sm;
  }

  .guided-title {
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }
}
</style>
