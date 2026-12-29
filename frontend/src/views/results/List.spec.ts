import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ResultsList from './List.vue'
import { getResult, listProjectResults } from '@/api/results'

vi.mock('@/api/results', () => ({
  listProjectResults: vi.fn(),
  getResult: vi.fn()
}))

const routerPush = vi.fn()
const routerReplace = vi.fn()
const routeState = vi.hoisted(() => ({
  params: { projectId: 'project-1' } as Record<string, unknown>,
  query: {} as Record<string, unknown>
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: routerPush, replace: routerReplace })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && 'total' in params ? `${key}:${String(params.total)}` : key
  })
}))

function renderList() {
  return mount(ResultsList, {
    global: {
      stubs: {
        ProjectWorkspaceNav: true,
        SkeletonList: true,
        AppEmptyState: { props: ['title'], template: '<div>{{ title }}<slot /></div>' },
        AppPageHeader: { template: '<div><slot name="actions" /></div>' },
        RouterLink: { props: ['to'], template: '<a class="fake-link" :href="to"><slot /></a>' },
        AAlert: { template: '<div><slot /></div>' },
        AButton: {
          props: ['loading'],
          emits: ['click'],
          template: '<button :disabled="loading" @click="$emit(\'click\')"><slot /></button>'
        },
        ATag: {
          props: ['color'],
          template: '<span class="fake-tag" :data-color="color"><slot /></span>'
        },
        ASelect: {
          props: ['value'],
          emits: ['change'],
          template: '<div data-testid="results-status-filter" @click="$emit(\'change\')" />'
        },
        'a-select': {
          props: ['value'],
          emits: ['change'],
          template: '<div data-testid="results-status-filter" @click="$emit(\'change\')" />'
        },
        ATable: {
          props: ['dataSource', 'customRow'],
          setup(props: { customRow?: (row: unknown) => Record<string, unknown> }) {
            return {
              rowProps: (row: unknown) => (props.customRow ? props.customRow(row) : {})
            }
          },
          template: `
            <div class="fake-table">
              <div
                v-for="row in dataSource"
                :key="row.task_id"
                class="fake-row"
                :data-task-id="row.task_id"
                v-bind="rowProps(row)"
              >
                <span class="fake-name"><slot name="bodyCell" :column="{ key: 'name' }" :record="row" /></span>
                <span class="fake-availability"><slot name="bodyCell" :column="{ key: 'availability' }" :record="row" /></span>
                <span class="fake-actions"><slot name="bodyCell" :column="{ key: 'actions' }" :record="row" /></span>
              </div>
            </div>`
        }
      }
    }
  })
}

function rowTexts(wrapper: ReturnType<typeof renderList>): string[] {
  return wrapper.findAll('.fake-row .fake-name a').map(row => row.text().trim())
}

function pageOf(items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return {
    data: {
      items,
      total: items.length,
      page: 1,
      page_size: 20,
      total_pages: 1,
      nextCursor: null,
      hasMore: false,
      totalKnown: true,
      ...extra
    }
  } as never
}

function detailOf(taskId: string, detail: Record<string, unknown> = {}) {
  return {
    data: {
      task_id: taskId,
      project_id: 'project-1',
      outputs: [],
      output_data: null,
      ...detail
    }
  } as never
}

describe('ResultsList', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.query = {}
    vi.mocked(getResult).mockImplementation(async (taskId: string) => detailOf(taskId))
  })

  it('首屏 offset 拿到 nextCursor 后加载更多并去重，到底显示已全部加载', async () => {
    vi.mocked(listProjectResults)
      .mockResolvedValueOnce(
        pageOf([{ task_id: 't1', name: 'Alpha', finished_at: '2026-01-01T00:00:00Z' }], {
          total: 3,
          nextCursor: 'cursor-2',
          hasMore: true
        })
      )
      .mockResolvedValueOnce({
        data: {
          // 第二页故意重复 t1，验证按 task_id 去重。
          items: [
            { task_id: 't2', name: 'Beta', finished_at: '2026-01-02T00:00:00Z' },
            { task_id: 't1', name: 'Alpha', finished_at: '2026-01-01T00:00:00Z' }
          ],
          total: null,
          page: null,
          page_size: 20,
          total_pages: null,
          nextCursor: null,
          hasMore: false,
          totalKnown: false
        }
      } as never)

    const wrapper = renderList()
    await flushPromises()

    expect(listProjectResults).toHaveBeenNthCalledWith(1, 'project-1', {
      page: 1,
      page_size: 20
    })
    expect(rowTexts(wrapper)).toEqual(['Alpha'])
    const loadMore = wrapper.find('[data-testid="results-load-more"]')
    expect(loadMore.exists()).toBe(true)

    await loadMore.trigger('click')
    await flushPromises()

    expect(listProjectResults).toHaveBeenNthCalledWith(2, 'project-1', {
      page_size: 20,
      cursor: 'cursor-2'
    })
    // 追加且去重：t1 不重复；列表按 finished_at 倒序，Beta(01-02) 在 Alpha(01-01) 前。
    expect(rowTexts(wrapper)).toEqual(['Beta', 'Alpha'])
    expect(wrapper.find('[data-testid="results-load-more"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="results-all-loaded"]').exists()).toBe(true)
  })

  it('切换筛选时重置游标与列表，并同步到 URL', async () => {
    vi.mocked(listProjectResults)
      .mockResolvedValueOnce(
        pageOf([{ task_id: 't1', name: 'Alpha', finished_at: '2026-01-01T00:00:00Z' }], {
          total: 2,
          nextCursor: 'cursor-2',
          hasMore: true
        })
      )
      .mockResolvedValueOnce(
        pageOf([{ task_id: 't3', name: 'Gamma', finished_at: '2026-01-03T00:00:00Z' }], { total: 1 })
      )

    const wrapper = renderList()
    await flushPromises()
    expect(rowTexts(wrapper)).toEqual(['Alpha'])

    await wrapper.find('[data-testid="results-status-filter"]').trigger('click')
    await flushPromises()

    expect(listProjectResults).toHaveBeenCalledTimes(2)
    expect(rowTexts(wrapper)).toEqual(['Gamma'])
    expect(wrapper.find('[data-testid="results-all-loaded"]').exists()).toBe(true)
    expect(routerReplace).toHaveBeenCalledWith({ query: {} })
  })

  it('标题链接、行点击与主操作统一走项目路径并透传筛选', async () => {
    routeState.query = { status: 'success' }
    vi.mocked(listProjectResults).mockResolvedValueOnce(
      pageOf([{ task_id: 't1', name: 'Alpha', finished_at: '2026-01-01T00:00:00Z' }])
    )

    const wrapper = renderList()
    await flushPromises()

    // 首屏按 URL 里的筛选请求，刷新/返回都能恢复同一口径。
    expect(listProjectResults).toHaveBeenCalledWith('project-1', {
      page: 1,
      page_size: 20,
      status: 'success'
    })

    const expected = '/projects/project-1/results/t1?status=success'
    const links = wrapper.findAll('.fake-row a.fake-link').map(link => link.attributes('href'))
    expect(links).toEqual([expected, expected])
    expect(wrapper.find('.fake-row').text()).toContain('results.sourceTask')

    await wrapper.find('.fake-row').trigger('click')
    expect(routerPush).toHaveBeenCalledWith(expected)
  })

  it('按详情字段区分可下载 / 可预览 / 仅有记录，检测失败显示占位', async () => {
    vi.mocked(listProjectResults).mockResolvedValueOnce(
      pageOf([
        { task_id: 'download', name: 'D', finished_at: '2026-01-03T00:00:00Z' },
        { task_id: 'preview', name: 'P', finished_at: '2026-01-02T00:00:00Z' },
        { task_id: 'record', name: 'R', finished_at: '2026-01-01T00:00:00Z' },
        { task_id: 'unknown', name: 'U', finished_at: '2025-12-31T00:00:00Z' }
      ])
    )
    vi.mocked(getResult).mockImplementation(async (taskId: string) => {
      if (taskId === 'unknown') {
        throw new Error('detail failed')
      }
      if (taskId === 'download') {
        return detailOf(taskId, {
          outputs: [{ id: 'a1', version_id: 'v1', version: 1 }]
        })
      }
      if (taskId === 'preview') {
        return detailOf(taskId, { output_data: { molecules: 3 } })
      }
      return detailOf(taskId)
    })

    const wrapper = renderList()
    await flushPromises()

    const states = wrapper.findAll('.fake-row').map(row => ({
      taskId: row.attributes('data-task-id'),
      text: row.find('.fake-availability').text().trim()
    }))
    expect(states).toEqual([
      { taskId: 'download', text: 'results.availability.downloadable' },
      { taskId: 'preview', text: 'results.availability.previewable' },
      { taskId: 'record', text: 'results.availability.record_only' },
      // 详情拉取失败不冒充「仅有记录」。
      { taskId: 'unknown', text: '-' }
    ])
  })
})
