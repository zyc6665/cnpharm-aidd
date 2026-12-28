import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Detail from './Detail.vue'
import List from './List.vue'
import PocketResidues from './PocketResidues.vue'
import Pockets from './Pockets.vue'
import Predict from './Predict.vue'
import StructureDetail from './StructureDetail.vue'
import StructureImportModal from '@/components/targets/StructureImportModal.vue'

enableAutoUnmount(afterEach)

const replaceMock = vi.fn()
const pushMock = vi.fn()
const routeState = reactive({
  path: '/targets/t-1',
  params: {} as Record<string, string>,
  query: {} as Record<string, unknown>
})

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: replaceMock, push: pushMock })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

const apiMocks = vi.hoisted(() => ({
  getTarget: vi.fn(),
  getProtein: vi.fn(),
  getStructure: vi.fn(),
  getStructurePdbManifest: vi.fn(),
  listTargets: vi.fn(),
  listStructures: vi.fn(),
  listPockets: vi.fn(),
  selectPocket: vi.fn(),
  getPocket: vi.fn(),
  listPocketResidues: vi.fn(),
  prepareStructure: vi.fn(),
  importStructure: vi.fn(),
  createProtein: vi.fn(),
  createTarget: vi.fn(),
  deleteTarget: vi.fn()
}))

vi.mock('@/api/targets', () => apiMocks)

vi.mock('@/api/files', () => ({
  uploadFile: vi.fn()
}))

vi.mock('@/composables/usePocketPrediction', () => ({
  usePocketPrediction: () => ({ predicting: { value: false }, predict: vi.fn() })
}))

vi.mock('@/composables/useModelOptions', async () => {
  const { ref } = await import('vue')
  return {
    useModelOptions: () => ({
      options: ref([]),
      selectedSlug: ref(''),
      selectedOption: ref(null),
      loading: ref(false),
      load: vi.fn()
    })
  }
})

const RouterLinkStub = {
  props: ['to'],
  template: `<a class="router-link" :data-to="typeof to === 'string' ? to : JSON.stringify(to)"><slot /></a>`
}

const AppBackLinkStub = {
  name: 'AppBackLink',
  props: ['fallback', 'parentLabel', 'label', 'testId'],
  template: `<div data-testid="back-link" :data-fallback="fallback" :data-parent="parentLabel" />`
}

const ResourceProjectBannerStub = {
  name: 'ResourceProjectBanner',
  props: ['projectId', 'mismatch', 'ownershipUnknown', 'ownershipUnknownReason'],
  template: `<div data-testid="banner-stub" :data-project-id="projectId" :data-mismatch="String(Boolean(mismatch))" :data-ownership-unknown="String(Boolean(ownershipUnknown))" :data-ownership-reason="ownershipUnknownReason || ''" />`
}

const commonStubs = {
  RouterLink: RouterLinkStub,
  AppBackLink: AppBackLinkStub,
  ResourceProjectBanner: ResourceProjectBannerStub,
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  ModelSelect: true,
  ModelParameterForm: true,
  AppPageHeader: {
    props: ['title', 'subtitle'],
    template: '<div><span class="page-title">{{ title }}</span><slot name="actions" /></div>'
  },
  AppErrorState: true,
  AppEmptyState: { template: '<div><slot /></div>' },
  SkeletonDetail: true,
  SkeletonList: true,
  AppDescriptionList: true,
  ResultDisclaimer: true,
  StructureArtifactPreview: true,
  AAlert: {
    props: ['message', 'description'],
    template: '<div role="alert">{{ message }} {{ description }}</div>'
  },
  AButton: { template: '<button><slot /></button>' },
  AModal: { template: '<div><slot /></div>' },
  AForm: { template: '<form><slot /></form>' },
  AFormItem: { template: '<label><slot /></label>' },
  AInput: true,
  ATextarea: true,
  AUpload: true,
  ACheckbox: true,
  ADescriptions: { template: '<div><slot /></div>' },
  ADescriptionsItem: { template: '<div><slot /></div>' },
  ASpin: { template: '<div><slot /></div>' },
  APagination: true,
  APopconfirm: { template: '<span><slot /></span>' },
  ATag: { template: '<span><slot /></span>' },
  ATable: {
    props: ['dataSource', 'columns', 'rowKey'],
    template: `<div class="table-stub">
      <div v-for="record in (dataSource || [])" :key="record[rowKey || 'id']" class="row-stub">
        <template v-for="column in (columns || [])" :key="column.key">
          <div :data-col="column.key"><slot name="bodyCell" :column="column" :record="record" /></div>
        </template>
      </div>
    </div>`
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mountPage(component: unknown) {
  return mount(component as never, {
    global: { stubs: commonStubs }
  })
}

function setRoute(path: string, params: Record<string, string>, query: Record<string, unknown> = {}) {
  routeState.path = path
  routeState.params = params
  routeState.query = query
}

function bannerProps(wrapper: ReturnType<typeof mountPage>) {
  const banner = wrapper.find('[data-testid="banner-stub"]')
  return {
    projectId: banner.attributes('data-project-id'),
    mismatch: banner.attributes('data-mismatch'),
    ownershipUnknown: banner.attributes('data-ownership-unknown')
  }
}

function bannerReason(wrapper: ReturnType<typeof mountPage>): string | undefined {
  return wrapper.find('[data-testid="banner-stub"]').attributes('data-ownership-reason')
}

describe('U10 跨页面项目归属', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    replaceMock.mockReset()
    pushMock.mockReset()
    routeState.path = '/'
    routeState.params = {}
    routeState.query = {}
    apiMocks.listStructures.mockResolvedValue({ data: { items: [] } })
    apiMocks.getStructurePdbManifest.mockResolvedValue({ data: { files: [] } })
  })

  it('靶点详情：直接链接带错项目时以资源归属为准并纠正网址', async () => {
    setRoute('/targets/t-1', { targetId: 't-1' }, { project_id: 'project-wrong' })
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-real',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
      }
    })
    apiMocks.listStructures.mockResolvedValue({
      data: {
        items: [
          {
            id: 's-1',
            protein_id: 'pr-1',
            source_type: 'IMPORTED',
            created_at: '2026-01-01T00:00:00'
          }
        ]
      }
    })

    const wrapper = mountPage(Detail)
    await flushPromises()

    expect(apiMocks.getTarget).toHaveBeenCalledWith('t-1')
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { project_id: 'project-real' }
    })
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-real', mismatch: 'true', ownershipUnknown: 'false' })
    const links = wrapper.findAll('.router-link').map(link => link.attributes('data-to'))
    expect(links).toContain('/proteins/pr-1/predict?project_id=project-real')
    expect(links).toContain('/structures/s-1?project_id=project-real')
    expect(links).not.toContain('/proteins/pr-1/predict?project_id=project-wrong')
    expect(links).not.toContain('/structures/s-1?project_id=project-wrong')
  })

  it('靶点详情：切换靶点后忽略前一个靶点的迟到响应', async () => {
    setRoute('/targets/t-1', { targetId: 't-1' })
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    apiMocks.getTarget.mockImplementationOnce(() => first.promise)
    apiMocks.getTarget.mockImplementationOnce(() => second.promise)

    const wrapper = mountPage(Detail)
    await flushPromises()

    routeState.params = { targetId: 't-2' }
    await flushPromises()
    expect(apiMocks.getTarget).toHaveBeenCalledTimes(2)

    second.resolve({
      data: {
        id: 't-2',
        project_id: 'project-b',
        name: 'Target-B',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: []
      }
    })
    await flushPromises()
    first.resolve({
      data: {
        id: 't-1',
        project_id: 'project-a',
        name: 'Target-A',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: []
      }
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Target-B')
    expect(wrapper.text()).not.toContain('Target-A')
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-b', mismatch: 'false', ownershipUnknown: 'false' })
  })

  it('结构预测页：沿蛋白 → 靶点恢复项目，返回靶点也带 project_id', async () => {
    setRoute('/proteins/pr-1/predict', { proteinId: 'pr-1' }, { project_id: 'project-wrong' })
    apiMocks.getProtein.mockResolvedValue({
      data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 12, sequence: 'ACDEFGHIKLMN' }
    })
    apiMocks.getTarget.mockResolvedValue({
      data: { id: 't-1', project_id: 'project-real', name: 'EGFR' }
    })

    const wrapper = mountPage(Predict)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/proteins/pr-1/predict',
      query: { project_id: 'project-real' }
    })
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-real', mismatch: 'true', ownershipUnknown: 'false' })
    expect(wrapper.get('[data-testid="predict-project-link"]').attributes('data-to')).toBe(
      '/projects/project-real'
    )
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/targets/t-1?project_id=project-real'
    )
  })

  it('结构详情页：通过蛋白 → 靶点恢复项目并给子链接保留归属', async () => {
    setRoute('/structures/s-1', { structureId: 's-1' }, { project_id: 'project-wrong' })
    apiMocks.getStructure.mockResolvedValue({
      data: {
        id: 's-1',
        protein_id: 'pr-1',
        source_type: 'IMPORTED',
        model: { name: null, version: null },
        tool: { name: null, version: null },
        pockets: [
          {
            id: 'pk-1',
            structure_id: 's-1',
            rank: 1,
            score: -7.5,
            selected: false
          }
        ]
      }
    })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' } })
    apiMocks.getTarget.mockResolvedValue({
      data: { id: 't-1', project_id: 'project-real' }
    })

    const wrapper = mountPage(StructureDetail)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1',
      query: { project_id: 'project-real' }
    })
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-real', mismatch: 'true', ownershipUnknown: 'false' })
    const links = wrapper.findAll('.router-link').map(link => link.attributes('data-to'))
    expect(links).toContain('/targets/t-1?project_id=project-real')
    expect(links).toContain('/structures/s-1/pockets?project_id=project-real')
    expect(links).toContain('/pockets/pk-1/residues?project_id=project-real')
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/targets/t-1?project_id=project-real'
    )
  })

  it('结构详情页：迟到的旧结构上下文不会覆盖新结构', async () => {
    setRoute('/structures/s-1', { structureId: 's-1' })
    const oldContext = deferred<unknown>()
    apiMocks.getStructure.mockResolvedValueOnce({ data: { id: 's-1', protein_id: 'pr-old', pockets: [] } })
    apiMocks.getProtein.mockImplementationOnce(() => oldContext.promise)
    apiMocks.getStructure.mockResolvedValueOnce({ data: { id: 's-2', protein_id: 'pr-new', pockets: [] } })
    apiMocks.getProtein.mockResolvedValueOnce({ data: { id: 'pr-new', target_id: 't-new', name: 'New' } })
    apiMocks.getTarget.mockResolvedValue({ data: { id: 't-new', project_id: 'project-new' } })

    const wrapper = mountPage(StructureDetail)
    await flushPromises()

    routeState.params = { structureId: 's-2' }
    await flushPromises()
    oldContext.resolve({ data: { id: 'pr-old', target_id: 't-old', name: 'Old' } })
    await flushPromises()

    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-new', mismatch: 'false', ownershipUnknown: 'false' })
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/targets/t-new?project_id=project-new'
    )
  })

  it('口袋页：恢复项目归属并在行跳转与交接参数里使用实际项目', async () => {
    setRoute('/structures/s-1/pockets', { structureId: 's-1' }, { project_id: 'project-wrong' })
    apiMocks.listPockets.mockResolvedValue({
      data: {
        items: [
          { id: 'pk-1', structure_id: 's-1', rank: 1, score: -8, selected: true, center: { x: 1, y: 2, z: 3 } }
        ]
      }
    })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    apiMocks.getTarget.mockResolvedValue({ data: { id: 't-1', project_id: 'project-real' } })

    const wrapper = mountPage(Pockets)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1/pockets',
      query: { project_id: 'project-real' }
    })
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-real', mismatch: 'true', ownershipUnknown: 'false' })
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/structures/s-1?project_id=project-real'
    )

    await wrapper.get('[data-testid="pockets-handoff-screening"]').trigger('click')
    expect(pushMock).toHaveBeenLastCalledWith({
      name: 'ScreenConfig',
      query: expect.objectContaining({ project_id: 'project-real' })
    })
  })

  it('口袋残基页：沿口袋 → 结构 → 蛋白 → 靶点恢复项目', async () => {
    setRoute('/pockets/pk-1/residues', { pocketId: 'pk-1' }, { project_id: 'project-wrong' })
    apiMocks.listPocketResidues.mockResolvedValue({
      data: { pocket_id: 'pk-1', structure_id: 's-1', items: [] }
    })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    apiMocks.getTarget.mockResolvedValue({ data: { id: 't-1', project_id: 'project-real' } })

    const wrapper = mountPage(PocketResidues)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/pockets/pk-1/residues',
      query: { project_id: 'project-real' }
    })
    expect(bannerProps(wrapper)).toEqual({ projectId: 'project-real', mismatch: 'true', ownershipUnknown: 'false' })
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/structures/s-1/pockets?project_id=project-real&pocket_id=pk-1'
    )
  })

  it('口袋残基页：归属链失败时提示无法确认项目，不展示任何其它项目数据', async () => {
    setRoute('/pockets/pk-1/residues', { pocketId: 'pk-1' }, { project_id: 'project-wrong' })
    apiMocks.listPocketResidues.mockResolvedValue({
      data: { pocket_id: 'pk-1', structure_id: 's-1', items: [] }
    })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    apiMocks.getTarget.mockRejectedValue(new Error('forbidden'))

    const wrapper = mountPage(PocketResidues)
    await flushPromises()

    expect(wrapper.find('[data-testid="resource-project-banner"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="residue-context-error"]').text()).toContain(
      'targets.project.contextError'
    )
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'false'
    })
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/pockets/pk-1/residues',
      query: {}
    })
  })

  it('靶点详情：mismatch 时清理旧项目文件/产物/来源参数，只保留合法站内返回路径与冷静深链', async () => {
    setRoute(
      '/targets/t-1',
      { targetId: 't-1' },
      {
        project_id: 'project-wrong',
        file_id: 'file-old',
        artifact_id: 'artifact-old',
        source: 'project-old',
        import: 'pr-1',
        redirect: '/projects/project-real/targets',
        from: 'https://evil.example/steal'
      }
    )
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-real',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
      }
    })

    const wrapper = mountPage(Detail)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: {
        project_id: 'project-real',
        redirect: '/projects/project-real/targets'
      }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: 'project-real',
      mismatch: 'true',
      ownershipUnknown: 'false'
    })
    expect(wrapper.findComponent(StructureImportModal).props('open')).toBe(false)
    const links = wrapper.findAll('.router-link').map(link => link.attributes('data-to'))
    expect(links).toContain('/proteins/pr-1/predict?project_id=project-real')
    expect(links.some(link => String(link).includes('project-wrong'))).toBe(false)
  })

  it('靶点详情：资源归属缺失时不把 query 当已验证归属，提示归属未知并跳过深链动作', async () => {
    setRoute(
      '/targets/t-1',
      { targetId: 't-1' },
      {
        project_id: 'project-query',
        file_id: 'file-old',
        import: 'pr-1',
        redirect: '/projects/safe/targets'
      }
    )
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: '',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: [{ id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' }]
      }
    })
    apiMocks.listStructures.mockResolvedValue({
      data: {
        items: [
          {
            id: 's-1',
            protein_id: 'pr-1',
            source_type: 'IMPORTED',
            created_at: '2026-01-01T00:00:00'
          }
        ]
      }
    })

    const wrapper = mountPage(Detail)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { redirect: '/projects/safe/targets' }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
    expect(bannerReason(wrapper)).toBe('targets.project.ownerChainIncomplete')
    expect(wrapper.findComponent(StructureImportModal).props('open')).toBe(false)
    const links = wrapper.findAll('.router-link').map(link => link.attributes('data-to'))
    expect(links).toContain('/proteins/pr-1/predict')
    expect(links).toContain('/structures/s-1')
    expect(links.some(link => String(link).includes('project-query'))).toBe(false)
  })

  it('靶点详情：加载失败时清理未验证项目参数并提示归属未知/可重试', async () => {
    setRoute(
      '/targets/t-1',
      { targetId: 't-1' },
      { project_id: 'project-query', file_id: 'file-old', redirect: '/projects/safe/targets' }
    )
    apiMocks.getTarget.mockRejectedValue(new Error('forbidden'))

    const wrapper = mountPage(Detail)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { redirect: '/projects/safe/targets' }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
  })

  it('结构预测页：归属缺失时不沿用查询项目，提示未知并去掉跨页参数', async () => {
    setRoute(
      '/proteins/pr-1/predict',
      { proteinId: 'pr-1' },
      { project_id: 'project-query', file_id: 'file-old', redirect: '/workspace' }
    )
    apiMocks.getProtein.mockResolvedValue({
      data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD', seq_length: 12, sequence: 'ACDEFGHIKLMN' }
    })
    apiMocks.getTarget.mockResolvedValue({ data: { id: 't-1' } })

    const wrapper = mountPage(Predict)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/proteins/pr-1/predict',
      query: { redirect: '/workspace' }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
    expect(bannerReason(wrapper)).toBe('targets.project.ownerChainIncomplete')
    expect(wrapper.find('[data-testid="predict-project-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/workspace'
    )
  })

  it('结构详情页：mismatch 时只保留实际项目与合法站内返回路径', async () => {
    setRoute(
      '/structures/s-1',
      { structureId: 's-1' },
      {
        project_id: 'project-wrong',
        file_id: 'file-old',
        artifact_id: 'artifact-old',
        source: 'old-source',
        import: 'pr-1',
        redirect: '/projects/project-real/targets',
        back: '//evil.example/escape'
      }
    )
    apiMocks.getStructure.mockResolvedValue({
      data: { id: 's-1', protein_id: 'pr-1', source_type: 'IMPORTED', pockets: [] }
    })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR-KD' } })
    apiMocks.getTarget.mockResolvedValue({ data: { id: 't-1', project_id: 'project-real' } })

    const wrapper = mountPage(StructureDetail)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1',
      query: {
        project_id: 'project-real',
        redirect: '/projects/project-real/targets'
      }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: 'project-real',
      mismatch: 'true',
      ownershipUnknown: 'false'
    })
  })

  it('口袋页：归属链失败时清理未验证项目与不可信参数，交接不携带查询项目', async () => {
    setRoute(
      '/structures/s-1/pockets',
      { structureId: 's-1' },
      { project_id: 'project-wrong', file_id: 'file-old', redirect: '/projects/safe/targets' }
    )
    apiMocks.listPockets.mockResolvedValue({
      data: { items: [{ id: 'pk-1', structure_id: 's-1', rank: 1, score: -8, selected: true }] }
    })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    apiMocks.getTarget.mockRejectedValue(new Error('forbidden'))

    const wrapper = mountPage(Pockets)
    await flushPromises()

    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1/pockets',
      query: { redirect: '/projects/safe/targets' }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
    const screeningButton = wrapper.get('[data-testid="pockets-handoff-screening"]')
    expect(screeningButton.attributes('disabled')).toBeDefined()
    expect(pushMock).not.toHaveBeenCalled()
  })

  it('口袋页：结构响应缺少 protein_id 时也按归属未确认清理旧参数', async () => {
    setRoute(
      '/structures/s-1/pockets',
      { structureId: 's-1' },
      { project_id: 'project-wrong', file_id: 'file-old', redirect: '/projects/safe/targets' }
    )
    apiMocks.listPockets.mockResolvedValue({ data: { items: [] } })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: '' } })

    const wrapper = mountPage(Pockets)
    await flushPromises()

    expect(apiMocks.getProtein).not.toHaveBeenCalled()
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1/pockets',
      query: { redirect: '/projects/safe/targets' }
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
    expect(bannerReason(wrapper)).toBe('targets.project.ownerChainIncomplete')
  })

  it('口袋页：蛋白响应缺少 target_id 时也按归属未确认清理旧参数', async () => {
    setRoute(
      '/structures/s-1/pockets',
      { structureId: 's-1' },
      { project_id: 'project-wrong', file_id: 'file-old' }
    )
    apiMocks.listPockets.mockResolvedValue({ data: { items: [] } })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: '' } })

    const wrapper = mountPage(Pockets)
    await flushPromises()

    expect(apiMocks.getTarget).not.toHaveBeenCalled()
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/structures/s-1/pockets',
      query: {}
    })
    expect(bannerProps(wrapper)).toEqual({
      projectId: '',
      mismatch: 'false',
      ownershipUnknown: 'true'
    })
    expect(bannerReason(wrapper)).toBe('targets.project.ownerChainIncomplete')
  })

  it('同路径仅改变查询参数时按已验证归属重新校正，重复键规范为单值，离开资源不覆盖下一页', async () => {
    setRoute('/targets/t-1', { targetId: 't-1' }, { project_id: 'project-real' })
    apiMocks.getTarget.mockResolvedValue({
      data: {
        id: 't-1',
        project_id: 'project-real',
        name: 'EGFR',
        target_type: 'PROTEIN',
        created_at: '2026-01-01T00:00:00',
        proteins: []
      }
    })
    replaceMock.mockImplementation((request: { query?: Record<string, unknown> }) => {
      if (request && request.query) {
        routeState.query = { ...request.query }
      }
    })
    const wrapper = mountPage(Detail)
    await flushPromises()
    replaceMock.mockClear()

    // 同路径被 push 了别的项目 + 旧文件参数
    routeState.query = { project_id: 'project-wrong', file_id: 'file-old' }
    await flushPromises()
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { project_id: 'project-real' }
    })
    expect(routeState.query).toEqual({ project_id: 'project-real' })
    expect(bannerProps(wrapper).projectId).toBe('project-real')

    // 重复 project_id 键时规范为单一已验证项目
    replaceMock.mockClear()
    routeState.query = { project_id: ['project-real', 'project-wrong'] }
    await flushPromises()
    expect(replaceMock).toHaveBeenCalledWith({
      path: '/targets/t-1',
      query: { project_id: 'project-real' }
    })
    expect(routeState.query).toEqual({ project_id: 'project-real' })

    // 离开资源后不再改写下一页查询
    replaceMock.mockClear()
    routeState.path = '/projects/project-real/targets'
    routeState.query = { project_id: 'project-wrong' }
    await flushPromises()
    expect(replaceMock).not.toHaveBeenCalled()
  })

  it('请求错误优先展示后端业务原因，传输超时回退本地兜底', async () => {
    setRoute('/structures/s-1/pockets', { structureId: 's-1' }, { project_id: 'project-wrong' })
    apiMocks.listPockets.mockResolvedValue({ data: { items: [] } })
    apiMocks.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    apiMocks.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1' } })
    apiMocks.getTarget.mockRejectedValue({
      response: { data: { message: '项目成员校验失败' } }
    })

    const first = mountPage(Pockets)
    await flushPromises()
    expect(bannerReason(first)).toBe('项目成员校验失败')

    apiMocks.getTarget.mockRejectedValue({
      isAxiosError: true,
      code: 'ECONNABORTED',
      message: 'timeout of 30000ms exceeded'
    })
    const second = mountPage(Pockets)
    await flushPromises()
    expect(bannerReason(second)).toBe('targets.project.contextError')
  })

  it('靶点列表：只展示当前项目的记录，切换项目后忽略旧请求', async () => {
    setRoute('/projects/project-a/targets', { projectId: 'project-a' })
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    apiMocks.listTargets.mockImplementationOnce(() => first.promise)
    apiMocks.listTargets.mockImplementationOnce(() => second.promise)

    const wrapper = mountPage(List)
    await flushPromises()

    routeState.path = '/projects/project-b/targets'
    routeState.params = { projectId: 'project-b' }
    await flushPromises()

    second.resolve({
      data: {
        items: [
          { id: 't-b', project_id: 'project-b', name: 'Target-B', target_type: 'PROTEIN' }
        ],
        total: 1
      }
    })
    await flushPromises()
    first.resolve({
      data: {
        items: [
          { id: 't-a', project_id: 'project-a', name: 'Target-A', target_type: 'PROTEIN' }
        ],
        total: 1
      }
    })
    await flushPromises()

    expect(apiMocks.listTargets).toHaveBeenNthCalledWith(1, 'project-a', { page: 1, page_size: 20 })
    expect(apiMocks.listTargets).toHaveBeenNthCalledWith(2, 'project-b', { page: 1, page_size: 20 })
    expect(wrapper.text()).toContain('Target-B')
    expect(wrapper.text()).not.toContain('Target-A')
  })

  it('靶点列表：过滤掉不属于当前项目的异常记录', async () => {
    setRoute('/projects/project-a/targets', { projectId: 'project-a' })
    apiMocks.listTargets.mockResolvedValue({
      data: {
        items: [
          { id: 't-a', project_id: 'project-a', name: 'Owned-A', target_type: 'PROTEIN' },
          { id: 't-x', project_id: 'project-other', name: 'Foreign-X', target_type: 'PROTEIN' }
        ],
        total: 2
      }
    })

    const wrapper = mountPage(List)
    await flushPromises()

    expect(wrapper.text()).toContain('Owned-A')
    expect(wrapper.text()).not.toContain('Foreign-X')
  })
})
