<template>
  <main class="structure-pockets-page" data-testid="structure-pockets-page">
    <AppBackLink
      :fallback="backLink"
      :parent-label="t('targets.pockets.backToStructure')"
    />
    <ResourceProjectBanner
      :project-id="projectId"
      :mismatch="mismatch"
      :ownership-unknown="ownershipUnknown"
      :ownership-unknown-reason="ownershipUnknownReason"
    />
    <ProjectWorkspaceNav v-if="projectId" :project-id="projectId" />

    <AppPageHeader :title="t('targets.pockets.title')" :subtitle="t('targets.pockets.subtitle')">
      <template #actions>
        <a-button :loading="loading" @click="load">{{ t('targets.refresh') }}</a-button>
      </template>
    </AppPageHeader>

    <AppErrorState
      v-if="loadError"
      data-testid="pockets-error"
      code="ERR"
      :title="t('targets.loadFailed')"
      :description="t('targets.loadFailedHint')"
      :action-text="t('targets.pockets.backToStructure')"
      :to="backLink"
    />

    <SkeletonList v-else-if="loading && pockets.length === 0" :count="4" />

    <template v-else>
      <a-alert
        v-if="selectionBroken"
        class="pocket-alert"
        type="warning"
        show-icon
        :message="t('targets.pockets.multipleSelected')"
        data-testid="pockets-multiple-selected"
      />

      <section class="pocket-scope" data-testid="pockets-handoff-zone">
        <div class="pocket-scope__heading">
          <h2>{{ t('targets.pockets.selectedScopeTitle') }}</h2>
          <p>{{ t('targets.pockets.selectedScopeHint') }}</p>
        </div>
        <PocketHandoffBar
          :pocket="selectedPocket"
          :loading="contextLoading"
          :ready="contextReady"
          @generation="selectedPocket && goToGeneration(selectedPocket)"
          @screening="selectedPocket && goToScreening(selectedPocket)"
        />
      </section>

      <AppEmptyState
        v-if="pockets.length === 0"
        class="pocket-empty"
        data-testid="pockets-empty"
        :title="t('targets.pockets.empty')"
        :description="t('targets.pockets.emptyHint')"
      />

      <section v-else class="pocket-scope" data-testid="pockets-table-zone">
        <div class="pocket-scope__heading">
          <h2>{{ t('targets.pockets.tableScopeTitle') }}</h2>
          <p>{{ t('targets.pockets.tableScopeHint') }}</p>
        </div>
        <a-alert
          v-if="restoredPocket"
          class="pocket-alert"
          type="info"
          show-icon
          data-testid="pockets-restored-context"
          :message="t('targets.pockets.restoredHint', { rank: restoredPocket.rank ?? '-' })"
        />
        <a-table
          :scroll="{ x: 'max-content' }"
          class="pocket-table"
          data-testid="pockets-table"
          :columns="columns"
          :data-source="pockets"
          :loading="loading"
          :pagination="false"
          :custom-row="customRow"
          :row-class-name="rowClassName"
          row-key="id"
        >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'rank'">
            <span class="pocket-rank">{{ record.rank ?? '-' }}</span>
          </template>
          <template v-else-if="column.key === 'score'">
            <span class="pocket-score" :class="`tone-${pocketScoreTone(record.score)}`">
              {{ formatPocketScore(record.score) }}
            </span>
          </template>
          <template v-else-if="column.key === 'volume'">
            {{ formatPocketVolume(record.volume) }}
          </template>
          <template v-else-if="column.key === 'center'">
            <span class="pocket-center">{{ formatPocketCenter(record.center) }}</span>
          </template>
          <template v-else-if="column.key === 'residueCount'">
            {{ record.residue_count ?? '-' }}
          </template>
          <template v-else-if="column.key === 'selected'">
            <a-tag v-if="record.selected" color="green">
              {{ t('targets.pockets.selectedBadge') }}
            </a-tag>
            <span v-else class="pocket-not-selected">{{ t('targets.pockets.notSelected') }}</span>
          </template>
          <template v-else-if="column.key === 'actions'">
            <a-button
              size="small"
              :type="record.selected ? 'default' : 'primary'"
              :loading="selectingId === record.id"
              data-testid="pocket-select-button"
              @click.stop="handleSelect(record)"
            >
              {{ record.selected ? t('targets.pockets.unselect') : t('targets.pockets.select') }}
            </a-button>
          </template>
        </template>
      </a-table>
      </section>
    </template>
  </main>
  <ResultDisclaimer />
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import AppErrorState from '@/components/common/AppErrorState.vue'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import PocketHandoffBar from '@/components/targets/PocketHandoffBar.vue'
  import ResourceProjectBanner from '@/components/targets/ResourceProjectBanner.vue'
  import { getStructure } from '@/api/targets'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { resolveStructureOwnership } from '@/domain/targets/ownership'
  import { useResourceProjectSync } from '@/composables/useResourceProjectSync'
  import { useStructurePockets } from '@/composables/useStructurePockets'
  import { buildStructureDetailPath } from '@/domain/targets/project-attribution'
  import {
    formatPocketCenter,
    formatPocketScore,
    formatPocketVolume,
    pocketScoreTone,
    resolveTargetErrorMessage
  } from '@/domain/targets'
  import type { PocketSummary } from '@/types/targets'
  import ResultDisclaimer from '@/components/common/ResultDisclaimer.vue'
  import AppBackLink from '@/components/common/AppBackLink.vue'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const structureId = computed(() => String(route.params.structureId || ''))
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

  // 与「上游接力条」共用同一套口袋列表/选定逻辑。
  const {
    pockets: rawPockets,
    sorted: pockets,
    selected: selectedPocket,
    loading,
    error,
    selectingId,
    load,
    select
  } = useStructurePockets(structureId)

  const loadError = computed(() => Boolean(error.value))
  const selectionBroken = computed(
    () => rawPockets.value.filter((pocket) => pocket.selected).length > 1
  )
  const focusedPocketId = computed(() => {
    const raw = route.query?.pocket_id
    const value = Array.isArray(raw) ? raw[0] : raw
    return typeof value === 'string' ? value.trim() : ''
  })
  const restoredPocket = computed(
    () => rawPockets.value.find((pocket) => pocket.id === focusedPocketId.value) ?? null
  )
  const columns = computed(() => [
    { title: t('targets.pockets.rank'), key: 'rank', width: 80 },
    { title: t('targets.pockets.score'), key: 'score', width: 120 },
    { title: t('targets.pockets.volume'), key: 'volume', width: 120 },
    { title: t('targets.pockets.center'), key: 'center', width: 200 },
    { title: t('targets.pockets.residueCount'), key: 'residueCount', width: 100 },
    { title: t('targets.pockets.selected'), key: 'selected', width: 110 },
    { title: t('targets.actions'), key: 'actions', width: 120 }
  ])

  async function handleSelect(pocket: PocketSummary) {
    const result = await select(pocket.id)
    if (result === 'selected') {
      message.success(t('targets.pockets.selectSuccess'))
    } else if (result === 'unconfirmed') {
      message.warning(t('targets.pockets.selectUnconfirmed'))
    } else if (result === 'failed') {
      message.error(resolveTargetErrorMessage(undefined, t('targets.pockets.selectFailed')))
    }
  }

  const backLink = computed(() => buildStructureDetailPath(structureId.value, projectId.value))

  function handleRowClick(record: PocketSummary) {
    void router.push({
      name: 'PocketResidues',
      params: { pocketId: record.id },
      query: projectId.value ? { project_id: projectId.value } : undefined
    })
  }

  function customRow(record: PocketSummary) {
    return {
      class: 'pocket-row',
      onClick: () => handleRowClick(record)
    }
  }

  function rowClassName(record: PocketSummary): string {
    return record.id === focusedPocketId.value ? 'pocket-row--focused' : ''
  }

  const contextLoading = ref(false)
  const resolvedContext = ref<{ projectId: string; targetId: string; proteinId: string }>({
    projectId: '',
    targetId: '',
    proteinId: ''
  })
  const contextReady = computed(() =>
    Boolean(resolvedContext.value.projectId && resolvedContext.value.targetId && resolvedContext.value.proteinId)
  )

  async function resolvePocketContext(requestSeq: number): Promise<void> {
    const requestedStructureId = structureId.value
    if (!requestedStructureId) return
    contextLoading.value = true
    resolvedContext.value = { projectId: '', targetId: '', proteinId: '' }
    resetProject()
    try {
      const { data: structure } = await getStructure(requestedStructureId)
      if (!requests.isCurrent(requestSeq)) return
      const ownership = await resolveStructureOwnership(structure.protein_id ?? '', {
        incompleteReason: t('targets.project.ownerChainIncomplete'),
        fallbackError: t('targets.project.contextError')
      })
      if (!requests.isCurrent(requestSeq)) return
      if (!ownership.ok) {
        markUnknown(ownership.reason)
        return
      }
      resolvedContext.value = {
        projectId: ownership.projectId,
        targetId: ownership.targetId,
        proteinId: ownership.proteinId
      }
      // 资源归属优先于查询串：直接链接带错项目时纠正并提示。
      if (!applyProject(ownership.projectId)) {
        resolvedContext.value = { projectId: '', targetId: '', proteinId: '' }
        markUnknown(t('targets.project.ownerChainIncomplete'))
      }
    } catch (cause) {
      // 上下文反查失败不阻塞口袋表格与残基查看，但归属不能确认时需要清理不可信参数。
      if (requests.isCurrent(requestSeq)) {
        resolvedContext.value = { projectId: '', targetId: '', proteinId: '' }
        markUnknown(resolveTargetErrorMessage(cause, t('targets.project.contextError')))
      }
    } finally {
      if (requests.isCurrent(requestSeq)) {
        contextLoading.value = false
      }
    }
  }

  function buildPocketHandoffQuery(pocket: PocketSummary): Record<string, string> {
    const query: Record<string, string> = {
      structure_id: structureId.value,
      pocket_id: pocket.id
    }
    if (resolvedContext.value.projectId) query.project_id = resolvedContext.value.projectId
    if (resolvedContext.value.targetId) query.target_id = resolvedContext.value.targetId
    if (resolvedContext.value.proteinId) query.protein_id = resolvedContext.value.proteinId
    if (
      pocket.center &&
      Number.isFinite(pocket.center.x) &&
      Number.isFinite(pocket.center.y) &&
      Number.isFinite(pocket.center.z)
    ) {
      query.center_x = String(pocket.center.x)
      query.center_y = String(pocket.center.y)
      query.center_z = String(pocket.center.z)
    }
    return query
  }

  function goToGeneration(pocket: PocketSummary): void {
    void router.push({ name: 'MoleculeGeneration', query: buildPocketHandoffQuery(pocket) })
  }

  function goToScreening(pocket: PocketSummary): void {
    void router.push({ name: 'ScreenConfig', query: buildPocketHandoffQuery(pocket) })
  }

  watch(
    structureId,
    () => {
      const requestSeq = requests.next()
      void load()
      void resolvePocketContext(requestSeq)
    },
    { immediate: true }
  )
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .structure-pockets-page {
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

  .pocket-alert {
    margin-bottom: @spacing-md;
  }

  .pocket-scope {
    margin-bottom: @spacing-lg;

    & + & {
      margin-top: @spacing-lg;
    }
  }

  .pocket-scope__heading {
    margin-bottom: @spacing-sm;

    h2 {
      margin: 0;
      color: @text-primary;
      font-size: @font-size-md;
      font-weight: @font-weight-semibold;
    }

    p {
      margin: @spacing-xs 0 0;
      color: @text-tertiary;
      font-size: @font-size-sm;
      line-height: @line-height-base;
    }
  }

  .pocket-summary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm @spacing-md;
    margin: 0 0 @spacing-sm;
  }

  .pocket-empty {
    padding: @spacing-xxl 0;
  }

  .empty-hint {
    margin: @spacing-sm 0 0;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .pocket-table {
    :deep(.pocket-row) {
      cursor: pointer;
    }

    :deep(.pocket-row--focused > td) {
      background: @accent-color-light;
    }
  }

  .pocket-rank {
    color: @text-tertiary;
    font-family: @font-family-mono;
  }

  .pocket-score {
    font-family: @font-family-mono;
    font-weight: @font-weight-semibold;

    &.tone-strong {
      color: @success-color;
    }

    &.tone-medium {
      color: @warning-color;
    }

    &.tone-weak {
      color: @text-tertiary;
    }
  }

  .pocket-center {
    font-family: @font-family-mono;
    font-size: @font-size-xs;
  }

  .pocket-not-selected {
    color: @text-tertiary;
  }
</style>
