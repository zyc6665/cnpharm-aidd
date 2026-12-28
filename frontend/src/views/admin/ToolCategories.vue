<template>
  <div class="admin-tool-categories">
    <AppPageHeader :title="t('admin.toolCategories')" :subtitle="t('admin.toolCategoriesSubtitle')" />

    <a-alert
      class="family-alert"
      type="info"
      show-icon
      :message="t('admin.toolCategoriesAutoTitle')"
      :description="t('admin.toolCategoriesAutoHint')"
    />

    <a-card>
      <SkeletonList v-if="loading && categories.length === 0" :count="4" />

      <AppInlineError
        v-else-if="loadError"
        data-testid="categories-error"
        :title="t('admin.listStates.categoriesLoadError')"
        :description="t('common.listStates.errorDescription')"
        :detail="loadErrorDetail"
      >
        <a-button size="small" @click="fetchCategories">{{ t('common.listStates.retry') }}</a-button>
      </AppInlineError>

      <AppEmptyState
        v-else-if="categories.length === 0"
        :title="t('admin.listStates.categoriesEmptyTitle')"
        :description="t('admin.listStates.categoriesEmptyHint')"
      />

      <template v-else>
        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="columns"
          :data-source="categories"
          :loading="loading"
          :pagination="false"
          row-key="id"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              <!-- 主列只展示中文能力名与模型数量，slug / key 收进下方技术标识区。 -->
              <div class="family-cell">
                <strong class="family-name">{{ categoryDisplayName(record) }}</strong>
                <span class="family-count">
                  {{ t('admin.categoryModelCount', { count: modelCount(record) }) }}
                </span>
              </div>
            </template>
          </template>
        </a-table>

        <div class="family-tech">
          <a-button
            type="link"
            size="small"
            data-testid="toggle-tech-identifiers"
            @click="showTechnical = !showTechnical"
          >
            {{
              showTechnical
                ? t('admin.categoryHideTechnical')
                : t('admin.categoryShowTechnical')
            }}
          </a-button>
          <div v-if="showTechnical" class="family-tech-list" data-testid="family-tech-list">
            <div v-for="category in categories" :key="category.id" class="family-tech-item">
              <code>{{ category.slug || category.id }}</code>
              <span>{{ categoryDisplayName(category) }}</span>
              <span class="family-tech-count">{{ modelCount(category) }}</span>
            </div>
          </div>
        </div>
      </template>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isAxiosError } from 'axios'
import AppPageHeader from '@/components/common/AppPageHeader.vue'
import AppEmptyState from '@/components/common/AppEmptyState.vue'
import AppInlineError from '@/components/common/AppInlineError.vue'
import SkeletonList from '@/components/common/SkeletonList.vue'
import { adminGetToolCategories } from '@/api/tools'
import { modelFamilyLabelKey } from '@/domain/tools/model-families'
import type { Category } from '@/types/models'

const { t } = useI18n()
const loading = ref(false)
const loadError = ref(false)
const loadErrorDetail = ref('')
const categories = ref<Category[]>([])
const showTechnical = ref(false)

const columns = computed(() => [
  { title: t('admin.categoryName'), key: 'name' }
])

const familyLabel = (family?: string | null) => {
  const key = modelFamilyLabelKey(family)
  return key ? t(key) : (family || '-')
}

const categoryDisplayName = (category: Category) => {
  const translated = modelFamilyLabelKey(category.slug)
  if (translated) return t(translated)
  return category.name || category.slug || '-'
}

const modelCount = (category: Category) => category.tool_count ?? category.count ?? 0

const fetchCategories = async () => {
  loading.value = true
  loadError.value = false
  loadErrorDetail.value = ''
  try {
    const response = await adminGetToolCategories()
    categories.value = response.data
  } catch (cause) {
    loadError.value = true
    loadErrorDetail.value = isAxiosError(cause) ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
}

onMounted(fetchCategories)
</script>

<style scoped lang="less">
.admin-tool-categories {
  .family-alert {
    margin-bottom: 16px;
  }

  .family-cell {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: @spacing-sm;
  }

  .family-name {
    color: @text-primary;
    font-weight: @font-weight-semibold;
  }

  .family-count {
    padding: 0 7px;
    border-radius: 999px;
    background: @accent-color-light;
    color: @accent-color;
    font-size: @font-size-xs;
  }

  .family-tech {
    margin-top: @spacing-md;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color-light;
  }

  .family-tech-list {
    display: grid;
    gap: 6px;
    margin-top: @spacing-xs;
  }

  .family-tech-item {
    display: flex;
    align-items: center;
    gap: @spacing-md;
    padding: 6px 10px;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
    background: @bg-color-light;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;

    code {
      min-width: 180px;
      color: @text-color-light-primary;
      font-family: @font-family-mono;
      font-size: @font-size-xs;
    }
  }

  .family-tech-count {
    margin-left: auto;
    color: @text-color-light-tertiary;
    font-variant-numeric: tabular-nums;
  }
}
</style>
