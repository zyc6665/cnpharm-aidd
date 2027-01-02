import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Assets from './Assets.vue'
import type { TypedArtifact } from '@/types/artifacts'

const mockRoute = reactive({
  params: { projectId: 'project-1' } as Record<string, string>,
  query: {} as Record<string, string>,
})

const api = vi.hoisted(() => ({
  getAllProjectArtifacts: vi.fn(),
  uploadProjectArtifact: vi.fn(),
  updateArtifact: vi.fn(),
  getTaskList: vi.fn(),
  getProjectTargetLibrary: vi.fn(),
  updateStructure: vi.fn(),
  getProjectOverview: vi.fn(),
}))

const feedback = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

const downloadSpy = vi.hoisted(() => vi.fn())

vi.mock('@/api/artifacts', () => ({
  getAllProjectArtifacts: api.getAllProjectArtifacts,
  uploadProjectArtifact: api.uploadProjectArtifact,
  updateArtifact: api.updateArtifact,
  buildArtifactVersionDownloadUrl: (artifactId: string, versionId: string) =>
    `/api/v1/artifacts/${artifactId}/versions/${versionId}/download`,
}))

vi.mock('@/api/tasks', () => ({
  getTaskList: api.getTaskList,
}))

vi.mock('@/api/targets', () => ({
  getProjectTargetLibrary: api.getProjectTargetLibrary,
  updateStructure: api.updateStructure,
}))

vi.mock('@/api/projects', () => ({
  getProjectOverview: api.getProjectOverview,
}))

vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: downloadSpy,
}))

vi.mock('ant-design-vue', () => ({
  message: feedback,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => mockRoute,
}))

const ATableStub = {
  props: ['columns', 'dataSource', 'rowKey', 'pagination', 'size'],
  template: `<div class="a-table">
    <div v-for="(record, index) in dataSource" :key="index" class="a-table-row">
      <span v-for="column in columns" :key="column.key" class="a-table-td">
        <slot name="bodyCell" :column="column" :record="record" :index="index" />
        <template v-if="column.dataIndex">{{ record[column.dataIndex] }}</template>
      </span>
    </div>
  </div>`,
}

const AModalStub = {
  props: ['open', 'title', 'confirmLoading', 'okText'],
  emits: ['update:open', 'ok', 'cancel'],
  template: `<div v-if="open">
    <button type="button" class="modal-ok" @click="$emit('ok')">{{ okText }}</button>
    <slot />
  </div>`,
}

const AInputStub = {
  props: ['value', 'maxlength', 'placeholder'],
  emits: ['update:value', 'pressEnter'],
  template: `<input
    :value="value"
    :maxlength="maxlength"
    :placeholder="placeholder"
    @input="$emit('update:value', $event.target.value)"
    @keydown.enter="$emit('pressEnter')"
  />`,
}

const ASelectStub = {
  props: ['value', 'options', 'placeholder', 'allowClear'],
  emits: ['update:value'],
  template: `<select :value="value">
    <option v-for="option in options" :key="option.value" :value="option.value">
      {{ option.label }}
    </option>
  </select>`,
}

const PassThrough = { template: '<div><slot /></div>' }
const CollapsePanelStub = {
  template: '<section><slot name="header" /><slot name="extra" /><slot /></section>',
}

const CollapseStub = {
  props: ['activeKey'],
  emits: ['update:activeKey'],
  template: `<div class="a-collapse" :data-active-keys="Array.isArray(activeKey) ? activeKey.join(',') : String(activeKey || '')"><slot /></div>`,
}

const stubs = {
  ATable: ATableStub,
  AModal: AModalStub,
  AInput: AInputStub,
  ASelect: ASelectStub,
  ACollapse: CollapseStub,
  ACollapsePanel: CollapsePanelStub,
  ATabs: {
    props: ['activeKey'],
    emits: ['update:activeKey'],
    template: '<div class="a-tabs"><slot /></div>',
  },
  ATabPane: {
    props: ['tab'],
    template: '<span class="a-tab-pane">{{ tab }}</span>',
  },
  ASpace: PassThrough,
  ACard: PassThrough,
  AForm: PassThrough,
  AFormItem: PassThrough,
  AAlert: {
    props: ['message'],
    template: '<div><span>{{ message }}</span><slot name="description" /><slot name="action" /><slot /></div>',
  },
  ASpin: PassThrough,
  ATag: PassThrough,
  AEmpty: true,
  AppPageHeader: { template: '<div><slot name="actions" /><slot /></div>' },
  AppEmptyState: { template: '<div class="empty-state-stub"><slot /></div>' },
  AppInlineError: true,
  ProjectViewSwitcher: true,
  ProjectWorkspaceNav: true,
  SkeletonList: true,
  RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' },
  AButton: {
    props: ['disabled'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="!disabled && $emit(\'click\')"><slot /></button>',
  },
}

function makeArtifact(overrides: Partial<TypedArtifact> = {}): TypedArtifact {
  return {
    id: 'artifact-1',
    project_id: 'project-1',
    artifact_type: 'protein_structure',
    semantic_type: 'protein_structure',
    standard_type: 'protein_structure',
    standard_version: 1,
    name: 'EGFR 口袋',
    latest_version: {
      id: 'version-1',
      version: 1,
      filename: 'egfr.pdb',
      size_bytes: 2048,
      sha256: 'a'.repeat(64),
      status: 'available',
      created_at: '2026-11-01T00:00:00Z',
    },
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  }
}

type AssetsVm = {
  artifacts: TypedArtifact[]
  activeCategory: string
  renameArtifactName: string
  renameArtifactVisible: boolean
}

function mountAssets() {
  return mount(Assets, {
    global: { stubs },
  })
}

async function mountLoadedAssets() {
  const wrapper = mountAssets()
  await flushPromises()
  return wrapper
}

describe('Assets 数据空间产物重命名', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [makeArtifact()], total: 1 },
    })
    api.getTaskList.mockResolvedValue({ data: { items: [] } })
    api.getProjectTargetLibrary.mockResolvedValue({ data: { structures: [], pockets: [] } })
    api.updateStructure.mockResolvedValue({
      data: { id: 'struct-1', protein_id: 'prot-1', source_type: 'IMPORTED', display_name: 'EGFR-3HTB', filename: '3htb.pdb' },
    })
    api.getProjectOverview.mockResolvedValue({
      data: { project: { id: 'project-1', name: '项目', role: 'owner' } },
    })
    api.updateArtifact.mockResolvedValue({
      data: makeArtifact({ name: '新的 EGFR 口袋' }),
    })
  })

  it('点击重命名按钮打开弹窗并预填当前名称', async () => {
    const wrapper = await mountLoadedAssets()

    await wrapper.find('[data-testid="assets-rename-artifact-btn"]').trigger('click')

    expect(wrapper.find('[data-testid="assets-rename-artifact-modal"]').exists()).toBe(true)
    expect(
      (wrapper.find('[data-testid="assets-rename-name-input"]').element as HTMLInputElement).value
    ).toBe('EGFR 口袋')
  })

  it('提交重命名调用 updateArtifact 并即时更新本地列表中的名称', async () => {
    const wrapper = await mountLoadedAssets()
    await wrapper.find('[data-testid="assets-rename-artifact-btn"]').trigger('click')
    await wrapper.find('[data-testid="assets-rename-name-input"]').setValue('  新的 EGFR 口袋  ')
    await wrapper.find('[data-testid="assets-rename-artifact-modal"] .modal-ok').trigger('click')
    await flushPromises()

    expect(api.updateArtifact).toHaveBeenCalledWith('artifact-1', { name: '新的 EGFR 口袋' })
    expect((wrapper.vm as unknown as AssetsVm).artifacts[0]?.name).toBe('新的 EGFR 口袋')
    expect(wrapper.text()).toContain('新的 EGFR 口袋')
    expect(feedback.success).toHaveBeenCalledWith('compounds.dataSpaceRenameSuccess')
    expect((wrapper.vm as unknown as AssetsVm).renameArtifactVisible).toBe(false)
  })

  it('空白名称不会提交重命名，并提示校验错误', async () => {
    const wrapper = await mountLoadedAssets()
    await wrapper.find('[data-testid="assets-rename-artifact-btn"]').trigger('click')
    await wrapper.find('[data-testid="assets-rename-name-input"]').setValue('   ')
    await wrapper.find('[data-testid="assets-rename-artifact-modal"] .modal-ok').trigger('click')
    await flushPromises()

    expect(api.updateArtifact).not.toHaveBeenCalled()
    expect(feedback.warning).toHaveBeenCalledWith('compounds.dataSpaceRenameRequired')
    expect((wrapper.vm as unknown as AssetsVm).renameArtifactVisible).toBe(true)
  })

  it('在蛋白与结构 Tab 中聚合展示靶点库结构并支持重命名同步', async () => {
    api.getProjectTargetLibrary.mockResolvedValue({
      data: {
        structures: [
          {
            target_id: 't1',
            target_name: 'EGFR',
            protein_id: 'prot-1',
            protein_name: 'EGFR kinase',
            structure: {
              id: 'struct-1',
              protein_id: 'prot-1',
              source_type: 'IMPORTED',
              filename: '3htb.pdb',
              display_name: null,
              prepared_file_id: 'prep-1',
              plddt_mean: null,
              model: { name: null, version: null },
              tool: { name: null, version: null },
              created_at: '2026-11-11T10:50:00Z',
              updated_at: '2026-11-11T10:50:00Z',
            },
          },
        ],
        pockets: [],
      },
    })

    const wrapper = await mountLoadedAssets()
    expect(api.getProjectTargetLibrary).toHaveBeenCalledTimes(1)
    ;(wrapper.vm as unknown as AssetsVm).activeCategory = 'protein'
    await flushPromises()

    expect(wrapper.find('[data-testid="assets-structure-table"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('3htb.pdb')

    await wrapper.find('[data-testid="assets-rename-structure-btn"]').trigger('click')
    await wrapper.find('[data-testid="assets-rename-name-input"]').setValue('EGFR-3HTB')
    await wrapper.find('[data-testid="assets-rename-artifact-modal"] .modal-ok').trigger('click')
    await flushPromises()

    expect(api.updateStructure).toHaveBeenCalledWith('struct-1', { display_name: 'EGFR-3HTB' })
    expect(feedback.success).toHaveBeenCalledWith('compounds.dataSpaceRenameStructureSuccess')
  })

  it('手动上传按业务类型分区域，多次同类工具运行合并为一个面板', async () => {
    api.getAllProjectArtifacts.mockResolvedValue({
      data: {
        items: [
          makeArtifact({ id: 'm-1', name: 'egfr.pdb', artifact_type: 'protein_structure' }),
          makeArtifact({ id: 'm-2', name: 'ligands.sdf', artifact_type: 'ligand_structure' }),
          makeArtifact({
            id: 'd-1',
            name: 'dock-out-1',
            artifact_type: 'ligand_structure',
            latest_version: {
              id: 'vd-1',
              version: 1,
              filename: 'pose1.sdf',
              size_bytes: 100,
              sha256: 'b'.repeat(64),
              status: 'available',
              source_task_id: 'task-1',
              created_at: '2026-11-02T00:00:00Z',
            },
          }),
          makeArtifact({
            id: 'd-2',
            name: 'dock-out-2',
            artifact_type: 'ligand_structure',
            latest_version: {
              id: 'vd-2',
              version: 1,
              filename: 'pose2.sdf',
              size_bytes: 100,
              sha256: 'c'.repeat(64),
              status: 'available',
              source_task_id: 'task-2',
              created_at: '2026-11-03T00:00:00Z',
            },
          }),
        ],
        total: 4,
      },
    })
    api.getTaskList.mockResolvedValue({
      data: {
        items: [
          {
            id: 'task-1',
            name: 'EGFR 对接轮次 1',
            tool_name: 'AutoDock Vina',
            created_at: '2026-11-02T00:00:00Z',
          },
          {
            id: 'task-2',
            name: 'EGFR 对接轮次 2',
            tool_name: 'AutoDock Vina',
            created_at: '2026-11-03T00:00:00Z',
          },
        ],
      },
    })

    const wrapper = await mountLoadedAssets()
    // 手动上传按蛋白 / 小分子分出两个子区域
    expect(wrapper.find('[data-testid="assets-subsection-manual-protein"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assets-subsection-manual-small_molecule"]').exists()).toBe(true)
    // 两次 AutoDock Vina 运行合并到一个面板（2 个子区块），不再拆成 2 个顶层折叠栏
    expect(wrapper.find('[data-testid="assets-subsection-task-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assets-subsection-task-2"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="assets-artifact-folders"] > section').length).toBe(2)
  })

  it('上传弹窗按当前 Tab 预设类型、动态切换格式提示并支持可选显示名称', async () => {
    api.uploadProjectArtifact.mockResolvedValue({
      data: makeArtifact({ id: 'uploaded-1', artifact_type: 'ligand_structure', name: 'raw.sdf' }),
    })
    const wrapper = await mountLoadedAssets()
    ;(wrapper.vm as unknown as AssetsVm).activeCategory = 'small_molecule'
    await flushPromises()

    await wrapper.find('[data-testid="assets-upload-artifact-open"]').trigger('click')
    await flushPromises()

    const typeSelect = wrapper.find('[data-testid="assets-upload-type-select"]')
    expect((typeSelect.element as HTMLSelectElement).value).toBe('ligand_structure')
    expect(wrapper.find('[data-testid="assets-upload-format-hint"]').text()).toBe(
      'compounds.dataSpaceUploadFormatHint'
    )

    // 切换到蛋白结构后，格式提示切换为蛋白说明，不再误导小分子拆分
    ;(wrapper.vm as unknown as { artifactUploadType: string }).artifactUploadType = 'protein_structure'
    await flushPromises()
    expect(wrapper.find('[data-testid="assets-upload-format-hint"]').text()).toBe(
      'compounds.dataSpaceUploadFormatHintProtein'
    )

    // 填写可选显示名称并在上传成功后调用 updateArtifact
    const file = new File(['ATOM'], 'egfr.pdb')
    ;(wrapper.vm as unknown as { artifactUploadFile: File | null }).artifactUploadFile = file
    await wrapper.find('[data-testid="assets-upload-name-input"]').setValue('  EGFR 3HTB 野生型  ')
    await wrapper.find('[data-testid="assets-upload-artifact-modal"] .modal-ok').trigger('click')
    await flushPromises()

    expect(api.uploadProjectArtifact).toHaveBeenCalledTimes(1)
    expect(api.updateArtifact).toHaveBeenCalledWith('uploaded-1', { name: 'EGFR 3HTB 野生型' })
  })

  it('靶点库聚合接口失败时显式展示告警提示，不静默吞错', async () => {
    api.getProjectTargetLibrary.mockRejectedValue(new Error('network error'))
    const wrapper = await mountLoadedAssets()

    expect(wrapper.find('[data-testid="assets-target-library-error"]').exists()).toBe(true)
  })

  it('同屏只保留一个主上传入口：非空态在页头、空态在空状态区', async () => {
    const wrapper = await mountLoadedAssets()
    expect(wrapper.find('[data-testid="assets-upload-artifact-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assets-empty-upload"]').exists()).toBe(false)
    // 主工具栏不再挂载全局混合的小分子格式提示（提示仅在上传弹窗内按类型动态显示）
    expect(wrapper.find('[data-testid="assets-format-hint"]').exists()).toBe(false)
    wrapper.unmount()

    api.getAllProjectArtifacts.mockResolvedValue({ data: { items: [], total: 0 } })
    const emptyWrapper = await mountLoadedAssets()
    expect(emptyWrapper.find('[data-testid="assets-upload-artifact-open"]').exists()).toBe(false)
    expect(emptyWrapper.find('[data-testid="assets-empty-upload"]').exists()).toBe(true)
  })

  it('无写权限时不展示上传、重命名等编辑操作并给出只读说明', async () => {
    api.getProjectOverview.mockResolvedValue({
      data: { project: { id: 'project-1', name: '项目', role: 'viewer' } },
    })
    const wrapper = await mountLoadedAssets()

    expect(wrapper.find('[data-testid="assets-upload-artifact-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assets-rename-artifact-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assets-readonly-hint"]').exists()).toBe(true)
    // 只读用户仍可下载产物。
    expect(wrapper.text()).toContain('common.download')
  })

  it('项目概览请求失败时提示重试，而非静默误判为只读角色', async () => {
    api.getProjectOverview.mockRejectedValue(new Error('500'))
    const wrapper = await mountLoadedAssets()

    expect(wrapper.find('[data-testid="assets-role-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assets-readonly-hint"]').exists()).toBe(false)
  })

  it('请求产物列表时传入 include_versions=true，并将同一产物跨运行版本拆为工具内两级折叠且默认仅展开最新一次', async () => {
    const sharedArtifact = makeArtifact({
      id: 'gen-ligands',
      name: 'ligands',
      artifact_type: 'ligand_structure',
      latest_version: {
        id: 'ver-2',
        version: 2,
        filename: 'run2.sdf',
        size_bytes: 200,
        sha256: '2'.repeat(64),
        status: 'available',
        source_task_id: 'task-new',
        created_at: '2026-11-05T00:00:00Z',
      },
      versions: [
        {
          id: 'ver-1',
          version: 1,
          filename: 'run1.sdf',
          size_bytes: 180,
          sha256: '1'.repeat(64),
          status: 'available',
          source_task_id: 'task-old',
          created_at: '2026-11-01T00:00:00Z',
        },
        {
          id: 'ver-2',
          version: 2,
          filename: 'run2.sdf',
          size_bytes: 200,
          sha256: '2'.repeat(64),
          status: 'available',
          source_task_id: 'task-new',
          created_at: '2026-11-05T00:00:00Z',
        },
      ],
    })
    api.getAllProjectArtifacts.mockResolvedValue({ data: { items: [sharedArtifact], total: 1 } })
    api.getTaskList.mockResolvedValue({
      data: {
        items: [
          { id: 'task-old', name: '分子生成轮次 1', tool_name: 'LDDM', created_at: '2026-11-01T00:00:00Z' },
          { id: 'task-new', name: '分子生成轮次 2', tool_name: 'LDDM', created_at: '2026-11-05T00:00:00Z' },
        ],
      },
    })

    const wrapper = await mountLoadedAssets()
    expect(api.getAllProjectArtifacts).toHaveBeenCalledWith('project-1', { include_versions: true })
    // 唯一产物计数保持 1（Tab 与工具组头部均不因 2 个版本虚高为 2）
    expect(wrapper.find('.a-tab-pane').text()).toContain('(1)')
    const groupHead = wrapper.find('.artifact-folder-head').text()
    expect(groupHead).toContain('2 compounds.dataSpaceRunUnit')
    expect(groupHead).toContain('1 compounds.dataSpaceArtifactUnit')
    // 内层折叠存在 2 次运行，默认仅展开最新 1 次（task-new）
    const runCollapse = wrapper.find('[data-testid="assets-tool-runs-tool:LDDM"]')
    expect(runCollapse.exists()).toBe(true)
    expect(runCollapse.attributes('data-active-keys')).toBe('task-new')
    expect(wrapper.find('[data-testid="assets-subsection-task-old"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assets-subsection-task-new"]').exists()).toBe(true)

    // 用户手动切换展开状态后刷新数据，expandedRunKeys 不应被重置回默认项
    ;(wrapper.vm as unknown as { setExpandedRuns: (k: string, v: string[]) => void }).setExpandedRuns(
      'tool:LDDM',
      ['task-old']
    )
    await (wrapper.vm as unknown as { loadAll: () => Promise<void> }).loadAll()
    await flushPromises()
    expect(wrapper.find('[data-testid="assets-tool-runs-tool:LDDM"]').attributes('data-active-keys')).toBe(
      'task-old'
    )

    // 下载旧轮次时必须指向旧版本 ver-1
    const oldDownloadBtn = wrapper
      .find('[data-testid="assets-subsection-task-old"]')
      .findAll('button')
      .find(btn => btn.text().includes('common.download'))
    expect(oldDownloadBtn).toBeDefined()
    await oldDownloadBtn!.trigger('click')
    expect(downloadSpy).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/gen-ligands/versions/ver-1/download',
      filename: 'run1.sdf',
    })
  })

  it('无 source_task_id 的多版本历史产物主表保持 1 行，可展开内联历史版本并下载旧版本', async () => {
    const legacyArtifact = makeArtifact({
      id: 'legacy-ligands',
      name: 'ligands',
      artifact_type: 'ligand_structure',
      latest_version: {
        id: 'legacy-v2',
        version: 2,
        filename: 'ligands_v2.sdf',
        size_bytes: 200,
        sha256: '2'.repeat(64),
        status: 'available',
        source_task_id: null,
        created_at: '2026-11-05T00:00:00Z',
      },
      versions: [
        {
          id: 'legacy-v1',
          version: 1,
          filename: 'ligands_v1.sdf',
          size_bytes: 150,
          sha256: '1'.repeat(64),
          status: 'available',
          source_task_id: null,
          created_at: '2026-11-01T00:00:00Z',
        },
        {
          id: 'legacy-v2',
          version: 2,
          filename: 'ligands_v2.sdf',
          size_bytes: 200,
          sha256: '2'.repeat(64),
          status: 'available',
          source_task_id: null,
          created_at: '2026-11-05T00:00:00Z',
        },
      ],
    })
    api.getAllProjectArtifacts.mockResolvedValue({ data: { items: [legacyArtifact], total: 1 } })

    const wrapper = await mountLoadedAssets()
    const rows = wrapper.findAll('[data-testid="assets-subsection-manual-small_molecule"] .a-table-row')
    expect(rows.length).toBe(1)
    expect(wrapper.find('[data-testid="assets-history-list-legacy-ligands"]').exists()).toBe(false)

    await wrapper.find('[data-testid="assets-history-toggle-legacy-ligands"]').trigger('click')
    expect(wrapper.find('[data-testid="assets-history-list-legacy-ligands"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('ligands_v1.sdf')

    await wrapper.find('[data-testid="assets-history-download-legacy-ligands-legacy-v1"]').trigger('click')
    expect(downloadSpy).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/legacy-ligands/versions/legacy-v1/download',
      filename: 'ligands_v1.sdf',
    })
  })

  it('多角色文件产物支持展开全部角色并逐个下载，0 字节产物显式标空文件并禁用下载', async () => {
    const trajArtifact = makeArtifact({
      id: 'md-traj',
      name: 'trajectory',
      artifact_type: 'md_trajectory',
      latest_version: {
        id: 'traj-v1',
        version: 1,
        filename: 'topology.pdb',
        size_bytes: 3_761_538,
        sha256: 'a'.repeat(64),
        status: 'available',
        source_task_id: 'task-md',
        created_at: '2026-12-08T06:40:00Z',
        files: [
          {
            id: 'f-1',
            role: 'topology_pdb',
            file_id: 'file-1',
            is_primary: true,
            sort_order: 0,
            filename: 'topology.pdb',
            size_bytes: 3_761_538,
            download_url: '/api/v1/artifacts/md-traj/versions/traj-v1/files/topology_pdb/download',
          },
          {
            id: 'f-2',
            role: 'trajectory_dcd',
            file_id: 'file-2',
            is_primary: false,
            sort_order: 1,
            filename: 'trajectory.dcd',
            size_bytes: 3_428_820,
            download_url: '/api/v1/artifacts/md-traj/versions/traj-v1/files/trajectory_dcd/download',
          },
        ],
      },
    })
    const emptyDockArtifact = makeArtifact({
      id: 'empty-dock',
      name: 'docked_poses',
      artifact_type: 'ligand_structure',
      latest_version: {
        id: 'dock-v1',
        version: 1,
        filename: 'docked_poses.sdf',
        size_bytes: 0,
        sha256: 'e'.repeat(64),
        status: 'available',
        source_task_id: 'task-vina',
        created_at: '2026-11-11T05:03:00Z',
      },
    })
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [trajArtifact, emptyDockArtifact], total: 2 },
    })
    api.getTaskList.mockResolvedValue({
      data: {
        items: [
          { id: 'task-md', name: 'MD 模拟', tool_name: 'GROMACS', created_at: '2026-12-08T06:40:00Z' },
          { id: 'task-vina', name: 'Vina 对接', tool_name: 'AutoDock Vina', created_at: '2026-11-11T05:03:00Z' },
        ],
      },
    })

    const wrapper = await mountLoadedAssets()
    // 1) 多角色文件产物展示文件数与体积，并可展开下载 trajectory.dcd
    expect(wrapper.text()).toContain('3.59 MB')
    const toggleBtn = wrapper.find('[data-testid="assets-files-toggle-md-traj:traj-v1"]')
    expect(toggleBtn.exists()).toBe(true)
    expect(toggleBtn.attributes('aria-expanded')).toBe('false')
    await toggleBtn.trigger('click')
    expect(toggleBtn.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="assets-files-list-md-traj:traj-v1"]').exists()).toBe(true)
    await wrapper.find('[data-testid="assets-file-download-md-traj:traj-v1-trajectory_dcd"]').trigger('click')
    expect(downloadSpy).toHaveBeenCalledWith({
      url: '/api/v1/artifacts/md-traj/versions/traj-v1/files/trajectory_dcd/download',
      filename: 'trajectory.dcd',
    })

    // 2) 0 字节产物显式标空文件并禁用主下载按钮
    const emptyTag = wrapper.find('[data-testid="assets-empty-file-tag"]')
    expect(emptyTag.exists()).toBe(true)
    const vinaSection = wrapper.find('[data-testid="assets-subsection-task-vina"]')
    const vinaDownloadBtn = vinaSection.findAll('button').find(btn => btn.text().includes('common.download'))
    expect(vinaDownloadBtn).toBeDefined()
    expect(vinaDownloadBtn!.attributes('disabled')).toBeDefined()
    downloadSpy.mockClear()
    await vinaDownloadBtn!.trigger('click')
    expect(downloadSpy).not.toHaveBeenCalled()
  })

  it('大体积产物按 GB 展示，且 summary_json.empty_file=true 时亦禁用下载并显示空文件标签', async () => {
    const bigTraj = makeArtifact({
      id: 'big-traj',
      name: 'long_trajectory',
      artifact_type: 'md_trajectory',
      latest_version: {
        id: 'big-v1',
        version: 1,
        filename: 'long.dcd',
        size_bytes: 1_610_612_736, // 1.50 GB
        sha256: '1'.repeat(64),
        status: 'available',
        source_task_id: null,
        created_at: '2026-12-10T00:00:00Z',
      },
    })
    const flaggedEmpty = makeArtifact({
      id: 'flagged-empty',
      name: 'empty_by_summary',
      artifact_type: 'ligand_structure',
      latest_version: {
        id: 'flagged-v1',
        version: 1,
        filename: 'empty.sdf',
        size_bytes: 12,
        summary_json: { empty_file: true },
        sha256: '2'.repeat(64),
        status: 'available',
        source_task_id: null,
        created_at: '2026-12-10T00:00:00Z',
      },
    })
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [bigTraj, flaggedEmpty], total: 2 },
    })

    const wrapper = await mountLoadedAssets()
    expect(wrapper.text()).toContain('1.50 GB')
    const emptySection = wrapper.find('[data-testid="assets-subsection-manual-small_molecule"]')
    expect(emptySection.find('[data-testid="assets-empty-file-tag"]').exists()).toBe(true)
    const downloadBtn = emptySection.findAll('button').find(btn => btn.text().includes('common.download'))
    expect(downloadBtn).toBeDefined()
    expect(downloadBtn!.attributes('disabled')).toBeDefined()
  })

  it('携带 artifact_id 与 version_id 进入时展示定位提示条并提供三维查看/下载入口', async () => {
    mockRoute.query = { artifact_id: 'art-focus', version_id: 'ver-focus-1' }
    const focused = makeArtifact({
      id: 'art-focus',
      name: '3htb_jz4.sdf',
      artifact_type: 'ligand_structure',
      latest_version: {
        id: 'ver-focus-1',
        version: 1,
        filename: '3htb_jz4.sdf',
        size_bytes: 1920,
        sha256: 'a'.repeat(64),
        status: 'available',
        source_task_id: null,
        created_at: '2026-12-08T14:34:00Z',
      },
    })
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [focused], total: 1 },
    })

    const wrapper = await mountLoadedAssets()
    const banner = wrapper.find('[data-testid="assets-focused-artifact-banner"]')
    expect(banner.exists()).toBe(true)
    const viewerLink = wrapper.find('[data-testid="assets-focused-viewer-link"]')
    expect(viewerLink.exists()).toBe(true)
    expect(viewerLink.attributes('href')).toBe(
      '/viewer?project_id=project-1&artifact_id=art-focus&version_id=ver-focus-1'
    )
    mockRoute.query = {}
  })
})
