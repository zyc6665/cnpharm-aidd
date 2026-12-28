import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Assets from './Assets.vue'
import type { TypedArtifact } from '@/types/artifacts'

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

vi.mock('ant-design-vue', () => ({
  message: feedback,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { projectId: 'project-1' } }),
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

const stubs = {
  ATable: ATableStub,
  AModal: AModalStub,
  AInput: AInputStub,
  ASelect: ASelectStub,
  ACollapse: PassThrough,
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
  AAlert: PassThrough,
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
    emits: ['click'],
    template: '<button type="button" @click="$emit(\'click\')"><slot /></button>',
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
    expect(wrapper.find('[data-testid="assets-format-hint"]').exists()).toBe(true)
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
})
