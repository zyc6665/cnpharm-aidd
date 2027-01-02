<template>
  <main class="candidate-set-page">
    <ProjectWorkspaceNav
      v-if="candidateSet?.project_id"
      :project-id="candidateSet.project_id"
    />
    <AppBackLink
      v-if="candidateSet?.project_id"
      :fallback="`/projects/${candidateSet.project_id}/candidates`"
      test-id="set-back-assets"
      :parent-label="t('projectNav.candidates')"
    />

    <AppPageHeader :title="setTitle" :subtitle="t('candidates.set.subtitle')">
      <template #actions>
        <a-space wrap>
          <router-link
            v-if="screeningHandoffLocation"
            :to="screeningHandoffLocation"
            data-testid="set-send-screening"
          >
            <a-button type="primary">
              {{ t('candidates.set.actions.sendScreening') }}
            </a-button>
          </router-link>
          <router-link
            v-if="predictHandoffLocation"
            :to="predictHandoffLocation"
            data-testid="set-send-predict"
          >
            <a-button>
              {{ t('candidates.set.actions.sendPredict') }}
            </a-button>
          </router-link>
          <a-button :loading="loading" data-testid="set-refresh" @click="refreshAll">
            {{ t('candidates.set.actions.refreshing') }}
          </a-button>
          <a-button data-testid="set-edit-open" @click="openEditModal">
            {{ t('common.edit') }}
          </a-button>
          <a-button
            :loading="exporting"
            data-testid="set-export"
            @click="handleExport"
          >
            {{ t('candidates.set.actions.export') }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <a-alert
      v-if="conflictVersion !== null"
      class="set-alert"
      type="warning"
      show-icon
      data-testid="set-conflict"
      :message="t('candidates.set.conflictTitle')"
      :description="t('candidates.set.conflictDescription', { version: conflictVersion })"
    >
      <template #action>
        <a-button size="small" data-testid="set-conflict-refresh" @click="refreshAll">
          {{ t('candidates.set.conflictRefresh') }}
        </a-button>
      </template>
    </a-alert>

    <a-alert
      v-if="loadError"
      class="set-alert"
      type="error"
      show-icon
      data-testid="set-error"
      :message="t('candidates.set.errors.load')"
    >
      <template #action>
        <a-button size="small" @click="refreshAll">{{ t('common.refresh') }}</a-button>
      </template>
    </a-alert>

    <SkeletonDetail v-if="loading && !candidateSet" />

    <template v-else-if="candidateSet">
      <a-descriptions
        bordered
        :column="2"
        size="small"
        class="set-info"
        data-testid="set-info"
      >
        <a-descriptions-item :label="t('compounds.set.columns.name')">
          {{ candidateSet.name }}
        </a-descriptions-item>
        <a-descriptions-item :label="t('candidates.set.version')">
          <span data-testid="set-version">v{{ candidateSet.version }}</span>
        </a-descriptions-item>
        <a-descriptions-item :label="t('candidates.set.itemCount')">
          {{ candidateSet.item_count }}
        </a-descriptions-item>
        <a-descriptions-item :label="t('candidates.set.sourceTask')">
          <router-link
            v-if="candidateSet.source_task_id"
            :to="
              candidateSet.project_id
                ? `/projects/${encodeURIComponent(candidateSet.project_id)}/tasks/${encodeURIComponent(candidateSet.source_task_id)}`
                : `/tasks/${encodeURIComponent(candidateSet.source_task_id)}`
            "
          >
            {{ candidateSet.source_task_id }}
          </router-link>
          <span v-else>-</span>
        </a-descriptions-item>
        <a-descriptions-item :label="t('candidates.set.description')" :span="2">
          {{ candidateSet.description || '-' }}
        </a-descriptions-item>
      </a-descriptions>

      <section class="set-section">
        <div class="set-toolbar">
          <h3 class="section-title">{{ t('candidates.set.membersTitle') }}</h3>
          <a-space wrap>
            <span v-if="selectedItemIds.length" class="set-selected-count" data-testid="set-selected-count">
              {{ t('candidates.set.decision.selectedCount', { count: selectedItemIds.length }) }}
            </span>
            <router-link
              v-if="compareSelectedLocation"
              :to="compareSelectedLocation"
              data-testid="set-compare-selected"
            >
              <a-button>
                {{ t('candidates.compare.goCompare', { count: compareSelectedCandidateIds.length }) }}
              </a-button>
            </router-link>
            <a-button
              :disabled="selectedItemIds.length === 0"
              data-testid="set-decision-open"
              @click="openDecisionModal"
            >
              {{ t('candidates.set.decision.open') }}
            </a-button>
            <a-button
              type="primary"
              data-testid="set-add-open"
              @click="openAddModal"
            >
              {{ t('candidates.set.actions.addItems') }}
            </a-button>
          </a-space>
        </div>

        <a-alert
          v-if="itemsError"
          class="set-alert"
          type="error"
          show-icon
          data-testid="set-items-error"
          :message="t('candidates.set.errors.loadItems')"
        />

        <a-alert
          v-else-if="items.length === 0 && candidateSet?.project_id"
          class="set-alert"
          type="info"
          show-icon
          message="候选集通常在虚拟筛选 / 分子生成的结果页中按打分筛选后一键保存；也可点右侧「添加成员」补充已有候选物。"
        >
          <template #action>
            <router-link :to="`/projects/${candidateSet.project_id}/results`">
              去结果中心挑选 →
            </router-link>
          </template>
        </a-alert>

        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="itemColumns"
          :data-source="items"
          :pagination="false"
          :row-selection="itemRowSelection"
          :locale="{ emptyText: t('candidates.set.empty') }"
          row-key="id"
          size="middle"
          data-testid="set-item-table"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'ordinal'">
              {{ typeof record.ordinal === 'number' ? record.ordinal + 1 : '-' }}
            </template>
            <template v-else-if="column.key === 'name'">
              <div v-if="record.candidate" class="candidate-name-cell">
                <router-link :to="candidateRoute(record.candidate.id)">
                  {{ candidateTitle(record.candidate) }}
                </router-link>
                <span
                  v-if="candidateSmiles(record.candidate)"
                  class="candidate-smiles-sub"
                  :title="candidateSmiles(record.candidate)"
                >
                  {{ truncateSmiles(candidateSmiles(record.candidate)) }}
                </span>
              </div>
              <span v-else>{{ record.candidate_id }}</span>
            </template>
            <template v-else-if="column.key === 'type'">
              <a-tag>{{ t(candidateLocationLabel(record)) }}</a-tag>
            </template>
            <template v-else-if="column.key === 'design_score'">
              {{ record.candidate?.design_score ?? '-' }}
            </template>
            <template v-else-if="column.key === 'snapshot_score'">
              {{ record.snapshot_score ?? '-' }}
            </template>
            <template v-else-if="column.key === 'actions'">
              <a-popconfirm
                :title="t('candidates.set.removeConfirm')"
                :ok-text="t('common.confirm')"
                :cancel-text="t('common.cancel')"
                placement="topRight"
                @confirm="handleRemove(record.id)"
              >
                <a-button
                  size="small"
                  data-testid="set-remove-item"
                >
                  {{ t('candidates.set.actions.removeItem') }}
                </a-button>
              </a-popconfirm>
            </template>
          </template>
        </a-table>

        <div v-if="itemTotal > itemPageSize" class="set-pagination">
          <a-pagination
            v-model:current="itemPage"
            :total="itemTotal"
            :page-size="itemPageSize"
            :show-total="(total: number) => t('common.totalItems', { total })"
            @change="loadItems"
          />
        </div>
      </section>
    </template>

    <p v-else class="section-empty" data-testid="set-not-found">
      {{ t('candidates.set.errors.load') }}
    </p>

    <a-modal
      v-model:open="editVisible"
      :title="t('candidates.set.editTitle')"
      :ok-text="t('common.save')"
      :confirm-loading="saving"
      data-testid="set-edit-modal"
      @ok="handleSave"
    >
      <a-form layout="vertical">
        <a-form-item :label="t('compounds.set.columns.name')" required>
          <a-input v-model:value="editName" data-testid="set-edit-name" />
        </a-form-item>
        <a-form-item :label="t('candidates.set.description')">
          <a-textarea v-model:value="editDescription" :rows="3" />
        </a-form-item>
      </a-form>
      <p class="edit-version">
        {{ t('candidates.set.version') }}: v{{ candidateSet?.version ?? '-' }}
      </p>
    </a-modal>

    <a-modal
      v-model:open="addVisible"
      :title="t('candidates.set.addTitle')"
      :ok-text="t('candidates.set.addSubmit')"
      :confirm-loading="adding"
      data-testid="set-add-modal"
      @ok="handleAdd"
    >
      <a-select
        v-model:value="selectedCandidateIds"
        mode="multiple"
        class="add-select"
        :placeholder="t('candidates.set.addPlaceholder')"
        :loading="candidateOptionsLoading"
        :options="candidateOptions"
        data-testid="set-add-select"
      />
      <p v-if="candidateOptionsError" class="add-error">
        {{ t('candidates.set.errors.loadCandidates') }}
      </p>
    </a-modal>

    <a-modal
      v-model:open="decisionVisible"
      :title="t('candidates.set.decision.title')"
      :ok-text="t('candidates.set.decision.submit')"
      :confirm-loading="submittingDecision"
      data-testid="set-decision-modal"
      @ok="submitQuickDecision"
    >
      <p class="decision-hint">{{ t('candidates.set.decision.hint') }}</p>
      <a-form layout="vertical">
        <a-form-item :label="t('candidates.set.decision.point')">
          <a-select
            v-model:value="decisionPoint"
            :options="decisionPointOptions"
            data-testid="set-decision-point"
          />
        </a-form-item>
        <a-form-item :label="t('candidates.set.decision.verdict')">
          <div class="decision-bulk-actions">
            <a-button size="small" data-testid="set-decision-promote-all" @click="setAllVerdicts('promote')">
              {{ t('candidates.set.decision.promoteAll') }}
            </a-button>
            <a-button size="small" data-testid="set-decision-exclude-all" @click="setAllVerdicts('exclude')">
              {{ t('candidates.set.decision.excludeAll') }}
            </a-button>
          </div>
          <div class="decision-member-list">
            <div v-for="item in selectedSetItems" :key="item.id" class="decision-member-row">
              <span class="decision-member-name">
                {{ item.candidate ? candidateTitle(item.candidate) : item.candidate_id }}
              </span>
              <a-radio-group
                v-model:value="verdictByCandidateId[item.candidate_id]"
                size="small"
                button-style="solid"
              >
                <a-radio-button value="promote">{{ t('candidates.set.decision.promote') }}</a-radio-button>
                <a-radio-button value="exclude">{{ t('candidates.set.decision.exclude') }}</a-radio-button>
              </a-radio-group>
            </div>
          </div>
        </a-form-item>
        <a-form-item :label="t('candidates.set.decision.reason')" required>
          <a-textarea
            v-model:value="decisionReason"
            :rows="3"
            :placeholder="t('candidates.set.decision.reasonPlaceholder')"
            data-testid="set-decision-reason"
          />
        </a-form-item>
      </a-form>
      <div v-if="lastDecisionSaved && candidateSet?.project_id" class="decision-saved-link">
        <router-link :to="`/projects/${candidateSet.project_id}/decisions`">
          {{ t('candidates.set.decision.viewDecisions') }}
        </router-link>
      </div>
    </a-modal>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import { isAxiosError } from 'axios'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import SkeletonDetail from '@/components/common/SkeletonDetail.vue'
  import {
    addCandidateSetItems,
    exportCandidateSet,
    getCandidateSet,
    listCandidateSetItems,
    listCandidates,
    removeCandidateSetItem,
    updateCandidateSet
  } from '@/api/compounds'
  import { createProjectDecision } from '@/api/decisions'
  import { buildErrorDisplayMessage } from '@/api/request'
  import type { ApiError } from '@/types/api'
  import { candidateLocationLabel } from '@/domain/compounds'
  import { DECISION_POINT_OPTIONS } from '@/domain/decisions'
  import type { DecisionPoint } from '@/types/decisions'
  import type { Candidate, CandidateSet as CandidateSetModel, CandidateSetItem } from '@/types/compounds'
  import AppBackLink from '@/components/common/AppBackLink.vue'

  interface SelectOption {
    label: string
    value: string
  }

  const route = useRoute()
  const { t } = useI18n()

  const setId = computed(() => String(route.params.setId || ''))

  const loading = ref(false)
  const loadError = ref(false)
  const itemsError = ref(false)
  const candidateSet = ref<CandidateSetModel | null>(null)
  const items = ref<CandidateSetItem[]>([])
  const itemTotal = ref(0)
  const itemPage = ref(1)
  const itemPageSize = 50

  const exporting = ref(false)
  const conflictVersion = ref<number | null>(null)

  const addVisible = ref(false)
  const adding = ref(false)
  const selectedCandidateIds = ref<string[]>([])
  const candidateOptions = ref<SelectOption[]>([])
  const candidateOptionsLoading = ref(false)
  const candidateOptionsError = ref(false)

  const editVisible = ref(false)
  const saving = ref(false)
  const editName = ref('')
  const editDescription = ref('')

  const selectedItemIds = ref<string[]>([])
  const decisionVisible = ref(false)
  const submittingDecision = ref(false)
  const decisionPoint = ref<DecisionPoint>('DP3')
  const decisionReason = ref('')
  const verdictByCandidateId = ref<Record<string, 'promote' | 'exclude'>>({})
  const lastDecisionSaved = ref(false)

  const decisionPointOptions = computed(() =>
    DECISION_POINT_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))
  )

  const selectedSetItems = computed(() =>
    items.value.filter(item => selectedItemIds.value.includes(item.id))
  )

  const screeningHandoffLocation = computed(() => {
    const set = candidateSet.value
    if (!set?.project_id || set.item_count <= 0) return ''
    const params = new URLSearchParams({
      project_id: set.project_id,
      candidate_set_id: set.id
    })
    return `/screen?${params.toString()}`
  })

  const predictHandoffLocation = computed(() => {
    const set = candidateSet.value
    if (!set?.project_id || set.item_count <= 0) return ''
    const params = new URLSearchParams({
      project_id: set.project_id,
      candidate_set_id: set.id
    })
    return `/predict?${params.toString()}`
  })

  const compareSelectedCandidateIds = computed(() =>
    Array.from(
      new Set(
        selectedSetItems.value
          .map(item => item.candidate_id)
          .filter((id): id is string => Boolean(id))
      )
    ).slice(0, 6)
  )

  const compareSelectedLocation = computed(() => {
    const projectId = candidateSet.value?.project_id
    if (!projectId || compareSelectedCandidateIds.value.length < 2) return ''
    const params = new URLSearchParams({
      ids: compareSelectedCandidateIds.value.join(',')
    })
    return `/projects/${encodeURIComponent(projectId)}/candidates/compare?${params.toString()}`
  })

  const itemRowSelection = computed(() => ({
    selectedRowKeys: selectedItemIds.value,
    onChange: (keys: Array<string | number>) => {
      selectedItemIds.value = keys.map(String)
    }
  }))

  function openDecisionModal(): void {
    if (selectedSetItems.value.length === 0) {
      message.warning(t('candidates.set.decision.noSelection'))
      return
    }
    const nextVerdicts: Record<string, 'promote' | 'exclude'> = {}
    for (const item of selectedSetItems.value) {
      nextVerdicts[item.candidate_id] = 'promote'
    }
    verdictByCandidateId.value = nextVerdicts
    decisionReason.value = ''
    lastDecisionSaved.value = false
    decisionVisible.value = true
  }

  function setAllVerdicts(verdict: 'promote' | 'exclude'): void {
    const next: Record<string, 'promote' | 'exclude'> = {}
    for (const item of selectedSetItems.value) {
      next[item.candidate_id] = verdict
    }
    verdictByCandidateId.value = next
  }

  async function submitQuickDecision(): Promise<void> {
    const current = candidateSet.value
    if (!current || !current.project_id) return
    if (selectedSetItems.value.length === 0) {
      message.warning(t('candidates.set.decision.noSelection'))
      return
    }
    const reason = decisionReason.value.trim()
    if (!reason) {
      message.warning(t('candidates.set.decision.reasonRequired'))
      return
    }

    const selectedIds: string[] = []
    const excludedIds: string[] = []
    const snapshot = selectedSetItems.value.map(item => {
      const verdict = verdictByCandidateId.value[item.candidate_id] ?? 'promote'
      if (verdict === 'exclude') {
        excludedIds.push(item.candidate_id)
      } else {
        selectedIds.push(item.candidate_id)
      }
      const rawScore = item.snapshot_score ?? item.candidate?.design_score ?? null
      const rank =
        typeof item.ordinal === 'number' && Number.isFinite(item.ordinal) && item.ordinal >= 0
          ? item.ordinal + 1
          : null
      return {
        candidate_id: item.candidate_id,
        score: typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null,
        rank
      }
    })

    submittingDecision.value = true
    try {
      const pointOption = DECISION_POINT_OPTIONS.find(option => option.value === decisionPoint.value)
      await createProjectDecision(current.project_id, {
        decision_point: decisionPoint.value,
        subject_type: 'CANDIDATE_SET',
        subject_id: current.id,
        selected_ids: selectedIds,
        excluded_ids: excludedIds,
        basis_task_ids: current.source_task_id ? [current.source_task_id] : [],
        basis_metrics: {
          set_version: current.version,
          set_name: current.name,
          ...(pointOption ? { decision_point_label: t(pointOption.labelKey) } : {})
        },
        reason,
        snapshot
      })
      message.success(
        t('candidates.set.decision.success', {
          selected: selectedIds.length,
          excluded: excludedIds.length
        })
      )
      lastDecisionSaved.value = true
      selectedItemIds.value = []
      decisionVisible.value = false
      await loadItems()
    } catch (error) {
      message.error(
        isAxiosError<ApiError>(error)
          ? buildErrorDisplayMessage(error)
          : t('candidates.set.decision.failed')
      )
    } finally {
      submittingDecision.value = false
    }
  }

  const setTitle = computed(() => candidateSet.value?.name || t('candidates.set.title'))

  const itemColumns = computed(() => [
    { title: t('candidates.set.columns.ordinal'), key: 'ordinal', width: 80 },
    { title: t('candidates.set.columns.name'), key: 'name', width: 220 },
    { title: t('candidates.set.columns.type'), key: 'type', width: 120 },
    { title: t('candidates.set.columns.designScore'), key: 'design_score', width: 120 },
    { title: t('candidates.set.columns.snapshotScore'), key: 'snapshot_score', width: 120 },
    { title: t('common.actions'), key: 'actions', width: 100 }
  ])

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

  /** 候选物详情页需要所属项目与来源候选集上下文，便于展示来源与同组上下条切换。 */
  function candidateRoute(candidateId: string): string {
    const projectId = candidateSet.value?.project_id
    const params = new URLSearchParams()
    if (projectId) params.set('project_id', projectId)
    if (setId.value) params.set('set_id', setId.value)
    const setName = candidateSet.value?.name?.trim()
    if (setName) params.set('set_name', setName)
    const base = `/candidates/${encodeURIComponent(candidateId)}`
    const query = params.toString()
    return query ? `${base}?${query}` : base
  }

  function readCurrentVersion(error: unknown): number | null {
    if (!isAxiosError(error) || error.response?.status !== 409) {
      return null
    }
    const detail = error.response.data as { detail?: { currentVersion?: number } } | undefined
    const version = detail?.detail?.currentVersion
    return typeof version === 'number' ? version : null
  }

  async function loadSet(): Promise<void> {
    if (!setId.value) return
    loadError.value = false
    try {
      const response = await getCandidateSet(setId.value)
      candidateSet.value = response.data
    } catch {
      loadError.value = true
      candidateSet.value = null
    }
  }

  async function loadItems(): Promise<void> {
    if (!setId.value) return
    itemsError.value = false
    try {
      const response = await listCandidateSetItems(setId.value, {
        page: itemPage.value,
        page_size: itemPageSize
      })
      items.value = response.data.items
      itemTotal.value = response.data.total
    } catch {
      itemsError.value = true
      items.value = []
      itemTotal.value = 0
    }
  }

  async function refreshAll(): Promise<void> {
    if (!setId.value) return
    loading.value = true
    conflictVersion.value = null
    const settled = await Promise.allSettled([loadSet(), loadItems()])
    loadError.value = settled[0]?.status === 'rejected'
    loading.value = false
  }

  async function loadCandidateOptions(): Promise<void> {
    const projectId = candidateSet.value?.project_id
    if (!projectId) return

    candidateOptionsLoading.value = true
    candidateOptionsError.value = false
    try {
      const response = await listCandidates(projectId, { page: 1, page_size: 200 })
      candidateOptions.value = response.data.items.map(candidate => ({
        label: candidateTitle(candidate),
        value: candidate.id
      }))
    } catch {
      candidateOptionsError.value = true
      candidateOptions.value = []
    } finally {
      candidateOptionsLoading.value = false
    }
  }

  function openAddModal(): void {
    addVisible.value = true
    selectedCandidateIds.value = []
    void loadCandidateOptions()
  }

  function openEditModal(): void {
    editName.value = candidateSet.value?.name ?? ''
    editDescription.value = candidateSet.value?.description ?? ''
    editVisible.value = true
  }

  async function handleSave(): Promise<void> {
    const current = candidateSet.value
    if (!current) return

    const name = editName.value.trim()
    if (!name) {
      return
    }

    saving.value = true
    try {
      await updateCandidateSet(setId.value, {
        name,
        description: editDescription.value.trim(),
        version: current.version,
        expected_version: current.version
      })
      message.success(t('common.success'))
      editVisible.value = false
      await refreshAll()
    } catch (error) {
      const version = readCurrentVersion(error)
      if (version !== null) {
        conflictVersion.value = version
        editVisible.value = false
      } else {
        message.error(t('common.error'))
      }
    } finally {
      saving.value = false
    }
  }

  async function handleAdd(): Promise<void> {
    if (selectedCandidateIds.value.length === 0) {
      return
    }

    adding.value = true
    try {
      const response = await addCandidateSetItems(setId.value, {
        candidate_ids: selectedCandidateIds.value
      })
      message.success(t('candidates.set.addSuccess', { count: response.data.inserted }))
      addVisible.value = false
      selectedCandidateIds.value = []
      await refreshAll()
    } catch (error) {
      const version = readCurrentVersion(error)
      if (version !== null) {
        conflictVersion.value = version
        addVisible.value = false
      } else {
        message.error(t('common.error'))
      }
    } finally {
      adding.value = false
    }
  }

  async function handleRemove(itemId: string): Promise<void> {
    try {
      await removeCandidateSetItem(setId.value, itemId)
      message.success(t('candidates.set.removeSuccess'))
      await refreshAll()
    } catch (error) {
      const version = readCurrentVersion(error)
      if (version !== null) {
        conflictVersion.value = version
      } else {
        message.error(t('common.error'))
      }
    }
  }

  async function triggerBlobDownload(content: string, filename: string): Promise<void> {
    const { saveBlobAsFile } = await import('@/utils/protected-file-access')
    await saveBlobAsFile(content, filename, 'text/csv;charset=utf-8')
  }

  async function handleExport(): Promise<void> {
    if (!candidateSet.value) return

    exporting.value = true
    try {
      const response = await exportCandidateSet(setId.value)
      const payload = response.data
      if (payload.content) {
        triggerBlobDownload(payload.content, `${candidateSet.value.name}.csv`)
      } else if (payload.download_url) {
        const { triggerProtectedFileDownload } = await import('@/utils/protected-file-access')
        await triggerProtectedFileDownload({
          url: payload.download_url,
          filename: `${candidateSet.value.name}.csv`
        })
      }
      message.success(t('candidates.set.exportSuccess'))
    } catch {
      message.error(t('candidates.set.errors.export'))
    } finally {
      exporting.value = false
    }
  }

  onMounted(() => {
    void refreshAll()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .candidate-set-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .set-alert {
    margin-bottom: @spacing-md;
  }

  .set-info {
    margin-bottom: @spacing-xl;
  }

  .set-section {
    margin-top: @spacing-xl;
  }

  .set-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: @spacing-md;
  }

  .section-title {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-lg;
  }

  .set-pagination {
    display: flex;
    justify-content: flex-end;
    margin-top: @spacing-md;
  }

  .section-empty {
    padding: @spacing-lg;
    color: @text-tertiary;
    text-align: center;
    background: @bg-surface;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
  }

  .add-select {
    width: 100%;
  }

  .add-error {
    margin-top: @spacing-sm;
    color: @error-color;
    font-size: @font-size-xs;
  }

  .set-selected-count {
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .decision-hint {
    margin: 0 0 @spacing-md;
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .decision-bulk-actions {
    display: flex;
    gap: @spacing-sm;
    margin-bottom: @spacing-sm;
  }

  .decision-member-list {
    display: flex;
    flex-direction: column;
    gap: @spacing-xs;
    max-height: 220px;
    overflow-y: auto;
    padding: @spacing-xs;
    border: 1px solid @border-color;
    border-radius: @border-radius-sm;
  }

  .decision-member-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
  }

  .decision-member-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .decision-saved-link {
    margin-top: @spacing-sm;
    text-align: right;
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
</style>
