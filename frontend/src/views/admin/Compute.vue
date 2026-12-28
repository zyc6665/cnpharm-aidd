<template>
  <div class="admin-compute">
    <AppPageHeader :title="t('admin.compute.title')" :subtitle="t('admin.compute.subtitle')">
      <template #actions>
        <a-button @click="refreshComputeData" :loading="loading">
          <ReloadOutlined /> {{ t('common.refresh') }}
        </a-button>
      </template>
    </AppPageHeader>

    <SkeletonList v-if="computeState === 'loading'" :count="4" />

    <AppInlineError
      v-else-if="computeState === 'error'"
      class="compute-empty"
      data-testid="compute-error"
      :title="t('admin.compute.loadError')"
      :description="t('admin.compute.errorHint')"
      :detail="errorDetail"
    >
      <a-button size="small" @click="refreshComputeData">
        {{ t('common.listStates.retry') }}
      </a-button>
    </AppInlineError>

    <AppEmptyState
      v-else-if="computeState === 'unconfigured'"
      data-testid="compute-unconfigured"
      :title="t('admin.compute.unconfiguredTitle')"
      :description="t('admin.compute.unconfiguredHint')"
    >
      <a-button @click="refreshComputeData">{{ t('common.listStates.retry') }}</a-button>
    </AppEmptyState>

    <template v-else>
      <a-alert
        v-if="computeState === 'idle'"
        class="compute-empty"
        data-testid="compute-idle"
        type="success"
        show-icon
        :message="t('admin.compute.idleTitle')"
        :description="t('admin.compute.idleHint')"
      />

      <template v-if="k8s?.configured">
      <a-row :gutter="[16, 16]" class="compute-stats" align="stretch">
        <a-col :xs="24" :sm="12" :xl="6">
          <a-card class="compute-stat-card" :loading="k8sLoading">
            <a-statistic :title="t('admin.compute.k8s.totalGpu')" :value="k8s.gpuCapacity" />
          </a-card>
        </a-col>
        <a-col :xs="24" :sm="12" :xl="6">
          <a-card class="compute-stat-card" :loading="k8sLoading">
            <a-statistic :title="t('admin.compute.k8s.allocatableGpu')" :value="k8s.gpuAllocatable" />
          </a-card>
        </a-col>
        <a-col :xs="24" :sm="12" :xl="6">
          <a-card class="compute-stat-card" :loading="k8sLoading">
            <a-statistic :title="t('admin.compute.k8s.allocatedGpu')" :value="k8s.gpuAllocated" />
          </a-card>
        </a-col>
        <a-col :xs="24" :sm="12" :xl="6">
          <a-card class="compute-stat-card" :loading="k8sLoading">
            <a-statistic
              :title="t('admin.compute.k8s.runningPods')"
              :value="k8s.runningPods ?? 0"
            />
          </a-card>
        </a-col>
      </a-row>

      <a-card
        v-if="vendorEntries.length > 0"
        :title="t('admin.compute.byVendor')"
        class="compute-vendor-card"
      >
        <div class="compute-vendor-grid">
          <div v-for="[vendor, count] in vendorEntries" :key="vendor" class="compute-vendor-item">
            <span class="compute-vendor-item__name">{{ vendor }}</span>
            <strong class="compute-vendor-item__count">{{ count }}</strong>
            <span class="compute-vendor-item__unit">{{ t('admin.compute.vendorUnit') }}</span>
          </div>
        </div>
      </a-card>

      <a-collapse class="compute-technical" :bordered="false">
        <a-collapse-panel key="k8s-technical" :header="t('admin.compute.technicalDetails')">
          <p class="compute-technical__hint">{{ t('admin.compute.technicalHint') }}</p>
      <a-card :title="t('admin.compute.k8s.nodes')" class="compute-state-card">
        <a-table
          :columns="k8sNodeColumns"
          :data-source="k8s.nodes"
          :pagination="false"
          row-key="name"
          size="middle"
          :scroll="{ x: 'max-content' }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'ready'">
              <a-tag :color="record.ready ? 'success' : 'error'">
                {{ record.ready ? t('admin.compute.k8s.ready') : t('admin.compute.k8s.notReady') }}
              </a-tag>
            </template>
            <template v-else-if="column.key === 'roles'">
              {{ (record.roles || []).join(', ') }}
            </template>
            <template v-else-if="column.key === 'gpu'">
              {{ record.gpuAllocatable }} / {{ record.gpuCapacity }}
            </template>
            <template v-else-if="column.key === 'kubeletVersion'">
              {{ record.kubeletVersion || '-' }}
            </template>
          </template>
        </a-table>
      </a-card>

      <a-card :title="t('admin.compute.k8s.jobs')">
        <a-table
          :columns="k8sPodColumns"
          :data-source="k8s.pods"
          :pagination="false"
          row-key="name"
          size="middle"
          :scroll="{ x: 'max-content' }"
          :locale="{ emptyText: t('admin.compute.k8s.noJobs') }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'phase'">
              <a-tag :color="podPhaseColor(record.phase)">{{ record.phase || '-' }}</a-tag>
            </template>
            <template v-else-if="column.key === 'startTime'">
              {{ formatAdminDateTime(record.startTime) }}
            </template>
          </template>
        </a-table>
      </a-card>
        </a-collapse-panel>
      </a-collapse>
    </template>

    <template v-else>
    <a-row :gutter="[16, 16]" class="compute-stats" align="stretch">
      <a-col :xs="24" :sm="12" :xl="6">
        <a-card class="compute-stat-card" :loading="loading">
          <a-statistic :title="t('admin.compute.totalSlots')" :value="capacity.totalSlots" />
        </a-card>
      </a-col>
      <a-col :xs="24" :sm="12" :xl="6">
        <a-card class="compute-stat-card" :loading="loading">
          <a-statistic :title="t('admin.compute.schedulableSlots')" :value="capacity.schedulableSlots" />
        </a-card>
      </a-col>
      <a-col :xs="24" :sm="24" :xl="12">
        <a-card :title="t('admin.compute.byVendor')" :loading="loading" class="compute-vendor-card">
          <div v-if="vendorEntries.length > 0" class="compute-vendor-grid">
            <div v-for="[vendor, count] in vendorEntries" :key="vendor" class="compute-vendor-item">
              <span class="compute-vendor-item__name">{{ vendor }}</span>
              <strong class="compute-vendor-item__count">{{ count }}</strong>
              <span class="compute-vendor-item__unit">{{ t('admin.compute.vendorUnit') }}</span>
            </div>
          </div>
          <AppEmptyState
            v-else
            size="compact"
            :title="t('admin.compute.emptyVendorTitle')"
            :description="t('admin.compute.emptyVendorHint')"
          />
        </a-card>
      </a-col>
    </a-row>

    <a-card :title="t('admin.compute.slotState')" :loading="loading" class="compute-state-card">
      <a-row :gutter="[12, 12]">
        <a-col v-for="state in SLOT_STATES" :key="state" :xs="12" :sm="8" :xl="4">
          <div class="compute-state">
            <a-badge :status="SLOT_STATE_TONES[state]" :text="t(`admin.compute.state.${state}`)" />
            <span class="compute-state__count">{{ stateCounts[state] }}</span>
          </div>
        </a-col>
      </a-row>
    </a-card>

    <a-collapse class="compute-technical" :bordered="false">
      <a-collapse-panel key="legacy-technical" :header="t('admin.compute.technicalDetails')">
      <p class="compute-technical__hint">{{ t('admin.compute.technicalHint') }}</p>
    <a-spin :spinning="loading">
      <section v-for="node in overview?.nodes ?? []" :key="node.id" class="compute-node">
        <header class="compute-node__header">
          <h3>{{ node.hostname || node.id }}</h3>
          <p class="compute-node__meta">
            <span>{{ t('admin.compute.nodeId') }}: {{ node.id }}</span>
            <span>{{ t('admin.compute.gpuCount') }}: {{ node.gpu_count }}</span>
            <span v-if="node.agent_endpoint">{{ t('admin.compute.agentEndpoint') }}: {{ node.agent_endpoint }}</span>
          </p>
        </header>

        <AppEmptyState
          v-if="node.slots.length === 0"
          size="compact"
          :title="t('admin.compute.emptyNodeTitle')"
          :description="t('admin.compute.emptyNodeHint')"
        />

        <div v-else class="compute-slots">
          <article v-for="slot in node.slots" :key="slot.slot_id || slot.slot_identifier" class="compute-slot">
            <div class="compute-slot__head">
              <span class="compute-slot__id">{{ formatSlotIdentifier(slot) }}</span>
              <a-tag :color="toneToTagColor(SLOT_STATE_TONES[slot.state])">{{ t(`admin.compute.state.${slot.state}`) }}</a-tag>
              <span v-if="slot.state === 'UNKNOWN'" class="compute-slot__raw">
                {{ t('admin.compute.rawState') }}: {{ slot.raw_state }}
              </span>
            </div>
            <dl class="compute-slot__meta">
              <div>
                <dt>{{ t('admin.compute.acceleratorModel') }}</dt>
                <dd>{{ slot.accelerator_model || '-' }}</dd>
              </div>
              <div>
                <dt>{{ t('admin.compute.acceleratorVendor') }}</dt>
                <dd>{{ slot.accelerator_vendor || '-' }}</dd>
              </div>
              <div>
                <dt>{{ t('admin.compute.deviceCount') }}</dt>
                <dd>{{ slot.device_count }}</dd>
              </div>
              <div>
                <dt>{{ t('admin.compute.schedulable') }}</dt>
                <dd>{{ slot.schedulable ? t('admin.compute.yes') : t('admin.compute.no') }}</dd>
              </div>
            </dl>
            <p v-if="slot.state_message" class="compute-slot__message">{{ slot.state_message }}</p>
          </article>
        </div>
      </section>

      <AppEmptyState
        v-if="!loading && (overview?.nodes.length ?? 0) === 0"
        :title="t('admin.compute.emptyTitle')"
        :description="t('admin.compute.emptyHint')"
      />
    </a-spin>

    <a-card :title="t('admin.compute.allocations')" class="compute-allocations">
      <a-table
        :scroll="{ x: 'max-content' }"
        :columns="allocationColumns"
        :data-source="allocations"
        :loading="allocationLoading"
        :pagination="false"
        :locale="{ emptyText: t('admin.compute.noAllocations') }"
        row-key="id"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'task_id'">
            <span>{{ record.task_id || '-' }}</span>
          </template>
          <template v-else-if="column.key === 'slot_id'">
            <span>{{ record.slot_id || '-' }}</span>
          </template>
          <template v-else-if="column.key === 'gpu_node_id'">
            <span>{{ record.gpu_node_id || '-' }}</span>
          </template>
          <template v-else-if="column.key === 'accelerator_model'">
            <span>{{ record.accelerator_model || '-' }}</span>
          </template>
          <template v-else-if="column.key === 'gpu_index'">
            <span>{{ record.gpu_index === null ? '-' : `#${record.gpu_index}` }}</span>
          </template>
          <template v-else-if="column.key === 'status'">
            <a-tag :color="record.status === 'active' ? 'processing' : 'default'">{{ record.status }}</a-tag>
          </template>
          <template v-else-if="column.key === 'allocated_at'">
            <span>{{ formatAdminDateTime(record.allocated_at) }}</span>
          </template>
        </template>
      </a-table>
    </a-card>
      </a-collapse-panel>
    </a-collapse>
    </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ReloadOutlined } from '@ant-design/icons-vue'
import AppPageHeader from '@/components/common/AppPageHeader.vue'
import AppEmptyState from '@/components/common/AppEmptyState.vue'
import AppInlineError from '@/components/common/AppInlineError.vue'
import SkeletonList from '@/components/common/SkeletonList.vue'
import { getGpuSlotOverview, getK8sComputeOverview, listGpuAllocations } from '@/api/gpu'
import {
  SLOT_STATES,
  SLOT_STATE_TONES,
  countSlotsByState,
  formatSlotIdentifier,
  summarizeSlotCapacity
} from '@/domain/admin/compute'
import { formatAdminDateTime } from '@/domain/admin/system-health'
import type { GpuAllocation, GpuSlotOverview, K8sComputeOverview } from '@/types/gpu'

const { t } = useI18n()

// 首帧即按加载中呈现，避免「未接入 / 读取失败」状态在挂载前闪现。
const loading = ref(true)
const overview = ref<GpuSlotOverview | null>(null)
const overviewError = ref('')
const allocationLoading = ref(false)
const allocations = ref<GpuAllocation[]>([])

// K8s 算力视图（当前平台执行走 k8s_job）
const k8s = ref<K8sComputeOverview | null>(null)
const k8sLoading = ref(true)
const k8sError = ref('')
const errorDetail = computed(() => k8sError.value || overviewError.value)

type ComputeState = 'loading' | 'error' | 'unconfigured' | 'idle' | 'active' | 'legacy'

/**
 * 算力页的三种主状态必须一眼可辨：
 * - error：任一算力接口读取失败（含重试入口）
 * - unconfigured：尚未接入 Kubernetes 集群
 * - idle：已接入但当前没有运行中的任务
 * 旧版卡位视图仍保留为 legacy，避免已有部署失去入口。
 */
const computeState = computed<ComputeState>(() => {
  if (k8sError.value) return 'error'
  if (loading.value || k8sLoading.value) return 'loading'
  if (!k8s.value?.configured) {
    // K8s 未接入且旧版卡位接口也读取失败时，必须报读取失败，
    // 不能因为 overview 为 null 就把接口故障误判成「尚未接入集群」。
    if (overviewError.value) return 'error'
    return overview.value?.configured ? 'legacy' : 'unconfigured'
  }
  const hasWorkload =
    (k8s.value.runningPods ?? 0) > 0 ||
    (k8s.value.gpuAllocated ?? 0) > 0 ||
    (k8s.value.pods?.length ?? 0) > 0
  return hasWorkload ? 'active' : 'idle'
})

const k8sNodeColumns = computed(() => [
  { title: t('admin.compute.k8s.nodeName'), key: 'name', dataIndex: 'name', width: 180 },
  { title: t('admin.compute.k8s.nodeStatus'), key: 'ready', width: 110 },
  { title: t('admin.compute.k8s.roles'), key: 'roles', width: 140 },
  { title: t('admin.compute.k8s.gpu'), key: 'gpu', width: 120 },
  { title: t('admin.compute.k8s.cpu'), key: 'cpu', dataIndex: 'cpu', width: 90 },
  { title: t('admin.compute.k8s.memory'), key: 'memory', dataIndex: 'memory', width: 140 },
  { title: t('admin.compute.k8s.kubelet'), key: 'kubeletVersion', width: 150 },
])

const k8sPodColumns = computed(() => [
  { title: t('admin.compute.k8s.podName'), key: 'name', dataIndex: 'name', width: 260 },
  { title: t('admin.compute.k8s.jobName'), key: 'jobName', dataIndex: 'jobName', width: 220 },
  { title: t('admin.compute.k8s.phase'), key: 'phase', width: 120 },
  { title: t('admin.compute.k8s.gpuUsed'), key: 'gpu', dataIndex: 'gpu', width: 90 },
  { title: t('admin.compute.k8s.node'), key: 'node', dataIndex: 'node', width: 120 },
  { title: t('admin.compute.k8s.startTime'), key: 'startTime', width: 170 },
])

const podPhaseColor = (phase?: string | null): string => {
  if (phase === 'Running') return 'processing'
  if (phase === 'Succeeded') return 'success'
  if (phase === 'Failed') return 'error'
  return 'default'
}

const fetchK8s = async (): Promise<void> => {
  k8sLoading.value = true
  k8sError.value = ''
  try {
    const response = await getK8sComputeOverview()
    k8s.value = response.data ?? null
  } catch {
    k8s.value = null
    k8sError.value = t('admin.compute.k8s.loadError')
  } finally {
    k8sLoading.value = false
  }
}

const allSlots = computed(() => (overview.value?.nodes ?? []).flatMap(node => node.slots))
const stateCounts = computed(() => countSlotsByState(allSlots.value))
const capacity = computed(() => summarizeSlotCapacity(overview.value?.nodes ?? []))
const vendorEntries = computed(() => Object.entries(capacity.value.byVendor))

const allocationColumns = computed(() => [
  { title: t('admin.compute.taskId'), key: 'task_id', dataIndex: 'task_id', width: 220 },
  { title: t('admin.compute.slot'), key: 'slot_id', dataIndex: 'slot_id', width: 200 },
  { title: t('admin.compute.gpuNode'), key: 'gpu_node_id', dataIndex: 'gpu_node_id', width: 180 },
  { title: t('admin.compute.gpuIndex'), key: 'gpu_index', dataIndex: 'gpu_index', width: 110 },
  { title: t('admin.compute.acceleratorModel'), key: 'accelerator_model', dataIndex: 'accelerator_model', width: 180 },
  { title: t('common.status'), key: 'status', dataIndex: 'status', width: 120 },
  { title: t('admin.compute.allocatedAt'), key: 'allocated_at', dataIndex: 'allocated_at', width: 190 }
])

const toneToTagColor = (tone: 'success' | 'processing' | 'warning' | 'error' | 'default'): string => {
  switch (tone) {
    case 'success':
      return 'green'
    case 'processing':
      return 'blue'
    case 'warning':
      return 'orange'
    case 'error':
      return 'red'
    default:
      return 'default'
  }
}

const fetchOverview = async (): Promise<void> => {
  loading.value = true
  overviewError.value = ''
  try {
    const response = await getGpuSlotOverview()
    overview.value = response.data ?? null
  } catch (error) {
    overview.value = null
    overviewError.value =
      (error instanceof Error ? error.message : String(error || '')) ||
      t('admin.compute.loadError')
  } finally {
    loading.value = false
  }
}

const fetchAllocations = async (): Promise<void> => {
  allocationLoading.value = true
  try {
    const response = await listGpuAllocations()
    allocations.value = response.data ?? []
  } catch {
    allocations.value = []
  } finally {
    allocationLoading.value = false
  }
}

const refreshComputeData = async (): Promise<void> => {
  await Promise.all([fetchK8s(), fetchOverview(), fetchAllocations()])
}

onMounted(refreshComputeData)
</script>

<style scoped lang="less">
@import '@/assets/styles/variables.less';

.admin-compute {
  .compute-empty {
    margin-bottom: @spacing-lg;
  }

  // 节点、Pod、卡位与分配记录属于排查用技术明细，默认折叠，避免一屏全是配置。
  .compute-technical {
    margin-bottom: @spacing-lg;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-lg;
    background: @bg-surface;

    :deep(.ant-collapse-header) {
      color: @text-color-light-primary;
      font-weight: @font-weight-medium;
    }

    :deep(.ant-collapse-content-box) {
      padding: 0 @spacing-md @spacing-md;
    }
  }

  .compute-technical__hint {
    margin: 0 0 @spacing-md;
    color: @text-color-light-tertiary;
    font-size: @font-size-xs;
  }

  .compute-stats {
    margin-bottom: @spacing-lg;

    // 让三张卡片等高对齐
    :deep(.ant-card) {
      height: 100%;
    }
  }

  .compute-stat-card :deep(.ant-card-body) {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .compute-vendor-card {
    margin-bottom: @spacing-lg;
  }

  .compute-vendor-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: @spacing-md;
  }

  .compute-vendor-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 86px;
    padding: @spacing-md;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
    background: @bg-color-light;
  }

  .compute-vendor-item__name {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
    font-weight: @font-weight-medium;
  }

  .compute-vendor-item__count {
    color: @text-color-light-primary;
    font-size: 26px;
    font-weight: 600;
    line-height: 1.15;
  }

  .compute-vendor-item__unit {
    color: @text-color-light-tertiary;
    font-size: 11px;
  }

  .compute-state-card {
    margin-bottom: @spacing-lg;
  }

  .compute-state {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color-light;
    border-radius: 8px;
  }

  .compute-state__count {
    font-size: @font-size-lg;
    font-weight: 600;
    color: @text-color-light-primary;
  }

  .compute-node {
    padding: @spacing-lg;
    margin-bottom: @spacing-lg;
    border: 1px solid @border-color-light;
    border-radius: 12px;
  }

  .compute-node__header {
    margin-bottom: @spacing-md;

    h3 {
      margin: 0;
      font-size: @font-size-lg;
      color: @text-color-light-primary;
    }
  }

  .compute-node__meta {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-md;
    margin: @spacing-xs 0 0;
    font-size: @font-size-xs;
    color: @text-color-light-secondary;
  }

  .compute-slots {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: @spacing-md;
  }

  .compute-slot {
    padding: @spacing-md;
    border: 1px solid @border-color-light;
    border-radius: 10px;
  }

  .compute-slot__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-sm;
  }

  .compute-slot__id {
    font-weight: 600;
    color: @text-color-light-primary;
    word-break: break-all;
  }

  .compute-slot__meta {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: @spacing-xs @spacing-md;
    margin: 0;

    div {
      min-width: 0;
    }

    dt {
      font-size: @font-size-xs;
      color: @text-color-light-tertiary;
    }

    dd {
      margin: 0;
      font-size: @font-size-sm;
      color: @text-color-light-secondary;
      word-break: break-all;
    }
  }

  .compute-slot__message {
    margin: @spacing-sm 0 0;
    font-size: @font-size-xs;
    color: @text-color-light-tertiary;
  }

  .compute-allocations {
    margin-top: @spacing-lg;
  }
}
</style>
