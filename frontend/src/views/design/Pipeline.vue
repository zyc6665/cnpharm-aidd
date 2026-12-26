<template>
  <main class="design-pipeline-page" data-testid="design-pipeline-page">
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />
    <ProjectViewSwitcher v-if="projectId" :items="flowViewTabs" active="design" />
    <AppPageHeader :title="t('design.pipeline.title')" :subtitle="t('design.pipeline.subtitle')">
      <template #actions>
        <a-space>
          <a-select
            :value="projectId || undefined"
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
            :disabled="!projectId"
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
      :title="t('projectWorkspace.pipeline.projectLoadFailed')"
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

    <template v-else>
      <a-alert
        v-if="projectsError"
        class="project-alert"
        type="warning"
        show-icon
        :message="t('projectWorkspace.pipeline.projectLoadFailed')"
        data-testid="design-pipeline-projects-warning"
      />

      <!-- 工具入口始终可见：阶段统计只影响下方摘要区，不隐藏直达入口。 -->
      <section class="design-shortcuts" data-testid="design-pipeline-shortcuts">
        <div class="shortcuts-head">
          <span class="shortcuts-title">{{ t('projectWorkspace.pipeline.shortcutsTitle') }}</span>
          <span
            v-if="!showGuided"
            class="shortcuts-hint"
            data-testid="design-pipeline-direct-hint"
          >
            {{ t('projectWorkspace.pipeline.nonGuidedHint') }}
          </span>
        </div>
        <div class="shortcut-groups">
          <div v-for="group in designNavGroups" :key="group.groupKey" class="shortcut-group">
            <span class="shortcut-group__label">{{ t(group.labelKey) }}</span>
            <div class="shortcut-group__items">
              <router-link
                v-for="item in group.items"
                :key="item.key"
                :to="item.to"
                class="shortcut-link"
                :data-testid="`design-shortcut-${item.key}`"
              >
                {{ t(item.labelKey) }}
              </router-link>
            </div>
          </div>
          <div class="shortcut-group">
            <span class="shortcut-group__label">{{ t('projectWorkspace.pipeline.prepareGroup') }}</span>
            <div class="shortcut-group__items">
              <router-link
                :to="structurePreparePath"
                class="shortcut-link"
                data-testid="design-pipeline-structure-prepare"
              >
                {{ t('projectWorkspace.pipeline.structurePrepare') }}
              </router-link>
            </div>
          </div>
        </div>
      </section>

      <section class="stage-summary" data-testid="design-stage-summary">
        <AppInlineError
          v-if="stageError"
          data-testid="design-pipeline-error"
          :title="t('design.pipeline.loadError')"
          :description="t('projectWorkspace.pipeline.stageSummaryErrorHint')"
        >
          <a-button size="small" data-testid="design-pipeline-retry" @click="retryStage">
            {{ t('projectWorkspace.pipeline.retryStage') }}
          </a-button>
        </AppInlineError>
        <a-spin v-else :spinning="stageLoading">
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
                  @click="goStage(stage)"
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
                  @click="startGuidedFrom(stage)"
                >
                  {{ t('projectWorkspace.pipeline.guidedFromStage') }}
                </a-button>
              </a-space>
            </div>
          </div>
        </a-spin>
      </section>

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
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import AppPageHeader from '@/components/common/AppPageHeader.vue'
import AppInlineError from '@/components/common/AppInlineError.vue'
import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
import GuidedWorkflow from '@/views/workflow/GuidedWorkflow.vue'
import { getProjectStage } from '@/api/decisions'
import { useActiveProject } from '@/composables/useActiveProject'
import { useRequestSequence } from '@/composables/useRequestSequence'
import { buildDesignNavGroups } from '@/domain/design/navigation'
import {
  buildDesignStages,
  firstMissingStage,
  type DesignStageKey,
  type DesignStageState
} from '@/domain/design/pipeline'
import {
  buildProjectFlowViewTabs,
  buildProjectStructurePreparePath
} from '@/domain/projects'
import type { ProjectStage } from '@/types/decisions'

const LAST_PROJECT_STORAGE_KEY = 'design:lastProjectId'
/** 五个阶段卡片对应流程引导（7 步）里的起始步骤，支持从中间开始。 */
const GUIDED_STEP_BY_STAGE: Record<DesignStageKey, number> = {
  structure: 0,
  pocket: 1,
  molecule: 2,
  evaluation: 4,
  validation: 6
}

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const {
  projects,
  loading: projectsLoading,
  loadFailed: projectsError,
  ensureProjects,
  refresh: refreshProjects
} = useActiveProject()

const projectId = ref<string>(
  typeof route.query.project_id === 'string' ? route.query.project_id.trim() : ''
)
const stage = ref<ProjectStage | null>(null)
const stageLoading = ref(false)
const stageError = ref(false)
const showGuided = ref(false)
const guidedInitialStep = ref(0)
/** 每次切换项目 / 重开引导递增，保证 GuidedWorkflow 重挂并清掉旧输入。 */
const sessionEpoch = ref(0)
const stageRequests = useRequestSequence()

const projectOptions = computed(() => projects.value.map(p => ({ value: p.id, label: p.name })))
const stages = computed<DesignStageState[]>(() => buildDesignStages(stage.value, projectId.value))
const nextStage = computed<DesignStageState | null>(() => firstMissingStage(stages.value))
const designNavGroups = computed(() => buildDesignNavGroups(projectId.value))
const flowViewTabs = computed(() => buildProjectFlowViewTabs(projectId.value))
const structurePreparePath = computed(() => buildProjectStructurePreparePath(projectId.value))
const guidedKey = computed(
  () => `${projectId.value}:${sessionEpoch.value}:${guidedInitialStep.value}`
)

function resolveFocusStep(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  return value in GUIDED_STEP_BY_STAGE ? GUIDED_STEP_BY_STAGE[value as DesignStageKey] : null
}

function readStoredProjectId(): string {
  try {
    return typeof localStorage !== 'undefined'
      ? (localStorage.getItem(LAST_PROJECT_STORAGE_KEY) ?? '')
      : ''
  } catch {
    return ''
  }
}

function rememberProject(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_PROJECT_STORAGE_KEY, id)
    }
  } catch {
    // 存储不可用时仅影响下次默认项目，不影响当前选择。
  }
}

function resetProjectScopedState(): void {
  stageRequests.invalidate()
  stage.value = null
  stageError.value = false
  stageLoading.value = false
  sessionEpoch.value += 1
}

function goStage(target: DesignStageState): void {
  void router.push(target.primaryPath)
}

function goProjects(): void {
  void router.push('/workspace')
}

function goAdvanced(): void {
  // 画布编排是设计流程的高级形态：带上项目，进去就是同一个项目的画布。
  void router.push(projectId.value ? `/projects/${projectId.value}/workflow` : '/workflow')
}

function routePath(): string {
  return route.path || '/design'
}

function pushQuery(
  id: string,
  extras: Record<string, string | null | undefined> = {}
): LocationQueryRaw {
  return { ...route.query, project_id: id, ...extras }
}

async function loadStage(id: string): Promise<void> {
  if (!id) {
    stageRequests.invalidate()
    stage.value = null
    stageLoading.value = false
    stageError.value = false
    return
  }
  const seq = stageRequests.next()
  stageLoading.value = true
  stageError.value = false
  try {
    const response = await getProjectStage(id)
    // 迟到的旧项目响应直接丢弃：页面只显示当前项目的数据。
    if (!stageRequests.isCurrent(seq) || projectId.value !== id) return
    stage.value = response.data
    rememberProject(id)
  } catch {
    if (!stageRequests.isCurrent(seq) || projectId.value !== id) return
    stage.value = null
    stageError.value = true
  } finally {
    if (stageRequests.isCurrent(seq) && projectId.value === id) {
      stageLoading.value = false
    }
  }
}

async function selectProject(
  id: string,
  options: { push: boolean; clearFocus?: boolean }
): Promise<void> {
  if (!id) return
  const changed = id !== projectId.value
  if (changed) {
    resetProjectScopedState()
    projectId.value = id
    guidedInitialStep.value = 0
    void loadStage(id)
  }
  const extras: Record<string, string | undefined> = options.clearFocus
    ? { focus: undefined }
    : {}
  const target = { path: routePath(), query: pushQuery(id, extras) }
  try {
    if (options.push) await router.push(target)
    else await router.replace(target)
  } catch {
    // 网址同步失败时保持页内选择，仍可继续操作。
  }
}

function handleProjectSelect(value: unknown): void {
  if (typeof value !== 'string' || !value) return
  if (value === projectId.value) return
  void selectProject(value, { push: true, clearFocus: true })
}

function reloadProjects(): void {
  refreshProjects()
}

function retryStage(): void {
  if (projectId.value) void loadStage(projectId.value)
}

function toggleGuided(): void {
  if (!projectId.value) return
  if (showGuided.value) {
    exitGuided()
    return
  }
  guidedInitialStep.value = resolveFocusStep(route.query.focus) ?? 0
  sessionEpoch.value += 1
  showGuided.value = true
}

function exitGuided(): void {
  showGuided.value = false
  guidedInitialStep.value = 0
  if (route.query.focus !== undefined) {
    void router.replace({
      path: routePath(),
      query: pushQuery(projectId.value, { focus: undefined })
    })
  }
}

/** 从中间某一步开始流程引导：同步 focus 查询，刷新后仍停在该步。 */
function startGuidedFrom(target: DesignStageState): void {
  if (!projectId.value) return
  guidedInitialStep.value = GUIDED_STEP_BY_STAGE[target.key] ?? 0
  sessionEpoch.value += 1
  showGuided.value = true
  void router.replace({
    path: routePath(),
    query: pushQuery(projectId.value, { focus: target.key })
  })
}

function resolveInitialProjectId(): string {
  const queryProjectId = typeof route.query.project_id === 'string'
    ? route.query.project_id.trim()
    : ''
  if (queryProjectId) return queryProjectId
  const stored = readStoredProjectId()
  if (stored && (projects.value.some(project => project.id === stored) || projectsError.value)) {
    return stored
  }
  return projects.value[0]?.id ?? ''
}

// 侧栏切换、快捷链接或浏览器前进/后退改了网址：以网址为准同步页内选择。
watch(
  () => route.query.project_id,
  raw => {
    const nextId = typeof raw === 'string' ? raw.trim() : ''
    if (!nextId) {
      const fallback = resolveInitialProjectId()
      if (fallback) {
        if (fallback !== projectId.value) {
          resetProjectScopedState()
          projectId.value = fallback
          guidedInitialStep.value = resolveFocusStep(route.query.focus) ?? 0
          void loadStage(fallback)
        }
        void router.replace({ path: routePath(), query: pushQuery(fallback) })
      } else {
        resetProjectScopedState()
        projectId.value = ''
        showGuided.value = false
      }
      return
    }
    if (nextId === projectId.value) return
    resetProjectScopedState()
    projectId.value = nextId
    const focusStep = resolveFocusStep(route.query.focus)
    guidedInitialStep.value = focusStep ?? 0
    if (focusStep !== null) showGuided.value = true
    void loadStage(nextId)
  }
)

watch(
  () => route.query.focus,
  raw => {
    const step = resolveFocusStep(raw)
    if (step === null) return
    guidedInitialStep.value = step
    showGuided.value = true
  }
)

onMounted(async () => {
  const initialFocusStep = resolveFocusStep(route.query.focus)
  if (initialFocusStep !== null) {
    guidedInitialStep.value = initialFocusStep
    showGuided.value = true
  }
  await ensureProjects()
  if (projectId.value) {
    const focusStep = resolveFocusStep(route.query.focus)
    if (focusStep !== null) {
      guidedInitialStep.value = focusStep
      showGuided.value = true
    }
    await loadStage(projectId.value)
    return
  }
  const initial = resolveInitialProjectId()
  if (!initial) return
  projectId.value = initial
  const focusStep = resolveFocusStep(route.query.focus)
  guidedInitialStep.value = focusStep ?? 0
  if (focusStep !== null) showGuided.value = true
  // 不带 project_id 进入 /design 时把默认选择写回网址，刷新与侧栏归属保持一致。
  try {
    await router.replace({ path: routePath(), query: pushQuery(initial) })
  } catch {
    // 忽略网址同步失败，页内仍可用当前项目。
  }
  await loadStage(initial)
})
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

  .design-shortcuts {
    display: flex;
    flex-direction: column;
    gap: @spacing-sm;
    padding: @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-lg;
    background: @bg-surface;
  }

  .shortcuts-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: @spacing-md;
    flex-wrap: wrap;
  }

  .shortcuts-title {
    color: @text-primary;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .shortcuts-hint {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .shortcut-groups {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-md;
  }

  .shortcut-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: @spacing-xs;
  }

  .shortcut-group__label {
    color: @text-tertiary;
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
    margin-right: @spacing-xs;
  }

  .shortcut-group__items {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
  }

  .shortcut-link {
    padding: 4px 10px;
    border: 1px solid @border-color-split;
    border-radius: @border-radius-base;
    color: @text-secondary;
    font-size: @font-size-sm;
    text-decoration: none;

    &:hover {
      border-color: @accent-color;
      color: @accent-color;
    }
  }

  @media (max-width: @screen-md) {
    .pipeline-board {
      flex-direction: column;
    }
  }
}
</style>
