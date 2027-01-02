<template>
  <main class="compounds-candidates-page">
    <router-link :to="`/projects/${projectId}/assets`" class="back-link">
      {{ t('compounds.candidatesPage.backToAssets') }}
    </router-link>
    <ProjectWorkspaceNav :project-id="projectId" />
    <ProjectViewSwitcher :items="candidateViewTabs" active="candidates" />

    <AppPageHeader
      :title="t('compounds.candidatesPage.title')"
      :subtitle="t('compounds.candidatesPage.subtitle')"
    >
      <template #actions>
        <a-space>
          <span
            v-if="selectedIds.length"
            class="candidates-selected-count"
            data-testid="candidates-selected-count"
          >
            {{ t('candidates.compare.selected', { count: selectedIds.length, max: MAX_COMPARE_CANDIDATES }) }}
          </span>
          <a-button
            :loading="loading"
            data-testid="candidates-refresh"
            @click="loadAll"
          >
            {{ t('compounds.actions.refresh') }}
          </a-button>
          <a-button
            type="primary"
            :disabled="selectedIds.length < 2"
            data-testid="candidates-compare-link"
            @click="goCompare"
          >
            {{ t('candidates.compare.goCompare', { count: selectedIds.length }) }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <a-alert
      class="candidates-guide"
      type="info"
      show-icon
      data-testid="candidates-guide"
      :message="t('compounds.candidatesPage.guide')"
    />

    <AppInlineError
      v-if="loadError"
      class="candidates-alert"
      data-testid="candidates-error"
      :title="t('compounds.errors.loadCandidates')"
      :description="t('common.listStates.errorDescription')"
    >
      <a-button size="small" @click="loadAll">{{ t('common.listStates.retry') }}</a-button>
    </AppInlineError>

    <SkeletonList v-if="loading && !hasAnyRecord" :count="5" />

    <AppEmptyState
      v-else-if="!loadError && !hasAnyRecord && !hasActiveFilters"
      :title="t('compounds.empty.candidates')"
      :description="t('compounds.emptyHint.candidates')"
    >
      <router-link :to="`/projects/${projectId}/assets`">
        <a-button>{{ t('compounds.emptyHint.goAssets') }}</a-button>
      </router-link>
      <a-button type="primary" @click="createSetVisible = true">
        {{ t('compounds.actions.createSet') }}
      </a-button>
    </AppEmptyState>

    <template v-else>
      <a-tabs v-model:activeKey="activeTab" class="candidates-tabs" data-testid="candidates-tabs">
        <a-tab-pane
          key="candidates"
          :tab="t('compounds.candidatesPage.tabCandidates', { count: candidateTotal })"
        >
          <section class="candidates-section">
            <div class="candidates-filter-bar" data-testid="candidates-filter-bar">
              <a-input
                v-model:value="candidateKeyword"
                allow-clear
                class="candidates-filter-search"
                :placeholder="t('compounds.candidatesPage.filters.keywordPlaceholder')"
                data-testid="candidates-filter-keyword"
              />
              <a-select
                v-model:value="candidateTypeFilter"
                allow-clear
                class="candidates-filter-select"
                :placeholder="t('compounds.candidatesPage.filters.typePlaceholder')"
                :options="candidateTypeOptions"
                data-testid="candidates-filter-type"
                @change="handleTypeFilterChange"
              />
              <a-select
                v-model:value="candidateSourceFilter"
                allow-clear
                class="candidates-filter-select"
                :placeholder="t('compounds.candidatesPage.filters.sourcePlaceholder')"
                :options="candidateSourceOptions"
                data-testid="candidates-filter-source"
              />
              <a-select
                v-model:value="candidateSort"
                class="candidates-filter-sort"
                :options="candidateSortOptions"
                data-testid="candidates-filter-sort"
              />
              <a-button
                v-if="hasActiveFilters"
                data-testid="candidates-filter-reset"
                @click="resetFilters"
              >
                {{ t('compounds.candidatesPage.filters.reset') }}
              </a-button>
              <span class="candidates-filter-summary" data-testid="candidates-filter-summary">
                {{
                  t('compounds.candidatesPage.filters.filteredCount', {
                    shown: filteredCandidates.length,
                    pageCount: candidates.length,
                    total: candidateTotal
                  })
                }}
              </span>
            </div>

            <a-table
              :scroll="{ x: 'max-content' }"
              :columns="candidateColumns"
              :data-source="filteredCandidates"
              :pagination="false"
              :row-selection="candidateRowSelection"
              :locale="{ emptyText: t('compounds.empty.candidates') }"
              row-key="id"
              size="middle"
              data-testid="candidates-table"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'name'">
                  <div class="candidate-name-cell">
                    <router-link :to="candidateRoute(record.id)">
                      {{ candidateTitle(record) }}
                    </router-link>
                    <span
                      v-if="candidateSmiles(record)"
                      class="candidate-smiles-sub"
                      :title="candidateSmiles(record)"
                    >
                      {{ truncateSmiles(candidateSmiles(record)) }}
                    </span>
                  </div>
                </template>
                <template v-else-if="column.key === 'type'">
                  <a-tag>{{ t(candidateLocationLabel(record)) }}</a-tag>
                </template>
                <template v-else-if="column.key === 'source'">
                  <a-tag :color="sourceTagColor(record.source)">
                    {{ t(`candidates.source.${record.source}`) }}
                  </a-tag>
                </template>
                <template v-else-if="column.key === 'design_score'">
                  {{ record.design_score ?? '-' }}
                </template>
                <template v-else-if="column.key === 'created_at'">
                  {{ formatDateTimeOrDash(record.created_at) }}
                </template>
              </template>
            </a-table>

            <div v-if="candidateTotal > pageSize" class="candidates-pagination">
              <a-pagination
                v-model:current="candidatePage"
                :total="candidateTotal"
                :page-size="pageSize"
                :show-total="(total: number) => t('common.totalItems', { total })"
                @change="loadCandidates"
              />
            </div>
          </section>
        </a-tab-pane>

        <a-tab-pane
          key="sets"
          :tab="t('compounds.candidatesPage.tabCandidateSets', { count: setTotal })"
        >
          <section class="candidates-section">
            <div class="candidates-section-header">
              <a-input
                v-model:value="setKeyword"
                allow-clear
                class="candidates-filter-search"
                :placeholder="t('compounds.candidatesPage.filters.setKeywordPlaceholder')"
                data-testid="candidates-set-search"
              />
              <a-button
                type="primary"
                data-testid="candidates-create-set-open"
                @click="createSetVisible = true"
              >
                {{ t('compounds.actions.createSet') }}
              </a-button>
            </div>

            <a-table
              :scroll="{ x: 'max-content' }"
              :columns="candidateSetColumns"
              :data-source="filteredCandidateSets"
              :pagination="false"
              :locale="{ emptyText: t('compounds.empty.candidateSets') }"
              row-key="id"
              size="middle"
              data-testid="candidates-candidate-set-table"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'name'">
                  <router-link :to="candidateSetRoute(record.id)">
                    {{ record.name }}
                  </router-link>
                </template>
                <template v-else-if="column.key === 'description'">
                  {{ record.description || '-' }}
                </template>
                <template v-else-if="column.key === 'updated_at'">
                  {{ formatDateTimeOrDash(record.updated_at) }}
                </template>
                <template v-else-if="column.key === 'actions'">
                  <a-space v-if="record.item_count > 0" size="small">
                    <router-link
                      :to="candidateSetHandoffPath('/screen', record.id)"
                      data-testid="candidates-set-send-screening"
                    >
                      {{ t('candidates.set.actions.sendScreening') }}
                    </router-link>
                    <router-link
                      :to="candidateSetHandoffPath('/predict', record.id)"
                      data-testid="candidates-set-send-predict"
                    >
                      {{ t('candidates.set.actions.sendPredict') }}
                    </router-link>
                  </a-space>
                  <span v-else>-</span>
                </template>
              </template>
            </a-table>

            <div v-if="setTotal > pageSize" class="candidates-pagination">
              <a-pagination
                v-model:current="setPage"
                :total="setTotal"
                :page-size="pageSize"
                :show-total="(total: number) => t('common.totalItems', { total })"
                @change="loadCandidateSets"
              />
            </div>
          </section>
        </a-tab-pane>
      </a-tabs>
    </template>

    <!-- 新建候选集 -->
    <a-modal
      v-model:open="createSetVisible"
      :title="t('compounds.set.create.title')"
      :ok-text="t('compounds.set.create.submit')"
      :confirm-loading="creatingSet"
      data-testid="candidates-create-set-modal"
      @ok="submitCreateSet"
    >
      <a-form layout="vertical">
        <a-form-item :label="t('compounds.set.create.name')" required>
          <a-input
            v-model:value="createSetName"
            :placeholder="t('compounds.set.create.namePlaceholder')"
          />
        </a-form-item>
        <a-form-item :label="t('compounds.set.create.description')">
          <a-textarea
            v-model:value="createSetDescription"
            :rows="3"
            :placeholder="t('compounds.set.create.descriptionPlaceholder')"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppInlineError from '@/components/common/AppInlineError.vue'
  import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import { createCandidateSet, listCandidateSets, listCandidates } from '@/api/compounds'
  import { candidateLocationLabel, MAX_COMPARE_CANDIDATES } from '@/domain/compounds'
  import { buildProjectCandidateViewTabs } from '@/domain/projects'
  import type { Candidate, CandidateSet, CandidateSource, CandidateType } from '@/types/compounds'
  import {
    clearCompareSelection,
    readCompareSelection,
    writeCompareSelection
  } from './candidate-selection'

  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()

  const projectId = computed(() => String(route.params.projectId || ''))
  const candidateViewTabs = computed(() => buildProjectCandidateViewTabs(projectId.value))
  const pageSize = 20

  const projectQuery = computed(() =>
    projectId.value ? `?project_id=${encodeURIComponent(projectId.value)}` : ''
  )

  function candidateRoute(id: string): string {
    return `/candidates/${encodeURIComponent(id)}${projectQuery.value}`
  }

  function candidateSetRoute(id: string): string {
    return `/candidate-sets/${encodeURIComponent(id)}${projectQuery.value}`
  }

  const loading = ref(false)
  const loadError = ref(false)

  const candidates = ref<Candidate[]>([])
  const candidateTotal = ref(0)
  const candidatePage = ref(1)
  const selectedIds = ref<string[]>(
    readCompareSelection(projectId.value).slice(0, MAX_COMPARE_CANDIDATES)
  )

  const candidateRowSelection = computed(() => ({
    selectedRowKeys: selectedIds.value,
    preserveSelectedRowKeys: true,
    getCheckboxProps: (record: Candidate) => ({
      disabled:
        !selectedIds.value.includes(record.id) &&
        selectedIds.value.length >= MAX_COMPARE_CANDIDATES
    }),
    onChange: (keys: Array<string | number>) => {
      const next = keys.map(String)
      if (next.length > MAX_COMPARE_CANDIDATES) {
        message.warning(t('candidates.compare.limitHint'))
        selectedIds.value = next.slice(0, MAX_COMPARE_CANDIDATES)
      } else {
        selectedIds.value = next
      }
      writeCompareSelection(projectId.value, selectedIds.value)
    }
  }))

  function goCompare(): void {
    if (selectedIds.value.length < 2) return
    writeCompareSelection(projectId.value, selectedIds.value)
    void router.push({
      path: `/projects/${encodeURIComponent(projectId.value)}/candidates/compare`,
      query: { ids: selectedIds.value.join(',') }
    })
  }

  const activeTab = ref<'candidates' | 'sets'>('candidates')
  const candidateKeyword = ref('')
  const candidateTypeFilter = ref<CandidateType | undefined>(undefined)
  const candidateSourceFilter = ref<CandidateSource | undefined>(undefined)
  const candidateSort = ref<'newest' | 'score_asc' | 'score_desc'>('newest')
  const setKeyword = ref('')

  const candidateTypeOptions = computed(() => [
    { value: 'SMALL_MOLECULE', label: t('candidates.type.SMALL_MOLECULE') },
    { value: 'PEPTIDE', label: t('candidates.type.PEPTIDE') }
  ])

  const candidateSourceOptions = computed(() => [
    { value: 'DESIGN', label: t('candidates.source.DESIGN') },
    { value: 'SCREENING', label: t('candidates.source.SCREENING') },
    { value: 'IMPORT', label: t('candidates.source.IMPORT') },
    { value: 'MANUAL', label: t('candidates.source.MANUAL') }
  ])

  const candidateSortOptions = computed(() => [
    { value: 'newest', label: t('compounds.candidatesPage.filters.sortNewest') },
    { value: 'score_asc', label: t('compounds.candidatesPage.filters.sortScoreAsc') },
    { value: 'score_desc', label: t('compounds.candidatesPage.filters.sortScoreDesc') }
  ])

  const hasActiveFilters = computed(() =>
    Boolean(
      candidateKeyword.value.trim() ||
      candidateTypeFilter.value ||
      candidateSourceFilter.value ||
      candidateSort.value !== 'newest' ||
      setKeyword.value.trim()
    )
  )

  function sourceTagColor(source: CandidateSource): string {
    if (source === 'DESIGN') return 'blue'
    if (source === 'SCREENING') return 'cyan'
    if (source === 'IMPORT') return 'default'
    return 'purple'
  }

  function matchesCandidateKeyword(candidate: Candidate, keyword: string): boolean {
    const haystack = [
      candidate.name,
      candidate.code,
      candidate.peptide_sequence,
      candidate.compound?.canonical_smiles,
      candidate.id
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(keyword)
  }

  const SCORE_ATTR_FALLBACK_KEYS = [
    'docking_score',
    'vina_score',
    'minimized_affinity',
    'gen_score'
  ] as const

  function resolveCandidateNumericScore(candidate: Candidate): number | null {
    if (typeof candidate.design_score === 'number' && Number.isFinite(candidate.design_score)) {
      return candidate.design_score
    }
    const attrs = candidate.attrs
    if (!attrs || typeof attrs !== 'object') return null
    for (const key of SCORE_ATTR_FALLBACK_KEYS) {
      const raw = attrs[key]
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw
      if (typeof raw === 'string' && raw.trim() !== '') {
        const parsed = Number(raw)
        if (Number.isFinite(parsed)) return parsed
      }
    }
    return null
  }

  const filteredCandidates = computed(() => {
    const keyword = candidateKeyword.value.trim().toLowerCase()
    const filtered = candidates.value.filter(candidate => {
      if (candidateSourceFilter.value && candidate.source !== candidateSourceFilter.value) {
        return false
      }
      if (keyword && !matchesCandidateKeyword(candidate, keyword)) {
        return false
      }
      return true
    })

    if (candidateSort.value === 'newest') {
      return filtered
    }
    const direction = candidateSort.value === 'score_asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      const aVal = resolveCandidateNumericScore(a)
      const bVal = resolveCandidateNumericScore(b)
      if (aVal === null && bVal === null) return 0
      if (aVal === null) return 1
      if (bVal === null) return -1
      return (aVal - bVal) * direction
    })
  })

  const filteredCandidateSets = computed(() => {
    const keyword = setKeyword.value.trim().toLowerCase()
    if (!keyword) return candidateSets.value
    return candidateSets.value.filter(set =>
      `${set.name} ${set.description ?? ''} ${set.source_task_id ?? ''}`.toLowerCase().includes(keyword)
    )
  })

  function handleTypeFilterChange(): void {
    candidatePage.value = 1
    void loadCandidates()
  }

  function resetFilters(): void {
    const hadTypeFilter = Boolean(candidateTypeFilter.value)
    candidateKeyword.value = ''
    candidateTypeFilter.value = undefined
    candidateSourceFilter.value = undefined
    candidateSort.value = 'newest'
    setKeyword.value = ''
    if (hadTypeFilter) {
      candidatePage.value = 1
      void loadCandidates()
    }
  }

  const candidateSets = ref<CandidateSet[]>([])
  const setTotal = ref(0)
  const setPage = ref(1)

  const hasAnyRecord = computed(
    () => candidates.value.length > 0 || candidateSets.value.length > 0
  )

  const candidateColumns = computed(() => [
    { title: t('candidates.fields.name'), key: 'name', width: 220 },
    { title: t('candidates.fields.type'), key: 'type', width: 120 },
    { title: t('candidates.fields.source'), key: 'source', width: 120 },
    { title: t('candidates.fields.designScore'), key: 'design_score', width: 120 },
    { title: t('candidates.fields.createdAt'), key: 'created_at', width: 160 }
  ])

  const candidateSetColumns = computed(() => [
    { title: t('compounds.set.columns.name'), key: 'name', width: 220 },
    { title: t('compounds.set.columns.description'), key: 'description' },
    { title: t('compounds.set.columns.itemCount'), dataIndex: 'item_count', key: 'item_count', width: 100 },
    { title: t('compounds.set.columns.version'), dataIndex: 'version', key: 'version', width: 90 },
    { title: t('compounds.set.columns.updatedAt'), key: 'updated_at', width: 160 },
    { title: t('common.actions'), key: 'actions', width: 190 }
  ])

  function candidateSetHandoffPath(basePath: '/screen' | '/predict', setId: string): string {
    const params = new URLSearchParams({
      project_id: projectId.value,
      candidate_set_id: setId
    })
    return `${basePath}?${params.toString()}`
  }

  const createSetVisible = ref(false)
  const creatingSet = ref(false)
  const createSetName = ref('')
  const createSetDescription = ref('')

  function candidateSmiles(candidate: Candidate): string {
    const raw =
      candidate.compound?.canonical_smiles ??
      (typeof candidate.attrs?.smiles === 'string' ? candidate.attrs.smiles : '')
    return raw.trim()
  }

  function truncateSmiles(smiles: string): string {
    return smiles.length > 36 ? `${smiles.slice(0, 36)}…` : smiles
  }

  function candidateTitle(candidate: Candidate): string {
    if (candidate.name) return candidate.name
    if (candidate.code) return candidate.code
    if (candidate.peptide_sequence) return candidate.peptide_sequence
    const moleculeId = candidate.attrs?.molecule_id
    if (typeof moleculeId === 'string' && moleculeId.trim()) return moleculeId.trim()
    const molIndex = candidate.attrs?.mol_index
    if (typeof molIndex === 'number' || (typeof molIndex === 'string' && molIndex.trim())) {
      return `分子 #${molIndex}`
    }
    const smiles = candidateSmiles(candidate)
    if (smiles) return truncateSmiles(smiles)
    return candidate.id.slice(0, 8)
  }

  function optionalText(value: string): string | undefined {
    const trimmed = value.trim()
    return trimmed ? trimmed : undefined
  }

  async function loadCandidates(): Promise<void> {
    if (!projectId.value) return
    const response = await listCandidates(projectId.value, {
      page: candidatePage.value,
      page_size: pageSize,
      ...(candidateTypeFilter.value ? { candidate_type: candidateTypeFilter.value } : {})
    })
    candidates.value = response.data.items
    candidateTotal.value = response.data.total
  }

  async function loadCandidateSets(): Promise<void> {
    if (!projectId.value) return
    const response = await listCandidateSets(projectId.value, {
      page: setPage.value,
      page_size: pageSize
    })
    candidateSets.value = response.data.items
    setTotal.value = response.data.total
  }

  async function loadAll(): Promise<void> {
    if (!projectId.value) return
    loading.value = true
    loadError.value = false
    const settled = await Promise.allSettled([loadCandidates(), loadCandidateSets()])
    loadError.value = settled.some(result => result.status === 'rejected')
    loading.value = false
  }

  async function submitCreateSet(): Promise<void> {
    const name = createSetName.value.trim()
    if (!name) {
      message.warning(t('compounds.set.create.name'))
      return
    }

    creatingSet.value = true
    try {
      const description = optionalText(createSetDescription.value)
      await createCandidateSet(projectId.value, {
        name,
        ...(description ? { description } : {})
      })
      message.success(t('compounds.set.create.success'))
      createSetVisible.value = false
      createSetName.value = ''
      createSetDescription.value = ''
      setPage.value = 1
      await loadCandidateSets()
    } catch {
      message.error(t('common.error'))
    } finally {
      creatingSet.value = false
    }
  }

  watch(
    projectId,
    (next, previous) => {
      if (previous && previous !== next) clearCompareSelection(previous)
      selectedIds.value = readCompareSelection(next).slice(0, MAX_COMPARE_CANDIDATES)
      candidatePage.value = 1
      setPage.value = 1
      void loadAll()
    }
  )

  onMounted(() => {
    void loadAll()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .compounds-candidates-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .candidates-guide {
    margin-bottom: @spacing-md;
  }

  .candidates-alert {
    margin-bottom: @spacing-lg;
  }

  .candidates-tabs {
    margin-top: @spacing-sm;
  }

  .candidates-filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: @spacing-sm;
    margin-bottom: @spacing-md;
  }

  .candidates-filter-search {
    width: 260px;
    max-width: 100%;
  }

  .candidates-filter-select {
    width: 150px;
  }

  .candidates-filter-sort {
    width: 180px;
  }

  .candidates-filter-summary {
    margin-left: auto;
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .candidates-selected-count {
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .candidates-section {
    margin-bottom: @spacing-xxl;
  }

  .candidates-section-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-md;
    margin-bottom: @spacing-md;
  }

  .candidates-section-title {
    margin: 0 0 @spacing-md;
    font-size: @font-size-lg;
  }

  .candidate-name-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .candidate-smiles-sub {
    color: @text-tertiary;
    font-family: monospace;
    font-size: @font-size-xs;
    max-width: 300px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .candidates-pagination {
    display: flex;
    justify-content: flex-end;
    margin-top: @spacing-md;
  }
</style>
