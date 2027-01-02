<template>
  <main class="pocket-residues-page" data-testid="pocket-residues-page">
    <AppBackLink
      :fallback="backLink"
      :parent-label="t('targets.residues.backToPockets')"
    />
    <ResourceProjectBanner
      :project-id="projectId"
      :mismatch="mismatch"
      :ownership-unknown="ownershipUnknown && !contextError"
      :ownership-unknown-reason="ownershipUnknownReason"
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader
      :title="t('targets.residues.title')"
      :subtitle="t('targets.residues.subtitle')"
    >
      <template #actions>
        <a-space wrap>
          <a-checkbox
            v-model:checked="keyOnly"
            data-testid="residues-key-only"
            @change="load"
          >
            {{ t('targets.residues.keyOnly') }}
          </a-checkbox>
          <a-button
            v-if="canHandoff"
            type="primary"
            data-testid="residues-go-generation"
            @click="goToGeneration"
          >
            {{ t('targets.pockets.useForGeneration') }}
          </a-button>
          <a-button
            v-if="canHandoff"
            data-testid="residues-go-screening"
            @click="goToScreening"
          >
            {{ t('targets.pockets.useForScreening') }}
          </a-button>
          <a-button :loading="loading" @click="load">{{ t('targets.refresh') }}</a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="pocket-residues-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="loadErrorDetail || t('targets.loadFailedHint')"
      :action-text="t('targets.residues.backToPockets')"
      :to="backLink"
    />

    <SkeletonList v-else-if="loading && residues.length === 0" :count="6" />

    <template v-else>
      <div v-if="pocket || structureId" class="residue-context" data-testid="residue-context">
        <div class="residue-context__item">
          <span class="residue-context__label">{{ t('targets.residues.structureLabel') }}</span>
          <router-link
            v-if="structureId"
            :to="structureLink"
            class="residue-mono"
            data-testid="residue-structure-link"
          >
            {{ structureId }}
          </router-link>
          <span v-else class="residue-muted">-</span>
        </div>
        <div class="residue-context__item">
          <span class="residue-context__label">{{ t('targets.residues.pocketLabel') }}</span>
          <span v-if="pocket" data-testid="residue-pocket-summary">
            #{{ pocket.rank ?? '-' }} ·
            {{ t('targets.pockets.score') }} {{ formatPocketScore(pocket.score) }} ·
            {{ t('targets.pockets.center') }} {{ formatPocketCenter(pocket.center) }}
          </span>
          <span v-else class="residue-mono">{{ pocketId }}</span>
        </div>
        <router-link
          :to="backLink"
          class="residue-context__back"
          data-testid="residue-back-to-pockets"
        >
          {{ t('targets.residues.backToPockets') }}
        </router-link>
      </div>

      <a-alert
        v-if="contextError"
        class="residue-context-alert"
        type="warning"
        show-icon
        data-testid="residue-context-error"
        :message="t('targets.project.contextError')"
        :description="contextErrorDescription"
      >
        <template #action>
          <router-link to="/workspace" data-testid="residue-context-verify-link">
            {{ t('targets.project.verify') }}
          </router-link>
        </template>
      </a-alert>
      <p v-if="residues.length" class="residue-hint" data-testid="residues-ranking-hint">
        按口袋内评分从高到低排列。
      </p>

      <AppEmptyState
        v-if="residues.length === 0"
        class="residue-empty"
        data-testid="residues-empty"
        :title="t('targets.residues.empty')"
        description="口袋残基是距口袋点 8 Å 内的整份清单；预测完成后会按几何与理化打分排序，标注核心 / 关键 / 外围。"
      />

      <a-table
        :scroll="{ x: 'max-content' }"
        v-else
        class="residue-table"
        data-testid="residues-table"
        :columns="columns"
        :data-source="residues"
        :loading="loading"
        :pagination="{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }"
        row-key="id"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'chain'">
            <span class="residue-mono">{{ formatOptionalText(record.chain) }}</span>
          </template>
          <template v-else-if="column.key === 'residue_seq'">
            <span class="residue-mono">{{ record.residue_seq ?? '-' }}</span>
          </template>
          <template v-else-if="column.key === 'residue_name'">
            <span class="residue-mono">{{ formatOptionalText(record.residue_name) }}</span>
          </template>
          <template v-else-if="column.key === 'tier'">
            <a-tag
              :color="tierTagColor(record.score_tier)"
              :data-testid="record.is_key ? 'residue-key-tag' : 'residue-tier-tag'"
            >
              {{ tierLabel(record.score_tier) }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'contribution'">
            {{ formatResidueContribution(record.contribution) }}
          </template>
        </template>
      </a-table>
    </template>
  </main>
  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import { getPocket, getStructure, listPocketResidues } from '@/api/targets'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
  import { buildStructurePocketsPath, buildStructureDetailPath } from '@/domain/targets/project-attribution'
  import {
    formatOptionalText,
    formatPocketCenter,
    formatPocketScore,
    formatResidueContribution,
    resolveTargetErrorMessage
  } from '@/domain/targets'
  import { resolveStructureOwnership } from '@/domain/targets/ownership'
  import type { PocketResidue, PocketResidueTier, PocketSummary } from '@/types/targets'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const pocketId = computed(() => String(route.params.pocketId || ''))
  const residues = ref<PocketResidue[]>([])
  const pocket = ref<PocketSummary | null>(null)
  const structureId = ref('')
  const targetId = ref('')
  const proteinId = ref('')
  const keyOnly = ref(false)
  const loading = ref(false)
  const loadError = ref(false)
  const loadErrorDetail = ref('')
  const contextError = ref(false)
  const contextErrorDetail = ref('')
  const requests = useRequestSequence()
  const {
    projectId,
    mismatch,
    ownershipUnknown,
    ownershipUnknownReason,
    applyProject,
    markUnknown,
    reset: resetProject
  } = useResourceProjectSync()

  const backLink = computed(() => {
    if (!structureId.value) return '/workspace'
    const base = buildStructurePocketsPath(structureId.value, projectId.value)
    // 回到口袋列表时带上当前口袋，列表页据此恢复定位与选中上下文。
    const separator = base.includes('?') ? '&' : '?'
    return `${base}${separator}pocket_id=${encodeURIComponent(pocketId.value)}`
  })
  const structureLink = computed(() =>
    structureId.value ? buildStructureDetailPath(structureId.value, projectId.value) : '/workspace'
  )
  const canHandoff = computed(() => Boolean(structureId.value && pocketId.value && projectId.value))

  function buildHandoffQuery(): Record<string, string> {
    const query: Record<string, string> = {
      structure_id: structureId.value,
      pocket_id: pocketId.value
    }
    if (projectId.value) query.project_id = projectId.value
    if (targetId.value) query.target_id = targetId.value
    if (proteinId.value) query.protein_id = proteinId.value
    const center = pocket.value?.center
    if (
      center &&
      Number.isFinite(center.x) &&
      Number.isFinite(center.y) &&
      Number.isFinite(center.z)
    ) {
      query.center_x = String(center.x)
      query.center_y = String(center.y)
      query.center_z = String(center.z)
    }
    return query
  }

  function goToGeneration(): void {
    if (!canHandoff.value) return
    void router.push({ name: 'MoleculeGeneration', query: buildHandoffQuery() })
  }

  function goToScreening(): void {
    if (!canHandoff.value) return
    void router.push({ name: 'ScreenConfig', query: buildHandoffQuery() })
  }
  const contextErrorDescription = computed(() => {
    const hint = t('targets.project.contextErrorHint')
    return contextErrorDetail.value ? `${hint} ${contextErrorDetail.value}` : hint
  })

  const columns = computed(() => [
    { title: t('targets.residues.chain'), key: 'chain', width: 90 },
    { title: t('targets.residues.residueSeq'), key: 'residue_seq', width: 120 },
    { title: t('targets.residues.residueName'), key: 'residue_name', width: 120 },
    { title: t('targets.residues.isKey'), key: 'tier', width: 130 },
    { title: t('targets.residues.contribution'), key: 'contribution' }
  ])

  function tierLabel(tier: PocketResidueTier | null | undefined): string {
    if (tier === 'core') return '核心残基'
    if (tier === 'key') return '关键残基'
    if (tier === 'peripheral') return '外围残基'
    return '未评分'
  }

  function tierTagColor(tier: PocketResidueTier | null | undefined): string {
    if (tier === 'core') return 'orange'
    if (tier === 'key') return 'gold'
    return 'default'
  }

  async function loadPocketContext(id: string, requestSeq: number): Promise<PocketSummary | null> {
    try {
      const response = await getPocket(id)
      if (!requests.isCurrent(requestSeq)) {
        return null
      }
      pocket.value = response.data
      return response.data
    } catch {
      return null
    }
  }

  async function resolveProjectContext(structureIdValue: string, requestSeq: number): Promise<void> {
    try {
      const structureResponse = await getStructure(structureIdValue)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const ownership = await resolveStructureOwnership(structureResponse.data.protein_id ?? '', {
        incompleteReason: t('targets.project.ownerChainIncomplete'),
        fallbackError: t('targets.project.contextError')
      })
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      if (!ownership.ok) {
        contextError.value = true
        contextErrorDetail.value = ownership.reason
        markUnknown(ownership.reason)
        return
      }
      // 口袋 → 结构 → 蛋白 → 靶点 → 项目：直接链接带的项目只能是猜测，这里才是真值。
      const resolvedProjectId = applyProject(ownership.projectId)
      if (!resolvedProjectId) {
        contextError.value = true
        contextErrorDetail.value = t('targets.project.ownerChainIncomplete')
        markUnknown(contextErrorDetail.value)
        return
      }
      targetId.value = ownership.targetId
      proteinId.value = ownership.proteinId
      contextError.value = false
      contextErrorDetail.value = ''
    } catch (cause) {
      if (requests.isCurrent(requestSeq)) {
        const detail = resolveTargetErrorMessage(cause, t('targets.project.contextError'))
        contextError.value = true
        contextErrorDetail.value = detail
        markUnknown(detail)
      }
    }
  }

  async function load() {
    const requestedPocketId = pocketId.value
    if (!requestedPocketId) {
      return
    }
    const requestSeq = requests.next()
    loading.value = true
    loadError.value = false
    loadErrorDetail.value = ''
    contextError.value = false
    contextErrorDetail.value = ''
    residues.value = []
    pocket.value = null
    structureId.value = ''
    targetId.value = ''
    proteinId.value = ''
    resetProject()
    try {
      const response = await listPocketResidues(requestedPocketId, keyOnly.value)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      residues.value = response.data.items
      let resolvedStructureId = response.data.structure_id || ''
      const pocketInfo = await loadPocketContext(requestedPocketId, requestSeq)
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      if (!resolvedStructureId && pocketInfo?.structure_id) {
        resolvedStructureId = pocketInfo.structure_id
      }
      if (resolvedStructureId) {
        structureId.value = resolvedStructureId
        await resolveProjectContext(resolvedStructureId, requestSeq)
      } else {
        contextError.value = true
        contextErrorDetail.value = t('targets.project.ownerChainIncomplete')
        markUnknown(contextErrorDetail.value)
      }
    } catch (cause) {
      if (!requests.isCurrent(requestSeq)) {
        return
      }
      const detail = resolveTargetErrorMessage(cause, t('targets.loadFailed'))
      loadError.value = true
      loadErrorDetail.value = detail
      residues.value = []
      markUnknown(detail)
    } finally {
      if (requests.isCurrent(requestSeq)) {
        loading.value = false
      }
    }
  }

  watch(
    pocketId,
    () => {
      void load()
    },
    { immediate: true }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .pocket-residues-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;

    &:hover {
      color: @accent-color;
    }
  }

  .residue-context {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm @spacing-lg;
    margin-bottom: @spacing-md;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
    background: @bg-surface;
    font-size: @font-size-sm;
  }

  .residue-context__item {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: @spacing-xs;
    min-width: 0;
  }

  .residue-context__label {
    color: @text-tertiary;
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
  }

  .residue-context__back {
    margin-left: auto;
    color: @accent-color;
    font-size: @font-size-sm;
  }

  .residue-empty {
    padding: @spacing-xxl 0;
  }

  .residue-context-alert {
    margin-bottom: @spacing-md;
  }

  .residue-hint {
    margin: 0 0 @spacing-sm;
    font-size: 12px;
    line-height: 1.6;
    color: @text-tertiary;
  }

  .residue-mono {
    font-family: @font-family-mono;
  }

  .residue-muted {
    color: @text-tertiary;
  }
</style>
