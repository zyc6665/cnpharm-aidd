<template>
  <main class="project-overview-page">
    <router-link to="/workspace" class="back-link">返回工作台</router-link>
    <ProjectWorkspaceNav :project-id="projectId" />

    <a-alert
      v-if="loadError"
      class="overview-alert"
      type="error"
      show-icon
      message="项目总览加载失败"
    >
      <template #action><a-button size="small" @click="load">重试</a-button></template>
    </a-alert>

    <!-- 归档项目能打开、能看，缺的只是「撤销」。横幅就是那个入口。 -->
    <a-alert
      v-if="isArchived"
      class="overview-alert"
      type="warning"
      show-icon
      message="该项目已归档"
      description="归档只表示它不在工作台的常用列表里，项目数据、任务与产物都保留。撤销归档后可以继续提交任务。"
      data-testid="project-archived-banner"
    >
      <template #action>
        <a-button
          v-if="canUnarchive"
          size="small"
          :loading="unarchiving"
          data-testid="project-unarchive-action"
          @click="handleUnarchive"
        >
          撤销归档
        </a-button>
      </template>
    </a-alert>

    <!-- 创建后立刻用共享项目名占位：总览接口回来前也不用看空白标题或项目编号。 -->
    <header v-if="displayName" class="overview-header" data-testid="project-overview-header">
      <div>
        <p class="eyebrow">项目总览</p>
        <h1 data-testid="project-overview-name">{{ displayName }}</h1>
        <p>{{ displayGoal }}</p>
      </div>
      <div class="header-actions">
        <a-button
          v-if="overview"
          :type="overviewMode === 'achievements' ? 'primary' : 'default'"
          data-testid="open-achievements"
          @click="overviewMode = overviewMode === 'achievements' ? 'summary' : 'achievements'"
        >
          {{ overviewMode === 'achievements' ? '返回项目概览' : '成果看板' }}
        </a-button>
        <router-link :to="`/projects/${projectId}/targets`" data-testid="open-targets">
          <a-button type="primary">进入靶点分析</a-button>
        </router-link>
      </div>
    </header>

    <a-skeleton v-if="loading && !overview" active :paragraph="{ rows: 10 }" />
    <template v-else-if="overview">
      <Achievements
        v-if="overviewMode === 'achievements'"
        :embedded-project-id="projectId"
        data-testid="overview-embedded-achievements"
      />

      <template v-else>
      <!-- 起点面板：空项目突出直接选工具与可选靶点录入；已有项目优先给继续入口。 -->
      <section class="start-panel" data-testid="project-start-panel">
        <div class="start-panel__head">
          <div>
            <h2>{{ t('projectWorkspace.overview.startTitle') }}</h2>
            <p data-testid="project-start-hint">
              {{
                projectIsEmpty
                  ? t('projectWorkspace.overview.startHintEmpty')
                  : t('projectWorkspace.overview.startHintExisting')
              }}
            </p>
          </div>
          <router-link :to="guidedPath" data-testid="project-guided-entry">
            <a-button :title="t('projectWorkspace.overview.guidedHint')">
              {{ t('projectWorkspace.overview.guided') }}
            </a-button>
          </router-link>
        </div>

        <router-link
          v-if="continueEntry"
          :to="continueEntry.to"
          class="continue-card"
          :data-continue-kind="continueEntry.kind"
          data-testid="project-continue-entry"
          @click="handlePrimaryContinueClick"
        >
          <span class="continue-card__eyebrow">{{ t('projectWorkspace.overview.continueTitle') }}</span>
          <strong>{{ continueTitle }}</strong>
          <span>{{ continueHint }}</span>
        </router-link>

        <!-- 有最近任务时，历史产出物仍保留独立入口，不能因为任务存在就只给一个「继续最近任务」。 -->
        <router-link
          v-if="artifactsEntry && continueEntry?.kind !== 'artifacts'"
          :to="artifactsEntry.to"
          class="continue-card history-entry"
          data-testid="project-artifacts-entry"
          @click="handleArtifactsEntryClick"
        >
          <span class="continue-card__eyebrow">{{ t('projectWorkspace.overview.artifactsEyebrow') }}</span>
          <strong>{{ artifactsTitle }}</strong>
          <span>{{ artifactsHint }}</span>
        </router-link>

        <!-- 已有项目：直接按历史产物与具体版本继续使用工具，保留 project/artifact/version 上下文。 -->
        <div
          v-if="reusableArtifactEntries.length"
          class="reuse-panel"
          data-testid="project-reusable-artifacts"
        >
          <div class="start-tools__head">
            <h3>{{ t('projectWorkspace.overview.reuseArtifactsTitle') }}</h3>
            <span>{{ t('projectWorkspace.overview.reuseArtifactsHint') }}</span>
          </div>
          <div class="reuse-list">
            <article
              v-for="entry in reusableArtifactEntries"
              :key="entry.artifact.id"
              class="reuse-item"
              :data-testid="`project-reuse-artifact-${entry.artifact.id}`"
            >
              <div class="reuse-item__head">
                <strong>{{ entry.name }}</strong>
                <span>{{ entry.typeLabel }}</span>
              </div>
              <ul class="reuse-versions">
                <li
                  v-for="version in entry.versions"
                  :key="version.versionId"
                  :class="{ 'reuse-version-row': version.eligible && version.link }"
                >
                  <router-link
                    v-if="version.eligible && version.link"
                    :to="version.link"
                    class="reuse-version-link"
                    :data-testid="version.testId"
                  >
                    <span>
                      {{
                        t('projectWorkspace.overview.reuseVersionEntry', {
                          version: version.versionNumber,
                          filename: version.filename
                        })
                      }}
                    </span>
                    <span v-if="version.isLatest" class="reuse-version-badge">
                      {{ t('projectWorkspace.overview.reuseLatest') }}
                    </span>
                    <span class="reuse-version-action">
                      {{ t('projectWorkspace.overview.reuseOpenTool') }}
                    </span>
                  </router-link>
                  <span
                    v-else
                    class="reuse-version-blocked"
                    :data-testid="`${version.testId}-blocked`"
                  >
                    {{
                      t('projectWorkspace.overview.reuseVersionEntry', {
                        version: version.versionNumber,
                        filename: version.filename
                      })
                    }}
                    ·
                    {{
                      t('projectWorkspace.overview.reuseBlocked', {
                        reasons: version.reasonText
                      })
                    }}
                  </span>
                  <button
                    v-if="version.canOpenCompatibleTools"
                    type="button"
                    class="reuse-version-next-btn"
                    :data-testid="version.nextToolTestId"
                    @click="openCompatibleTools(entry.artifact, version)"
                  >
                    {{ t('projectWorkspace.overview.reuseNextTool') }}
                  </button>
                </li>
              </ul>
            </article>
          </div>
        </div>

        <div class="start-tools">
          <div class="start-tools__head">
            <h3>{{ t('projectWorkspace.overview.toolsTitle') }}</h3>
            <span data-testid="project-shortcuts-hint">
              {{
                projectIsEmpty
                  ? t('projectWorkspace.overview.toolsHintEmpty')
                  : t('projectWorkspace.overview.toolsHint')
              }}
            </span>
          </div>
          <div class="tool-shortcut-grid" data-testid="project-shortcut-grid">
            <router-link
              v-for="tool in toolShortcuts"
              :key="tool.key"
              :to="tool.to"
              class="tool-shortcut"
              :data-testid="`project-tool-${tool.key}`"
            >
              {{ t(tool.labelKey) }}
            </router-link>
          </div>
          <div class="start-links">
            <router-link
              :to="projectTargetsPath"
              class="start-link"
              data-testid="project-targets-entry"
            >
              <strong>{{ t('projectWorkspace.overview.targetsOptional') }}</strong>
              <span>{{ t('projectWorkspace.overview.targetsOptionalHint') }}</span>
            </router-link>
            <router-link
              :to="structurePreparePath"
              class="start-link"
              data-testid="project-structure-prepare"
            >
              <strong>{{ t('projectWorkspace.overview.structurePrepare') }}</strong>
              <span>{{ t('projectWorkspace.overview.structurePrepareHint') }}</span>
            </router-link>
            <router-link
              :to="projectWorkflowPath"
              class="start-link"
              data-testid="project-workflow-entry"
            >
              <strong>{{ t('projectWorkspace.overview.workflow') }}</strong>
              <span>{{ t('projectWorkspace.overview.workflowHint') }}</span>
            </router-link>
          </div>
        </div>
      </section>

      <!-- 空项目不再摆 8 张零值统计卡；有数据时才显示概览统计。 -->
      <section v-if="!projectIsEmpty" class="overview-stats" data-testid="project-overview-stats">
        <article v-for="item in statCards" :key="item.label">
          <strong>{{ item.value }}</strong>
          <span>{{ item.label }}</span>
        </article>
      </section>

      <div class="overview-grid">
        <section class="overview-section" id="project-artifacts">
          <div class="section-heading">
            <h2>Artifact 检索</h2>
            <router-link :to="`/projects/${projectId}/lineage`">Artifact 谱系</router-link>
          </div>
          <div class="artifact-filter-bar" data-testid="artifact-filter-bar">
            <button
              v-for="preset in artifactFilterPresets"
              :key="preset.key"
              type="button"
              data-testid="artifact-filter-preset"
              class="artifact-filter-preset"
              :class="{ 'is-active': preset.key === activeArtifactFilterKey }"
              @click="selectArtifactFilter(preset)"
            >
              {{ preset.label }}
            </button>
          </div>
          <a-alert
            v-if="artifactFilterError"
            class="overview-alert"
            type="error"
            show-icon
            message="Artifact 检索失败"
          />
          <div v-if="displayedArtifacts.length" class="resource-list">
            <a
              v-for="artifact in displayedArtifacts"
              :key="artifact.id"
              :href="artifactDownloadUrl(artifact)"
              class="resource-row"
            >
              <strong>{{ artifact.name }}</strong>
              <span>
                {{ artifactTypeLabel(artifact) }} ·
                {{ formatSize(artifact.latest_version.size_bytes) }}
              </span>
            </a>
          </div>
          <div v-if="displayedArtifacts.length" class="artifact-list-footer">
            <a-button
              v-if="artifactHasMore"
              size="small"
              :loading="artifactLoadingMore"
              data-testid="artifact-load-more"
              @click="loadMoreArtifacts"
            >
              加载更多
            </a-button>
            <span v-else data-testid="artifact-all-loaded">已全部加载</span>
          </div>
          <AppEmptyState
            v-else
            :title="activeArtifactFilterKey === 'recent' ? '还没有产出物' : '没有匹配的产出物'"
            :description="
              activeArtifactFilterKey === 'recent'
                ? 'Artifact 是任务与工作流的产出沉淀：结构、口袋、分子表、运行报告都会自动归档到这里，可回溯到产生它的那次执行。'
                : '换个筛选条件试试，或先清除筛选查看全部产出物。'
            "
            size="compact"
          >
            <a-button v-if="activeArtifactFilterKey !== 'recent'" size="small" @click="clearArtifactFilter">
              查看全部产出物
            </a-button>
            <router-link v-else :to="projectTargetsPath">
              <a-button size="small" type="primary">先从靶点开始</a-button>
            </router-link>
          </AppEmptyState>
        </section>

        <section class="overview-section">
          <div class="section-heading">
            <h2>最近任务</h2>
            <router-link :to="projectTasksPath">全部任务</router-link>
          </div>
          <div v-if="overview.tasks.length" class="resource-list">
            <router-link
              v-for="task in overview.tasks"
              :key="task.id"
              :to="`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(task.id)}`"
              class="resource-row"
            >
              <strong>{{ task.name || task.tool_name || task.id }}</strong>
              <span>
                {{ task.tool_name || '未知工具' }} · {{ taskStatusLabel(task.status) }} ·
                {{ task.progress }}%
              </span>
            </router-link>
          </div>
          <AppEmptyState
            v-else
            title="还没有执行任务"
            description="任务按工具版本执行：提交后进入队列、分配算力、产出结果，全过程可追溯。"
            size="compact"
          >
            <router-link :to="projectWorkflowPath">
              <a-button size="small" type="primary">从工作流模板开始</a-button>
            </router-link>
          </AppEmptyState>
        </section>

        <section class="overview-section">
          <div class="section-heading">
            <h2>项目工作流</h2>
            <router-link :to="projectWorkflowPath">打开工作流</router-link>
          </div>
          <div v-if="overview.workflows.length" class="resource-list">
            <router-link
              v-for="workflow in overview.workflows"
              :key="workflow.id"
              :to="projectWorkflowPath"
              class="resource-row"
            >
              <strong>{{ workflow.name }}</strong>
              <span>{{ workflowStatusLabel(workflow.status) }} · {{ formatTime(workflow.updated_at) }}</span>
            </router-link>
          </div>
          <AppEmptyState
            v-else
            title="还没有工作流"
            description="工作流把多个工具串成一条链路，一次提交按依赖顺序执行，节点状态与产物自动回填。"
            size="compact"
          >
            <router-link :to="projectWorkflowPath">
              <a-button size="small">打开工作流</a-button>
            </router-link>
          </AppEmptyState>
        </section>

      </div>
      </template>
    </template>

    <CompatibleToolsDrawer
      v-if="compatOpen"
      v-model:open="compatOpen"
      :project-id="projectId"
      :artifact="compatArtifact"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, nextTick, onMounted, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import { getProjectOverview, unarchiveProject } from '@/api/projects'
  import { buildArtifactVersionDownloadUrl, getProjectArtifacts } from '@/api/artifacts'
  import { mergeCursorPage } from '@/utils/pagination'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import CompatibleToolsDrawer, {
    type CompatibleToolsDrawerSubject
  } from '@/components/artifacts/CompatibleToolsDrawer.vue'
  import Achievements from '@/views/demo/Achievements.vue'
  import { useActiveProject } from '@/composables/useActiveProject'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import {
    PROJECT_ARTIFACT_FILTER_PRESETS,
    buildProjectGuidedPath,
    buildProjectStructurePreparePath,
    buildProjectTaskPath,
    buildProjectTargetsPath,
    buildProjectToolShortcuts,
    buildProjectWorkflowPath,
    formatProjectResourceSize,
    formatProjectResourceTime,
    getProjectArtifactTypeLabel,
    getProjectOverviewStatCards,
    getProjectTaskStatusLabelKey,
    getProjectWorkflowStatusLabelKey,
    isProjectEmpty,
    resolveProjectArtifactFilterPreset,
    resolveProjectArtifactsEntry,
    resolveProjectContinueEntry,
    type ProjectArtifactFilterPreset
  } from '@/domain/projects'
  import type { ProjectOverview } from '@/types/projects'
  import type { ArtifactVersion, TypedArtifact } from '@/types/artifacts'
  import {
    evaluateArtifactVersionEligibility,
    getArtifactLatestVersion,
    getArtifactVersions,
    type ArtifactVersionEligibilityReason
  } from '@/domain/tools'
  import { artifactTypeLabelKey } from '@/domain/artifacts/presentation'

  interface OverviewReuseVersionEntry {
    versionId: string
    versionNumber: number
    filename: string
    isLatest: boolean
    eligible: boolean
    canOpenCompatibleTools: boolean
    reasonText: string
    link?: string
    testId: string
    nextToolTestId: string
  }

  interface OverviewReuseArtifactEntry {
    artifact: TypedArtifact
    name: string
    typeLabel: string
    versions: OverviewReuseVersionEntry[]
  }

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const { activeProjectName } = useActiveProject()
  const projectId = computed(() => String(route.params.projectId || ''))
  const projectTasksPath = computed(() => buildProjectTaskPath(projectId.value))
  const projectWorkflowPath = computed(() => buildProjectWorkflowPath(projectId.value))
  const projectTargetsPath = computed(() => buildProjectTargetsPath(projectId.value))
  const structurePreparePath = computed(() => buildProjectStructurePreparePath(projectId.value))
  const guidedPath = computed(() => buildProjectGuidedPath(projectId.value, 'structure'))
  const toolShortcuts = computed(() => buildProjectToolShortcuts(projectId.value))
  const overview = ref<ProjectOverview | null>(null)
  const overviewMode = ref<'summary' | 'achievements'>('summary')
  const loading = ref(false)
  const loadError = ref(false)
  const unarchiving = ref(false)
  const compatOpen = ref(false)
  const compatArtifact = ref<CompatibleToolsDrawerSubject | null>(null)

  /** 刚创建项目时总览接口还没回来，先用共享项目列表里的名称占位，避免标题闪空/闪编号。 */
  const displayName = computed(
    () => overview.value?.project.name || activeProjectName.value || ''
  )
  const displayGoal = computed(
    () => overview.value?.project.goal || (displayName.value ? '尚未设置研究目标' : '')
  )
  const projectIsEmpty = computed(() =>
    overview.value ? isProjectEmpty(overview.value) : false
  )
  const continueEntry = computed(() =>
    overview.value ? resolveProjectContinueEntry(overview.value) : null
  )
  const artifactsEntry = computed(() =>
    overview.value ? resolveProjectArtifactsEntry(overview.value) : null
  )
  const continueTitle = computed(() => {
    const entry = continueEntry.value
    return entry ? t(entry.titleKey, entry.params ?? {}) : ''
  })
  const continueHint = computed(() => {
    const entry = continueEntry.value
    return entry ? t(entry.hintKey, entry.params ?? {}) : ''
  })
  const artifactsTitle = computed(() => {
    const entry = artifactsEntry.value
    return entry ? t(entry.titleKey, entry.params ?? {}) : ''
  })
  const artifactsHint = computed(() => {
    const entry = artifactsEntry.value
    return entry ? t(entry.hintKey, entry.params ?? {}) : ''
  })
  const taskStatusLabel = (status: string | null | undefined) =>
    t(getProjectTaskStatusLabelKey(status))
  const workflowStatusLabel = (status: string | null | undefined) =>
    t(getProjectWorkflowStatusLabelKey(status))
  const artifactFilterPresets = PROJECT_ARTIFACT_FILTER_PRESETS
  const activeArtifactFilterKey = ref<ProjectArtifactFilterPreset['key']>('recent')
  const artifactPageSize = 20
  const artifactItems = ref<TypedArtifact[] | null>(null)
  const artifactNextCursor = ref<string | null>(null)
  const artifactHasMore = ref(false)
  const artifactFilterLoading = ref(false)
  const artifactLoadingMore = ref(false)
  const artifactFilterError = ref(false)
  const artifactRequests = useRequestSequence()

  const statCards = computed(() => getProjectOverviewStatCards(overview.value?.counts))
  const isArchived = computed(() => overview.value?.project.status === 'archived')
  const canUnarchive = computed(() =>
    ['owner', 'editor', 'admin'].includes(overview.value?.project.role ?? '')
  )

  async function handleUnarchive() {
    if (unarchiving.value || !projectId.value) return
    unarchiving.value = true
    try {
      await unarchiveProject(projectId.value)
      message.success('已撤销归档')
      await load()
    } catch {
      message.error('撤销归档失败，请重试')
    } finally {
      unarchiving.value = false
    }
  }
  const displayedArtifacts = computed(
    () => artifactItems.value ?? overview.value?.artifacts ?? []
  )

  function isRunReportArtifact(artifact: TypedArtifact): boolean {
    const candidates = [artifact.semantic_type, artifact.standard_type, artifact.artifact_type]
    return candidates.some((raw) => {
      if (typeof raw !== 'string') return false
      const normalized = raw.trim().split('@')[0]
      return normalized === 'run_report'
    })
  }

  function buildReuseVersionLink(artifact: TypedArtifact, version: ArtifactVersion): string {
    const sourceTaskId = version.source_task_id?.trim() || artifact.source_task_id?.trim()
    const params = new URLSearchParams()
    params.set('project_id', projectId.value)
    params.set('artifact_id', artifact.id)
    params.set('version_id', version.id)
    // 报告产物（如 report.json）不可作为计算工具输入，直接跳转对应结果详情页，避免误跳回来源工具（如 gromacs-md）。
    // 真实后端返回的 semantic_type / standard_type / artifact_type 为 `run_report`（无 `@1` 后缀），需同时兼容两种口径。
    if (isRunReportArtifact(artifact)) {
      if (sourceTaskId) {
        return `/projects/${encodeURIComponent(projectId.value)}/results/${encodeURIComponent(sourceTaskId)}`
      }
      return `/projects/${encodeURIComponent(projectId.value)}/assets?${params.toString()}`
    }
    const sourceTask = sourceTaskId
      ? overview.value?.tasks.find(task => task.id === sourceTaskId)
      : undefined
    const toolTarget = sourceTask?.tool_slug?.trim() || sourceTask?.tool_id?.trim()
    if (toolTarget) {
      return `/tools/${encodeURIComponent(toolTarget)}?${params.toString()}`
    }
    return `/projects/${encodeURIComponent(projectId.value)}/assets?${params.toString()}`
  }

  function reasonText(reasons: readonly ArtifactVersionEligibilityReason[]): string {
    const separator = t('tools.versionAvailability.reasonsSeparator')
    return reasons
      .map(reason => t(`tools.versionAvailability.reasons.${reason}`))
      .join(separator)
  }

  function formatOverviewArtifactTypeLabel(artifact: TypedArtifact): string {
    const raw = getProjectArtifactTypeLabel(artifact)
    const key = artifactTypeLabelKey(raw)
    return key !== 'artifacts.type.unknown' ? t(key) : raw
  }

  /**
   * 历史产物继续入口：按 latest 指针标记最新版本，逐版本校验可读性；
   * 不可用版本直接展示阻断原因，绝不静默替换成其他版本。
   * 只要存在可直接作为下游输入的科学产物，就过滤掉不可直接复用的 run_report；
   * 仅当项目当前仅有 run_report 时保留其结果详情跳转兜底。
   */
  const reusableArtifactEntries = computed<OverviewReuseArtifactEntry[]>(() => {
    if (!overview.value || projectIsEmpty.value) return []
    const directlyReusable = displayedArtifacts.value.filter(
      artifact => !isRunReportArtifact(artifact)
    )
    const candidates = directlyReusable.length > 0 ? directlyReusable : displayedArtifacts.value
    return candidates.slice(0, 6).map((artifact) => {
      const reportArtifact = isRunReportArtifact(artifact)
      const versions = getArtifactVersions(artifact).map((version) => {
        const eligibility = evaluateArtifactVersionEligibility({ artifact, version })
        return {
          versionId: version.id,
          versionNumber: version.version,
          filename: version.filename,
          isLatest: eligibility.isLatest,
          eligible: eligibility.available,
          canOpenCompatibleTools: eligibility.available && !reportArtifact,
          reasonText: reasonText(eligibility.reasons),
          ...(eligibility.available
            ? { link: buildReuseVersionLink(artifact, version) }
            : {}),
          testId: `project-reuse-version-${artifact.id}-${version.id}`,
          nextToolTestId: `project-reuse-next-${artifact.id}-${version.id}`
        }
      })
      return {
        artifact,
        name: artifact.name || artifact.latest_version.filename,
        typeLabel: formatOverviewArtifactTypeLabel(artifact),
        versions
      }
    })
  })

  function openCompatibleTools(artifact: TypedArtifact, version: OverviewReuseVersionEntry): void {
    if (!version.canOpenCompatibleTools) return
    compatArtifact.value = {
      id: artifact.id,
      versionId: version.versionId,
      version: version.versionNumber,
      name: artifact.name,
      filename: version.filename,
      artifactType: artifact.artifact_type,
      semanticType: artifact.semantic_type,
      standardType: artifact.standard_type
    }
    compatOpen.value = true
  }
  /** 把「没有匹配」退回「最近」——空状态里的按钮要有真实动作，不能只是装饰。 */
  function clearArtifactFilter() {
    void selectArtifactFilter(PROJECT_ARTIFACT_FILTER_PRESETS[0]!)
  }

  function routeArtifactPreset(): ProjectArtifactFilterPreset {
    return resolveProjectArtifactFilterPreset(route.query.artifact_filter)
  }

  async function scrollToArtifacts(): Promise<void> {
    await nextTick()
    if (typeof document === 'undefined') return
    const target = document.getElementById('project-artifacts')
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start' })
    }
  }

  /** 站点路由 scrollBehavior 固定回顶部：回到总览内产出物锚点时由本页在内容就绪后定位。 */
  async function ensureArtifactsInView(): Promise<void> {
    if (route.hash === '#project-artifacts') await scrollToArtifacts()
  }

  /**
   * 同址重复点击历史入口不会触发路由变化（也没有 hashchange 可依赖）：
   * 当前已是 recent 时主动滚动到产出物区域；其他情况交给路由 watcher 切换与滚动。
   */
  function handleArtifactsEntryClick(): void {
    const preset = routeArtifactPreset()
    if (
      preset.key === 'recent' &&
      activeArtifactFilterKey.value === 'recent' &&
      route.query.artifact_filter === 'recent'
    ) {
      void nextTick(() => scrollToArtifacts())
    }
  }

  function handlePrimaryContinueClick(): void {
    if (continueEntry.value?.kind === 'artifacts') handleArtifactsEntryClick()
  }

  async function load() {
    if (!projectId.value) return
    loading.value = true
    loadError.value = false
    try {
      overview.value = (await getProjectOverview(projectId.value)).data
      const preset = routeArtifactPreset()
      await selectArtifactFilter(preset, false)
      await ensureArtifactsInView()
    } catch {
      loadError.value = true
    } finally {
      loading.value = false
    }
  }

  async function selectArtifactFilter(preset: ProjectArtifactFilterPreset, syncRoute = true) {
    activeArtifactFilterKey.value = preset.key
    artifactFilterError.value = false
    if (syncRoute) {
      void router.replace({
        query: {
          ...route.query,
          artifact_filter: preset.key === 'recent' ? undefined : preset.key
        }
      })
    }
    // 切换筛选：重置游标与列表，再走首屏 offset 请求；在途旧筛选请求由序号作废。
    artifactItems.value = []
    artifactNextCursor.value = null
    artifactHasMore.value = false
    artifactLoadingMore.value = false
    await loadArtifactPage(preset)
  }

  /** 首屏 offset 请求（兼容旧行为），同时接出游标供「加载更多」使用。 */
  async function loadArtifactPage(preset: ProjectArtifactFilterPreset) {
    if (!projectId.value) return
    const seq = artifactRequests.next()
    const presetKey = preset.key
    artifactFilterLoading.value = true
    try {
      const response = await getProjectArtifacts(projectId.value, {
        ...(preset.params ?? {}),
        page: 1,
        page_size: artifactPageSize,
        include_versions: true
      })
      // 迟到响应不能覆盖当前筛选：序号或激活筛选已变化时直接丢弃。
      if (!artifactRequests.isCurrent(seq) || activeArtifactFilterKey.value !== presetKey) return
      const state = mergeCursorPage(
        { items: [], nextCursor: null, hasMore: false },
        response.data,
        artifact => artifact.id
      )
      artifactItems.value = state.items
      artifactNextCursor.value = state.nextCursor
      artifactHasMore.value = state.hasMore
    } catch {
      if (!artifactRequests.isCurrent(seq) || activeArtifactFilterKey.value !== presetKey) return
      artifactItems.value = []
      artifactNextCursor.value = null
      artifactHasMore.value = false
      artifactFilterError.value = true
    } finally {
      if (artifactRequests.isCurrent(seq) && activeArtifactFilterKey.value === presetKey) {
        artifactFilterLoading.value = false
      }
    }
  }

  /** 加载更多：带 cursor 请求并去重追加。 */
  async function loadMoreArtifacts() {
    if (
      !projectId.value ||
      !artifactHasMore.value ||
      artifactLoadingMore.value ||
      !artifactNextCursor.value
    ) {
      return
    }

    const preset = resolveProjectArtifactFilterPreset(activeArtifactFilterKey.value)
    const presetKey = preset.key
    const seq = artifactRequests.next()
    artifactLoadingMore.value = true
    try {
      const response = await getProjectArtifacts(projectId.value, {
        ...(preset.params ?? {}),
        page_size: artifactPageSize,
        cursor: artifactNextCursor.value,
        include_versions: true
      })
      if (!artifactRequests.isCurrent(seq) || activeArtifactFilterKey.value !== presetKey) return
      const state = mergeCursorPage(
        {
          items: artifactItems.value ?? [],
          nextCursor: artifactNextCursor.value,
          hasMore: artifactHasMore.value
        },
        response.data,
        artifact => artifact.id,
        { append: true }
      )
      artifactItems.value = state.items
      artifactNextCursor.value = state.nextCursor
      artifactHasMore.value = state.hasMore
    } catch {
      if (!artifactRequests.isCurrent(seq) || activeArtifactFilterKey.value !== presetKey) return
      artifactFilterError.value = true
    } finally {
      if (artifactRequests.isCurrent(seq)) artifactLoadingMore.value = false
    }
  }

  // 站内回到同页的筛选/锚点变化（历史入口点击、重复点击或浏览器前进后退）：
  // 让界面筛选真正跟随网址，并在产出物加载完成后滚动到清单。
  watch(
    () => [route.query.artifact_filter, route.hash] as const,
    async ([, hash]) => {
      if (!overview.value) return
      const preset = routeArtifactPreset()
      if (preset.key !== activeArtifactFilterKey.value) {
        await selectArtifactFilter(preset, false)
      }
      if (hash === '#project-artifacts') await scrollToArtifacts()
    }
  )

  const artifactDownloadUrl = (artifact: TypedArtifact) =>
    buildArtifactVersionDownloadUrl(
      artifact.id,
      getArtifactLatestVersion(artifact)?.id ?? artifact.latest_version.id
    )
  const artifactTypeLabel = getProjectArtifactTypeLabel
  const formatTime = formatProjectResourceTime
  const formatSize = formatProjectResourceSize

  onMounted(() => {
    void load()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .project-overview-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }
  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }
  .overview-alert {
    margin-bottom: @spacing-lg;
  }
  .overview-header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: @spacing-xl;
    margin-bottom: @spacing-xl;
  }
  .overview-header h1 {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-xxl;
    line-height: @line-height-tight;
    letter-spacing: 0;
  }
  .overview-header p {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
  }
  .eyebrow {
    color: @accent-color !important;
    font-size: @font-size-xs;
    font-weight: @font-weight-bold;
    text-transform: uppercase;
  }
  .header-actions {
    display: flex;
    gap: @spacing-sm;
  }
  .start-panel {
    margin-bottom: @spacing-xl;
    padding: @spacing-lg;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-surface;
  }
  .start-panel__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-lg;
    margin-bottom: @spacing-md;
  }
  .start-panel__head h2,
  .start-tools__head h3 {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
    letter-spacing: 0;
  }
  .start-panel__head p,
  .start-tools__head span {
    margin: @spacing-xs 0 0;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }
  .continue-card {
    display: block;
    margin-bottom: @spacing-md;
    padding: @spacing-md @spacing-lg;
    border: 1px solid @accent-color;
    border-radius: @border-radius-md;
    background: @accent-color-light;
    color: inherit;
    transition: box-shadow @transition-fast;
  }
  .continue-card:hover {
    box-shadow: @shadow-sm;
  }
  .continue-card.history-entry {
    border-color: @border-color;
    background: @bg-elevated;
  }
  .continue-card.history-entry .continue-card__eyebrow {
    color: @text-tertiary;
  }
  .continue-card__eyebrow {
    display: block;
    color: @accent-color;
    font-size: @font-size-xs;
    font-weight: @font-weight-bold;
  }
  .continue-card strong {
    display: block;
    margin-top: 2px;
    color: @text-primary;
    font-size: @font-size-md;
  }
  .continue-card span:last-child {
    display: block;
    margin-top: 2px;
    color: @text-secondary;
    font-size: @font-size-sm;
  }
  .reuse-panel {
    margin-bottom: @spacing-md;
    padding-top: @spacing-sm;
    border-top: 1px solid @border-color;
  }
  .reuse-list {
    display: flex;
    flex-direction: column;
    gap: @spacing-sm;
  }
  .reuse-item {
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    background: @bg-elevated;
  }
  .reuse-item__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: @spacing-sm;
  }
  .reuse-item__head strong {
    color: @text-primary;
    font-size: @font-size-sm;
  }
  .reuse-item__head span {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
  .reuse-versions {
    margin: @spacing-xs 0 0;
    padding: 0;
    list-style: none;
  }
  .reuse-versions li + li {
    margin-top: 4px;
  }
  .reuse-version-row {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
  }
  .reuse-version-link,
  .reuse-version-blocked {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-xs;
    padding: 4px 8px;
    border-radius: @border-radius-base;
    font-size: @font-size-xs;
  }
  .reuse-version-link {
    flex: 1;
    min-width: 0;
    color: @text-secondary;
    border: 1px solid @border-color;
    text-decoration: none;
  }
  .reuse-version-link:hover {
    color: @accent-color;
    border-color: @accent-color;
    background: @accent-color-light;
  }
  .reuse-version-next-btn {
    flex-shrink: 0;
    padding: 4px 10px;
    border: 1px solid @accent-color;
    border-radius: @border-radius-base;
    background: @accent-color-light;
    color: @accent-color;
    font-size: @font-size-xs;
    font-weight: @font-weight-medium;
    cursor: pointer;
    white-space: nowrap;
  }
  .reuse-version-next-btn:hover {
    opacity: 0.88;
  }
  .reuse-version-blocked {
    color: @error-color;
    border: 1px dashed @border-color;
  }
  .reuse-version-badge {
    padding: 0 6px;
    color: @accent-color;
    border-radius: @border-radius-base;
    background: @accent-color-light;
  }
  .reuse-version-action {
    margin-left: auto;
    color: @accent-color;
  }
  .start-tools {
    margin-top: @spacing-md;
  }
  .start-tools__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: @spacing-md;
    margin-bottom: @spacing-sm;
  }
  .tool-shortcut-grid {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
  }
  .tool-shortcut {
    padding: 5px 12px;
    color: @text-secondary;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    background: @bg-elevated;
    font-size: @font-size-sm;
    text-decoration: none;
    transition: all @transition-fast;
  }
  .tool-shortcut:hover {
    color: @accent-color;
    border-color: @accent-color;
    background: @accent-color-light;
  }
  .start-links {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-sm;
    margin-top: @spacing-md;
  }
  .start-link {
    flex: 1 1 200px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: @spacing-sm @spacing-md;
    color: inherit;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    text-decoration: none;
    transition: border-color @transition-fast;
  }
  .start-link:hover {
    border-color: @accent-color;
  }
  .start-link strong {
    color: @text-primary;
    font-size: @font-size-sm;
  }
  .start-link span {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }
  .overview-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: @spacing-lg;
    margin-bottom: @spacing-xl;
  }
  .overview-stats article {
    padding: @spacing-lg;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }
  .overview-stats strong,
  .overview-stats span {
    display: block;
  }
  .overview-stats strong {
    color: @text-primary;
    font-size: @font-size-xl;
  }
  .overview-stats span {
    margin-top: @spacing-xs;
    color: @text-tertiary;
  }
  .overview-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: @spacing-xxl;
  }
  .overview-section {
    min-width: 0;
  }
  .section-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 40px;
    margin-bottom: @spacing-md;
  }
  .section-heading h2 {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-md;
    letter-spacing: 0;
  }
  .section-heading a {
    color: @text-tertiary;
    font-size: @font-size-sm;
  }
  .artifact-filter-bar {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
    margin-bottom: @spacing-sm;
  }
  .artifact-filter-preset {
    padding: 4px 9px;
    color: @text-secondary;
    border: 1px solid @border-color;
    border-radius: @border-radius-base;
    background: @bg-elevated;
    font-size: @font-size-xs;
    cursor: pointer;
  }
  .artifact-filter-preset:hover,
  .artifact-filter-preset.is-active {
    color: @accent-color;
    border-color: @accent-color;
    background: @accent-color-light;
  }
  .artifact-filter-preset:disabled {
    cursor: wait;
    opacity: 0.6;
  }
  .resource-list {
    border-top: 1px solid @border-color;
  }
  .artifact-list-footer {
    display: flex;
    justify-content: center;
    margin-top: @spacing-sm;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }
  .resource-row {
    display: block;
    min-height: 58px;
    padding: @spacing-sm;
    color: inherit;
    border-bottom: 1px solid @border-color;
    transition: background @transition-fast;
  }
  .resource-row:hover {
    background: @bg-hover;
  }
  .resource-row strong,
  .resource-row span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .resource-row strong {
    color: @text-primary;
    font-size: @font-size-sm;
  }
  .resource-row span {
    margin-top: 2px;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  @media (max-width: @screen-md) {
    .overview-header {
      align-items: flex-start;
      flex-direction: column;
    }
    .overview-stats {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .overview-grid {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: @screen-sm) {
    .project-overview-page {
      padding: @spacing-lg @spacing-md;
    }
    .header-actions {
      width: 100%;
      flex-direction: column;
    }
  }
</style>
