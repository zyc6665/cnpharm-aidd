import { flushPromises, mount } from '@vue/test-utils'
import type { UploadFile } from 'ant-design-vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtifactVersion, TypedArtifact } from '@/types/artifacts'
import StandardArtifactInputs from './StandardArtifactInputs.vue'
import ToolInputSourceSelector from './ToolInputSourceSelector.vue'
import i18n from '@/locales'

const artifactsApi = vi.hoisted(() => ({
  getProjectArtifacts: vi.fn(),
}))

const tasksApi = vi.hoisted(() => ({
  fetchAllProjectTaskNames: vi.fn(),
}))

vi.mock('@/api/artifacts', () => ({
  getProjectArtifacts: artifactsApi.getProjectArtifacts,
}))

vi.mock('@/api/tasks', () => ({
  fetchAllProjectTaskNames: tasksApi.fetchAllProjectTaskNames,
}))

function makeArtifact(overrides: Partial<TypedArtifact> = {}): TypedArtifact {
  return {
    id: 'artifact-1',
    project_id: 'project-1',
    artifact_type: 'molecule_table',
    semantic_type: 'molecule_table@1',
    standard_type: 'molecule_table',
    standard_version: 1,
    name: 'molecules.csv',
    latest_version: {
      id: 'version-1',
      version: 1,
      filename: 'molecules.csv',
      content_type: 'text/csv',
      size_bytes: 123,
      sha256: 'abc',
      status: 'available',
      created_at: '2026-09-10T00:00:00Z',
    },
    created_at: '2026-09-10T00:00:00Z',
    updated_at: '2026-09-10T00:00:00Z',
    ...overrides,
  }
}

const stubs = {
  ArtifactFilePicker: {
    props: ['accept', 'uploadList'],
    emits: ['update:uploadList'],
    template: '<button type="button" class="artifact-picker" :data-accept="accept" @click="$emit(\'update:uploadList\', [{ name: \'molecules.csv\' }])">pick</button>',
  },
  AFormItem: { props: ['label', 'extra'], template: '<label><span class="label">{{ label }}</span><slot /></label>' },
  ASelect: {
    props: ['value'],
    emits: ['change'],
    template: '<select class="artifact-select" :value="value" @change="$emit(\'change\', $event.target.value)"><slot /></select>',
  },
  ASelectOption: { props: ['value'], template: '<option :value="value"><slot /></option>' },
  LibraryMoleculeSelect: {
    props: ['artifact', 'projectArtifacts'],
    emits: ['select'],
    data: () => ({
      payload: {
        file: new File(['mol-1\n$$$$\n'], 'mol-1.sdf', { type: 'chemical/x-mdl-sdfile' }),
        row: { moleculeId: 'mol-1' },
      },
    }),
    template:
      '<button type="button" class="library-molecule-stub" @click="$emit(\'select\', payload)">library</button>',
  },
}

function makeVersion(
  id: string,
  version: number,
  overrides: Partial<ArtifactVersion> = {}
): ArtifactVersion {
  return {
    id,
    version,
    filename: `target-v${version}.pdb`,
    content_type: 'chemical/x-pdb',
    size_bytes: 123,
    sha256: `sha-${version}`,
    status: 'available',
    created_at: `2026-09-0${version}T00:00:00Z`,
    source_task_id: `task-${version}`,
    files: [
      {
        id: `file-${version}`,
        role: 'primary',
        file_id: `file-${version}`,
        is_primary: true,
        sort_order: 0,
        filename: `target-v${version}.pdb`,
        download_url: `/api/v1/artifacts/artifact-multi/versions/${id}/files/primary/download`,
      },
    ],
    ...overrides,
  }
}

function makeMultiVersionArtifact(
  overrides: Partial<TypedArtifact> = {}
): TypedArtifact & { latest_version_id: string } {
  const v1 = makeVersion('version-1', 1, { source_task_id: 'task-A' })
  const v2 = makeVersion('version-2', 2, { source_task_id: 'task-B' })
  return {
    ...makeArtifact({
      id: 'artifact-multi',
      name: 'multi target',
      artifact_type: 'protein_structure@1',
      semantic_type: 'protein_structure@1',
      standard_type: 'protein_structure',
    }),
    latest_version: v1,
    latest_version_id: 'version-1',
    versions: [v2, v1],
    ...overrides,
  } as TypedArtifact & { latest_version_id: string }
}

function createTestRouter(initialPath: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tools/:id', name: 'ToolDetail', component: { template: '<div />' } },
    ],
  })
  return router.push(initialPath).then(() => router.isReady()).then(() => router)
}

describe('StandardArtifactInputs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [] } })
    tasksApi.fetchAllProjectTaskNames.mockResolvedValue({})
  })

  it('renders direct upload controls without a project context', async () => {
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'molecules', type: 'molecule_table@1', required: true }],
        currentProjectId: undefined,
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolId: 'tool-1',
        toolSlug: 'molp-pc',
      },
      global: { plugins: [i18n], stubs },
    })

    expect(wrapper.text()).not.toContain('Tool Package')
    expect(wrapper.text()).not.toContain('molecule_table@1')
    expect(wrapper.find('.artifact-select').exists()).toBe(false)
    expect(wrapper.find('[data-testid="standard-artifact-project-hint"]').exists()).toBe(true)
    expect(wrapper.find('.artifact-picker').attributes('data-accept')).toBe('.csv,.json,.smi,.txt')

    await wrapper.find('.artifact-picker').trigger('click')

    expect(wrapper.emitted('update-upload-list')).toEqual([
      ['molecules', [{ name: 'molecules.csv' } as UploadFile]],
    ])
  })

  it('renders project file options without exposing contract types', async () => {
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'molecules', type: 'molecule_table@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [
          makeArtifact(),
          makeArtifact({
            id: 'artifact-2',
            artifact_type: 'protein_structure',
            standard_type: 'protein_structure',
            semantic_type: 'protein_structure@1',
            latest_version: { ...makeArtifact().latest_version, id: 'version-2' },
          }),
        ],
        loading: false,
        selectedArtifacts: { molecules: makeArtifact() },
        uploadLists: { molecules: [] },
        toolId: 'tool-1',
        toolSlug: 'molp-pc',
      },
      global: { plugins: [i18n], stubs },
    })

    expect(wrapper.findAll('option')).toHaveLength(1)
    expect(wrapper.text()).toContain('molecules.csv')
    expect(wrapper.text()).not.toContain('molecule_table@1')

    await wrapper.find('[data-testid="standard-artifact-select"]').setValue('artifact-1')

    expect(wrapper.emitted('select-artifact')).toEqual([['molecules', 'version-1']])
  })

  it('hides the empty-project hint when artifact loading failed', () => {
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'molecules', type: 'molecule_table@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        projectArtifactsError: true,
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolId: 'tool-1',
        toolSlug: 'molp-pc',
      },
      global: { plugins: [i18n], stubs },
    })

    expect(wrapper.find('[data-testid="standard-artifact-empty"]').exists()).toBe(false)
  })

  it('materializes a selected library molecule as a single upload file', async () => {
    const base = makeArtifact()
    const library = makeArtifact({
      id: 'library-1',
      artifact_type: 'ligand_structure',
      semantic_type: 'ligand_structure@1',
      standard_type: 'ligand_structure',
      latest_version: {
        ...base.latest_version,
        id: 'library-version-1',
        summary_json: { molecule_count: 2, ligand_id: 'library:source-1' },
      },
    })

    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'fragment', type: 'ligand_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [library],
        loading: false,
        selectedArtifacts: { fragment: library },
        uploadLists: {},
        toolId: 'tool-1',
        toolSlug: 'lddm',
      },
      global: { plugins: [i18n], stubs },
    })

    expect(wrapper.find('.library-molecule-stub').exists()).toBe(true)
    await wrapper.find('.library-molecule-stub').trigger('click')

    const emitted = wrapper.emitted('update-upload-list')
    expect(emitted).toHaveLength(1)
    expect(emitted?.[0]?.[0]).toBe('fragment')
    const files = emitted?.[0]?.[1] as UploadFile[] | undefined
    const file = files?.[0]
    expect(file?.name).toBe('mol-1.sdf')
    expect(file?.status).toBe('done')
    expect(file?.originFileObj).toBeInstanceOf(File)
  })

  it('only shows supported sources and clears the previous source inputs on switch', async () => {
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'molecules', type: 'molecule_table@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [makeArtifact()],
        loading: false,
        selectedArtifacts: { molecules: makeArtifact() },
        uploadLists: { molecules: [] },
        toolId: 'tool-1',
        toolSlug: 'molp-pc',
      },
      global: { plugins: [i18n], stubs },
    })
    expect(wrapper.find('.artifact-select').exists()).toBe(true)
    expect(wrapper.find('.artifact-picker').exists()).toBe(false)

    const selector = wrapper.getComponent(ToolInputSourceSelector)
    selector.vm.$emit('update:modelValue', 'upload')
    selector.vm.$emit('change', 'upload', 'project')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('select-artifact')).toContainEqual(['molecules', undefined])
    expect(wrapper.find('.artifact-picker').exists()).toBe(true)
    expect(wrapper.find('.artifact-select').exists()).toBe(false)

    selector.vm.$emit('update:modelValue', 'project')
    selector.vm.$emit('change', 'project', 'upload')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update-upload-list')).toContainEqual(['molecules', []])
    expect(wrapper.emitted('clear-example')).toContainEqual(['molecules'])
  })

  it('U44 loads versions with include_versions=true and lists pointer-based version details', async () => {
    const artifact = makeMultiVersionArtifact()
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [artifact] } })
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()

    expect(artifactsApi.getProjectArtifacts).toHaveBeenCalledWith('project-1', {
      include_versions: true,
      page: 1,
      page_size: 100,
    })
    expect(wrapper.find('[data-testid="standard-artifact-select"]').exists()).toBe(true)

    await wrapper.find('[data-testid="standard-artifact-select"]').setValue('artifact-multi')
    await flushPromises()

    // 默认绑定 latest 指针指向的 v1，而不是版本号更大的 v2。
    expect(wrapper.emitted('select-artifact')).toEqual([['protein', 'version-1']])
    expect(wrapper.find('[data-testid="standard-artifact-version-control-protein"]').exists()).toBe(true)

    const v1Option = wrapper.find('[data-testid="standard-artifact-version-option-version-1"]')
    const v2Option = wrapper.find('[data-testid="standard-artifact-version-option-version-2"]')
    expect(v1Option.text()).toContain('v1')
    expect(v1Option.text()).toContain('最新')
    expect(v1Option.text()).toContain('task-A')
    expect(v1Option.text()).toContain('创建 2026-09-01T00:00:00Z')
    expect(v1Option.text()).toContain('可用')
    expect(v2Option.text()).toContain('v2')
    expect(v2Option.text()).not.toContain('最新')
    expect(v2Option.text()).toContain('task-B')
    expect(v2Option.text()).toContain('长期有效')

    await wrapper.find('[data-testid="standard-artifact-version-select"]').setValue('version-2')
    await flushPromises()

    expect(wrapper.emitted('select-artifact')).toEqual([
      ['protein', 'version-1'],
      ['protein', 'version-2'],
    ])
    expect(wrapper.find('[data-testid="standard-artifact-selected-version"]').text()).toContain('v2')
    expect(wrapper.find('[data-testid="standard-artifact-selected-version"]').text()).toContain('task-B')
  })

  it('U44 blocks an expired selected version with an explicit reason without falling back', async () => {
    const expiredLatest = makeVersion('version-2', 2, {
      source_task_id: 'task-B',
      expires_at: '2020-01-01T00:00:00Z',
    })
    const artifact = makeMultiVersionArtifact({
      latest_version: expiredLatest,
      latest_version_id: 'version-2',
      versions: [expiredLatest, makeVersion('version-1', 1, { source_task_id: 'task-A' })],
    })
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [artifact] } })
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()

    await wrapper.find('[data-testid="standard-artifact-select"]').setValue('artifact-multi')
    await flushPromises()

    // 阻断绑定：emit undefined，绝不静默改用有效的 v1。
    expect(wrapper.emitted('select-artifact')).toEqual([['protein', undefined]])
    const blocked = wrapper.find('[data-testid="standard-artifact-version-blocked-protein"]')
    expect(blocked.exists()).toBe(true)
    expect(blocked.text()).toContain('版本已过期')
    expect(wrapper.find('[data-testid="standard-artifact-version-option-version-2"]').text()).toContain('不可用')
    expect(wrapper.find('[data-testid="standard-artifact-version-option-version-1"]').text()).toContain('可用')

    await wrapper.find('[data-testid="standard-artifact-version-select"]').setValue('version-1')
    await flushPromises()
    expect(wrapper.emitted('select-artifact')).toEqual([
      ['protein', undefined],
      ['protein', 'version-1'],
    ])
    expect(wrapper.find('[data-testid="standard-artifact-version-blocked-protein"]').exists()).toBe(false)
  })

  it('U44 prefills a deep-linked historical version after loading include_versions data', async () => {
    const artifact = makeMultiVersionArtifact({
      latest_version_id: 'version-1',
      latest_version: makeVersion('version-1', 1, { source_task_id: 'task-A' }),
    })
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [artifact] } })
    const router = await createTestRouter(
      '/tools/lvpocket?project_id=project-1&artifact_id=artifact-multi&version_id=version-2&input_slot=protein'
    )
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [router, i18n], stubs },
    })
    await flushPromises()
    await flushPromises()

    expect(wrapper.emitted('select-artifact')).toEqual([['protein', 'version-2']])
    expect(wrapper.find('[data-testid="standard-artifact-prefill-blocked"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="standard-artifact-selected-version"]').text()).toContain('v2')
  })

  it('U44 blocks a deep-linked expired version on mount and never silently switches to the latest version', async () => {
    const v1 = makeVersion('version-1', 1, { source_task_id: 'task-A' })
    const expiredV2 = makeVersion('version-2', 2, {
      source_task_id: 'task-B',
      expires_at: '2020-01-01T00:00:00Z',
    })
    const artifact = makeMultiVersionArtifact({
      latest_version: v1,
      latest_version_id: 'version-1',
      versions: [v1, expiredV2],
    })
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [artifact] } })
    const router = await createTestRouter(
      '/tools/lvpocket?project_id=project-1&artifact_id=artifact-multi&version_id=version-2&input_slot=protein'
    )
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [router, i18n], stubs },
    })
    await flushPromises()
    await flushPromises()

    expect(wrapper.emitted('select-artifact')).toEqual([['protein', undefined]])
    expect(wrapper.emitted('select-artifact')).not.toContainEqual(['protein', 'version-1'])
    expect(wrapper.find('[data-testid="standard-artifact-prefill-blocked"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="standard-artifact-prefill-reasons"]').text()).toContain('版本已过期')
    expect(wrapper.find('[data-testid="standard-artifact-version-blocked-protein"]').exists()).toBe(true)
  })

  it('U44 blocks a deep-linked unknown version or mismatched slot without fallback', async () => {
    const artifact = makeMultiVersionArtifact()
    artifactsApi.getProjectArtifacts.mockResolvedValue({ data: { items: [artifact] } })
    const router = await createTestRouter(
      '/tools/lvpocket?project_id=project-1&artifact_id=artifact-multi&version_id=version-404&input_slot=protein'
    )
    const wrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
        currentProjectId: 'project-1',
        projectArtifacts: [],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [router, i18n], stubs },
    })
    await flushPromises()
    await flushPromises()

    expect(wrapper.emitted('select-artifact')).toEqual([['protein', undefined]])
    expect(wrapper.find('[data-testid="standard-artifact-prefill-reasons"]').text()).toContain('指定版本不存在')

    const mismatchRouter = await createTestRouter(
      '/tools/lvpocket?project_id=project-1&artifact_id=artifact-multi&version_id=version-1&input_slot=ligand'
    )
    const mismatchWrapper = mount(StandardArtifactInputs, {
      props: {
        slots: [
          { name: 'protein', type: 'protein_structure@1', required: true },
          { name: 'ligand', type: 'ligand_structure@1', required: true },
        ],
        currentProjectId: 'project-1',
        projectArtifacts: [artifact],
        loading: false,
        selectedArtifacts: {},
        uploadLists: {},
        toolSlug: 'lvpocket',
      },
      global: { plugins: [mismatchRouter, i18n], stubs },
    })
    await flushPromises()
    expect(mismatchWrapper.emitted('select-artifact')).toEqual([['ligand', undefined]])
    expect(mismatchWrapper.find('[data-testid="standard-artifact-prefill-reasons"]').text()).toContain(
      '产物类型与输入槽位不匹配'
    )
  })
})
