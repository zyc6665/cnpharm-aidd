import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import StructureDetail from './StructureDetail.vue'

enableAutoUnmount(afterEach)

const routeState = reactive({
  path: '/structures/s-1',
  params: { structureId: 's-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})
const replaceMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: replaceMock, push: vi.fn() })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn()
}))
vi.mock('ant-design-vue', () => ({ message: messageMock }))

const api = vi.hoisted(() => ({
  getStructure: vi.fn(),
  getProtein: vi.fn(),
  getTarget: vi.fn(),
  getStructurePdbManifest: vi.fn(),
  lookupStructurePreparationTasks: vi.fn(),
  prepareStructure: vi.fn()
}))
vi.mock('@/api/targets', () => api)
vi.mock('@/composables/usePocketPrediction', () => ({
  usePocketPrediction: () => ({ predicting: { value: false }, predict: vi.fn() })
}))

const stubs = {
  RouterLink: {
    props: ['to'],
    template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
  },
  AppBackLink: {
    props: ['fallback', 'parentLabel'],
    template: '<div data-testid="back-link" :data-fallback="fallback" />'
  },
  ResourceProjectBanner: {
    props: ['projectId', 'mismatch'],
    template: '<div data-testid="banner-stub" :data-project-id="projectId" />'
  },
  ProjectWorkspaceNav: true,
  AppPageHeader: {
    props: ['title'],
    template: '<div><span class="title">{{ title }}</span><slot name="actions" /></div>'
  },
  AppErrorState: true,
  AppEmptyState: { template: '<div><slot /></div>' },
  SkeletonDetail: true,
  StructureArtifactPreview: {
    name: 'StructureArtifactPreview',
    props: ['artifact', 'role', 'mode', 'preferredFileRoles'],
    template: `<div
      data-testid="preview-stub"
      :data-roles="JSON.stringify(preferredFileRoles || [])"
      :data-files="JSON.stringify(((artifact && artifact.latest_version && artifact.latest_version.files) || []).map(file => ({ id: file.file_id, role: file.role, url: file.download_url })))"
    />`
  },
  ResultDisclaimer: true,
  ADescriptions: { template: '<div><slot /></div>' },
  ADescriptionsItem: { template: '<div><slot /></div>' },
  AAlert: {
    props: ['message', 'description'],
    template: '<div role="alert">{{ message }} {{ description }}<slot name="action" /></div>'
  },
  AButton: {
    props: ['disabled', 'loading', 'type', 'size'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  ATag: { template: '<span class="tag"><slot /></span>' }
}

function structure(overrides: Record<string, unknown> = {}) {
  return {
    id: 's-1',
    protein_id: 'pr-1',
    source_type: 'IMPORTED',
    structure_urn: 'file:file-1',
    structure_file_id: 'file-1',
    prepared_urn: null,
    prepared_file_id: null,
    pdbqt_urn: null,
    pdbqt_file_id: null,
    sha256: 'abc123',
    plddt_mean: null,
    plddt_urn: null,
    plddt_file_id: null,
    model: { name: null, version: null },
    tool: { name: 'import', version: '1.0' },
    task_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    pockets: [],
    ...overrides
  }
}

function task(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-prep',
    status: 'running',
    progress: 55,
    created_at: '2026-01-01T09:00:00Z',
    domain: { kind: 'structure_preparation', structure_id: 's-1' },
    ...overrides
  }
}

async function setupBackend(structureOverrides: Record<string, unknown> = {}) {
  api.getStructure.mockResolvedValue({ data: structure(structureOverrides) })
  api.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' } })
  api.getTarget.mockResolvedValue({ data: { id: 't-1', project_id: 'project-1' } })
  api.getStructurePdbManifest.mockResolvedValue({ data: { files: [] } })
  api.lookupStructurePreparationTasks.mockResolvedValue({ tasks: [], truncated: false })
  api.prepareStructure.mockResolvedValue({
    data: { task_id: 'task-new', status: 'queued', queue_position: 1, priority: 'normal' }
  })
}

function renderDetail() {
  return mount(StructureDetail, { global: { stubs } })
}

describe('StructureDetail 持久准备状态与任务入口 (U16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.path = '/structures/s-1'
    routeState.params = { structureId: 's-1' }
    routeState.query = {}
  })

  it('进行中：刷新后按任务记录展示，不能重复提交并提供任务入口', async () => {
    await setupBackend()
    api.lookupStructurePreparationTasks.mockResolvedValue({
      tasks: [task({ status: 'running', progress: 55 })],
      truncated: false
    })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
    expect(wrapper.get('[data-testid="structure-preparation-progress"]').text()).toContain('55')
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-prep'
    )
    const button = wrapper.get('[data-testid="prepare-structure-button"]')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).not.toHaveBeenCalled()
  })

  it('刷新后与任务记录一致：进行中 → 失败可重试，重试只发一次准备请求', async () => {
    await setupBackend()
    api.lookupStructurePreparationTasks
      .mockResolvedValueOnce({ tasks: [task({ status: 'queued', progress: 0 })], truncated: false })
      .mockResolvedValueOnce({
        tasks: [
          task({
            id: 'task-fail',
            status: 'failure',
            error_message: '准备进程异常退出'
          })
        ],
        truncated: false
      })
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )

    const wrapper = renderDetail()
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )

    await wrapper.get('[data-testid="structure-refresh-button"]').trigger('click')
    await flushPromises()
    expect(api.getStructure).toHaveBeenCalledTimes(2)
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain(
      '准备进程异常退出'
    )
    const retryButton = wrapper.get('[data-testid="prepare-structure-button"]')
    expect(retryButton.text()).toBe('targets.prepare.retrySubmit')
    expect(retryButton.attributes('disabled')).toBeUndefined()

    void retryButton.trigger('click')
    void retryButton.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(api.prepareStructure).toHaveBeenCalledWith('s-1', {})

    resolvePrepare({
      data: { task_id: 'task-new', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-new'
    )
    expect(messageMock.success).toHaveBeenCalledWith(
      'targets.structure.prepareSuccess (task-new)'
    )
  })

  it('未知状态提示核实并提供查询；重新核实后按任务记录更新', async () => {
    await setupBackend()
    api.lookupStructurePreparationTasks
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce({
        tasks: [task({ id: 'task-success', status: 'success' })],
        truncated: false
      })
      .mockResolvedValueOnce({
        tasks: [task({ id: 'task-fail', status: 'failure', error_message: '出错了' })],
        truncated: false
      })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(wrapper.get('[data-testid="structure-preparation-hint"]').text()).toContain(
      'targets.prepare.reason.lookup_failed'
    )
    expect(
      wrapper.find('[data-testid="structure-preparation-task-center-link"]').attributes('data-to')
    ).toBe('/tasks?project_id=project-1')
    expect(wrapper.get('[data-testid="prepare-structure-button"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(wrapper.get('[data-testid="structure-preparation-hint"]').text()).toContain(
      'targets.prepare.reason.success_without_artifact'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-success'
    )
    expect(api.prepareStructure).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )
    expect(wrapper.get('[data-testid="structure-preparation-reason"]').text()).toContain('出错了')
    expect(wrapper.get('[data-testid="prepare-structure-button"]').attributes('disabled')).toBeUndefined()
  })

  it('已就绪：以结构产物的后端真值为准，不重复准备并可查看结果', async () => {
    await setupBackend({ prepared_urn: 'file:prepared-1', prepared_file_id: 'prepared-1' })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'ready'
    )
    expect(api.lookupStructurePreparationTasks).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="prepare-structure-button"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="structure-ready-view-result"]').exists()).toBe(true)
    await wrapper.get('[data-testid="prepare-structure-button"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).not.toHaveBeenCalled()
  })

  it('缺少结构文件时准确说明且不能准备', async () => {
    await setupBackend({ structure_urn: null, structure_file_id: null })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-detail-missing-file"]').text()).toContain(
      'targets.prepare.missingFileHint'
    )
    const button = wrapper.get('[data-testid="prepare-structure-button"]')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    await flushPromises()
    expect(api.prepareStructure).not.toHaveBeenCalled()
  })

  it('刷新后结构产物出现时切到已就绪；迟到查询不覆盖新结果', async () => {
    await setupBackend()
    let resolveFirstLookup!: (value: unknown) => void
    api.lookupStructurePreparationTasks
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirstLookup = resolve }))
      .mockResolvedValueOnce({ tasks: [task({ status: 'failure', error_message: '新结果' })], truncated: false })

    const wrapper = renderDetail()
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'loading'
    )

    await wrapper.get('[data-testid="structure-refresh-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )

    resolveFirstLookup({ tasks: [task({ status: 'running' })], truncated: false })
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'failed'
    )

    api.getStructure.mockResolvedValue({
      data: structure({ prepared_urn: 'file:p', prepared_file_id: 'p' })
    })
    await wrapper.get('[data-testid="structure-refresh-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'ready'
    )
  })

  it('已就绪查看结果实际选中 prepared 文件，并保留查看原始结构入口', async () => {
    await setupBackend({ prepared_urn: 'file:prep-file', prepared_file_id: 'prep-file' })
    api.getStructurePdbManifest.mockResolvedValue({
      data: {
        files: [
          { role: 'structure', file_id: 'raw-file', urn: 'file:raw-file', download_url: '/api/v1/files/raw-file/download' },
          { role: 'prepared', file_id: 'prep-file', urn: 'file:prep-file', download_url: '/api/v1/files/prep-file/download' }
        ]
      }
    })
    const wrapper = renderDetail()
    await flushPromises()

    // 默认预览仍是原始结构入口
    const initialFiles = JSON.parse(wrapper.get('[data-testid="preview-stub"]').attributes('data-files') || '[]')
    expect(initialFiles.map((file: { id: string }) => file.id)).toEqual(['raw-file', 'prep-file'])

    await wrapper.get('[data-testid="structure-ready-view-result"]').trigger('click')
    await flushPromises()

    const preview = wrapper.get('[data-testid="preview-stub"]')
    expect(JSON.parse(preview.attributes('data-roles') || '[]')).toEqual(['prepared'])
    expect(JSON.parse(preview.attributes('data-files') || '[]')).toEqual([
      {
        id: 'prep-file',
        role: 'prepared',
        url: '/api/v1/files/prep-file/download'
      }
    ])

    await wrapper.get('[data-testid="structure-view-source-preview"]').trigger('click')
    await flushPromises()
    const restored = JSON.parse(wrapper.get('[data-testid="preview-stub"]').attributes('data-files') || '[]')
    expect(restored.map((file: { id: string }) => file.id)).toEqual(['raw-file', 'prep-file'])
  })

  it('已就绪但预览清单加载失败时明确提示失败并支持重试', async () => {
    await setupBackend({ prepared_urn: 'file:prep-file', prepared_file_id: 'prep-file' })
    api.getStructurePdbManifest
      .mockRejectedValueOnce({ response: { data: { message: '清单服务异常' } } })
      .mockResolvedValueOnce({
        data: {
          files: [
            { role: 'prepared', file_id: 'prep-file', urn: 'file:prep-file', download_url: '/api/v1/files/prep-file/download' }
          ]
        }
      })
    const wrapper = renderDetail()
    await flushPromises()

    await wrapper.get('[data-testid="structure-ready-view-result"]').trigger('click')
    await flushPromises()

    const missing = wrapper.get('[data-testid="structure-prepared-result-missing"]')
    expect(missing.text()).toContain('targets.structure.preparedResultManifestFailed')
    expect(missing.text()).toContain('清单服务异常')
    expect(wrapper.find('[data-testid="preview-stub"]').exists()).toBe(false)

    await wrapper.get('[data-testid="structure-prepared-result-retry"]').trigger('click')
    await flushPromises()
    expect(api.getStructurePdbManifest).toHaveBeenCalledTimes(2)
    const preview = wrapper.get('[data-testid="preview-stub"]')
    expect(JSON.parse(preview.attributes('data-roles') || '[]')).toEqual(['prepared'])
    expect(JSON.parse(preview.attributes('data-files') || '[]')[0]).toMatchObject({
      id: 'prep-file',
      role: 'prepared'
    })
  })

  it('已就绪但清单中没有 prepared 文件时提示缺失，可切回原始结构预览', async () => {
    await setupBackend({ prepared_urn: 'file:prep-file', prepared_file_id: 'prep-file' })
    api.getStructurePdbManifest.mockResolvedValue({
      data: {
        files: [
          { role: 'structure', file_id: 'raw-file', urn: 'file:raw-file', download_url: '/api/v1/files/raw-file/download' }
        ]
      }
    })
    const wrapper = renderDetail()
    await flushPromises()

    await wrapper.get('[data-testid="structure-ready-view-result"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-prepared-result-missing-reason"]').text()).toContain(
      'targets.structure.preparedResultMissing'
    )
    expect(wrapper.find('[data-testid="preview-stub"]').exists()).toBe(false)

    await wrapper.get('[data-testid="structure-view-source-preview"]').trigger('click')
    await flushPromises()
    const restored = JSON.parse(wrapper.get('[data-testid="preview-stub"]').attributes('data-files') || '[]')
    expect(restored[0]).toMatchObject({ id: 'raw-file', role: 'structure' })
  })

  it('准备提交在途时刷新被禁用，不会释放提交锁导致重复提交', async () => {
    await setupBackend()
    let resolvePrepare!: (value: unknown) => void
    api.prepareStructure.mockImplementationOnce(
      () => new Promise(resolve => { resolvePrepare = resolve })
    )
    const wrapper = renderDetail()
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'idle'
    )

    await wrapper.get('[data-testid="prepare-structure-button"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)
    expect(api.getStructure).toHaveBeenCalledTimes(1)

    const refreshButton = wrapper.get('[data-testid="structure-refresh-button"]')
    expect(refreshButton.attributes('disabled')).toBeDefined()
    await refreshButton.trigger('click')
    await flushPromises()
    expect(api.getStructure).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="prepare-structure-button"]').trigger('click')
    await flushPromises()
    expect(api.prepareStructure).toHaveBeenCalledTimes(1)

    resolvePrepare({
      data: { task_id: 'task-inflight', status: 'queued', queue_position: 1, priority: 'normal' }
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'preparing'
    )
  })

  it('重新核实会重读最新结构、任务记录与预览文件清单', async () => {
    await setupBackend()
    api.lookupStructurePreparationTasks.mockResolvedValue({
      tasks: [task({ id: 'task-ok', status: 'success' })],
      truncated: false
    })
    const wrapper = renderDetail()
    await flushPromises()
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'unknown'
    )
    expect(api.getStructure).toHaveBeenCalledTimes(1)
    expect(api.getStructurePdbManifest).toHaveBeenCalledTimes(1)
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(1)

    // 只改变服务端结构字段，任务记录保持原 success 终态
    api.getStructure.mockResolvedValue({
      data: structure({ prepared_urn: 'file:prep-file', prepared_file_id: 'prep-file' })
    })
    api.getStructurePdbManifest.mockResolvedValue({
      data: {
        files: [
          { role: 'structure', file_id: 'raw-file', urn: 'file:raw-file', download_url: '/api/v1/files/raw-file/download' },
          { role: 'prepared', file_id: 'prep-file', urn: 'file:prep-file', download_url: '/api/v1/files/prep-file/download' }
        ]
      }
    })

    await wrapper.get('[data-testid="structure-preparation-recheck"]').trigger('click')
    await flushPromises()

    expect(api.getStructure).toHaveBeenCalledTimes(2)
    expect(api.getStructurePdbManifest).toHaveBeenCalledTimes(2)
    expect(api.lookupStructurePreparationTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="structure-preparation-status"]').attributes('data-status')).toBe(
      'ready'
    )
    expect(wrapper.get('[data-testid="structure-preparation-task-link"]').attributes('data-to')).toBe(
      '/tasks/task-ok'
    )

    await wrapper.get('[data-testid="structure-ready-view-result"]').trigger('click')
    await flushPromises()
    const preview = wrapper.get('[data-testid="preview-stub"]')
    expect(JSON.parse(preview.attributes('data-roles') || '[]')).toEqual(['prepared'])
    expect(JSON.parse(preview.attributes('data-files') || '[]')[0]).toMatchObject({
      id: 'prep-file',
      role: 'prepared'
    })
  })

  it('归属链失败时展示业务错误原因并清理不可信查询参数', async () => {
    await setupBackend()
    routeState.query = { project_id: 'project-wrong', file_id: 'file-old' }
    api.getTarget.mockRejectedValue({ response: { data: { message: '无项目访问权限' } } })
    replaceMock.mockClear()

    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="structure-context-error"]').text()).toContain('无项目访问权限')
    expect(replaceMock).toHaveBeenCalledWith({ path: '/structures/s-1', query: {} })
  })

  it('缺少结构文件（未上传 / 404）时展示缺失态并提供重新关联与返回来源入口', async () => {
    await setupBackend({ structure_urn: null, structure_file_id: null })
    const wrapper = renderDetail()
    await flushPromises()

    const missing = wrapper.get('[data-testid="structure-preview-missing-file"]')
    expect(missing.text()).toContain('targets.structure.previewMissingTitle')
    expect(missing.text()).toContain('targets.structure.previewMissingHint')
    expect(wrapper.find('[data-testid="structure-preview-load-failed"]').exists()).toBe(false)

    expect(wrapper.get('[data-testid="structure-preview-reimport"]').attributes('data-to')).toBe(
      '/targets/t-1?import=pr-1&project_id=project-1'
    )
    expect(wrapper.get('[data-testid="structure-preview-back-source"]').attributes('data-to')).toBe(
      '/targets/t-1?project_id=project-1'
    )
  })

  it('预览文件清单加载失败时与缺失态区分，并提供重试入口', async () => {
    await setupBackend()
    api.getStructurePdbManifest
      .mockRejectedValueOnce({ response: { data: { message: '清单服务异常' } } })
      .mockResolvedValueOnce({
        data: {
          files: [
            {
              role: 'structure',
              file_id: 'raw-file',
              urn: 'file:raw-file',
              download_url: '/api/v1/files/raw-file/download'
            }
          ]
        }
      })
    const wrapper = renderDetail()
    await flushPromises()

    const failed = wrapper.get('[data-testid="structure-preview-load-failed"]')
    expect(failed.text()).toContain('targets.structure.previewLoadFailedTitle')
    expect(failed.text()).toContain('清单服务异常')
    expect(wrapper.find('[data-testid="structure-preview-missing-file"]').exists()).toBe(false)

    // 加载失败提示与预览面板必须同属左列，Grid 直接子元素仍保持「左预览 + 右信息」两列。
    const layoutChildren = Array.from(wrapper.get('.structure-layout').element.children)
    expect(layoutChildren).toHaveLength(2)
    expect(layoutChildren[0]!.classList.contains('preview-column')).toBe(true)
    expect(layoutChildren[1]!.classList.contains('info-column')).toBe(true)
    expect(
      layoutChildren[0]!.querySelector('[data-testid="structure-preview-load-failed"]')
    ).toBeTruthy()

    await wrapper.get('[data-testid="structure-preview-retry"]').trigger('click')
    await flushPromises()
    expect(api.getStructurePdbManifest).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="structure-preview-load-failed"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="preview-stub"]').exists()).toBe(true)
  })

  it('预览清单返回 404 时按文件缺失处理并提供重新关联入口', async () => {
    await setupBackend()
    api.getStructurePdbManifest.mockRejectedValue({
      response: { status: 404, data: { message: '结构文件不存在' } }
    })
    const wrapper = renderDetail()
    await flushPromises()

    expect(wrapper.find('[data-testid="structure-preview-missing-file"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="structure-preview-load-failed"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="structure-preview-reimport"]').exists()).toBe(true)
  })
})
