import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import StructureWorkbench from './StructureWorkbench.vue'

const routeState = vi.hoisted(() => ({
  query: {} as Record<string, string>,
}))

const mockGetArtifact = vi.hoisted(() => vi.fn())
const mockFetchProtectedFileText = vi.hoisted(() => vi.fn())
const mockInit = vi.hoisted(() => vi.fn())
const mockAddStructure = vi.hoisted(() => vi.fn())
const mockDispose = vi.hoisted(() => vi.fn())
const mockMessageSuccess = vi.hoisted(() => vi.fn())
const mockMessageWarning = vi.hoisted(() => vi.fn())
const mockMessageError = vi.hoisted(() => vi.fn())

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('ant-design-vue', () => ({
  message: {
    success: mockMessageSuccess,
    warning: mockMessageWarning,
    error: mockMessageError,
    info: vi.fn(),
  },
}))

vi.mock('@/api/artifacts', () => ({
  getArtifact: mockGetArtifact,
  buildArtifactVersionDownloadUrl: (artifactId: string, versionId: string) =>
    `/api/v1/artifacts/${artifactId}/versions/${versionId}/download`,
  uploadProjectArtifact: vi.fn(),
}))

vi.mock('@/utils/protected-file-access', () => ({
  fetchProtectedFileText: mockFetchProtectedFileText,
}))

vi.mock('@/composables/useActiveProject', () => ({
  useActiveProject: () => ({ activeProjectId: ref('proj-egfr') }),
}))

vi.mock('@/composables/useStructureComparisonViewer', () => ({
  useStructureComparisonViewer: () => ({
    objects: ref([]),
    initializing: ref(false),
    busy: ref(false),
    error: ref(null),
    spinEnabled: ref(false),
    background: ref('dark'),
    lastAlignment: ref(null),
    selectedPart: ref(null),
    init: mockInit,
    dispose: mockDispose,
    addStructure: mockAddStructure,
    setObjectVisibility: vi.fn(),
    setObjectColor: vi.fn(),
    setObjectColorMode: vi.fn(),
    setObjectRepresentation: vi.fn(),
    setObjectOpacity: vi.fn(),
    focusObject: vi.fn(),
    removeObject: vi.fn(),
    clearAll: vi.fn(),
    alignObjects: vi.fn(),
    resetObjectAlignment: vi.fn(),
    selectPartByResidue: vi.fn(),
    selectResidue: vi.fn(),
    clearSelection: vi.fn(),
    focusSelectedPart: vi.fn(),
    showPocketAroundLigand: vi.fn(),
    clearPocket: vi.fn(),
    setPocketRadius: vi.fn(),
    togglePocketLabels: vi.fn(),
    togglePinnedResidue: vi.fn(),
    exportObject: vi.fn(),
    exportObjectAsFile: vi.fn(),
    exportSelectedPart: vi.fn(),
    exportSelectedPartAsFile: vi.fn(),
    exportProteinOnly: vi.fn(),
    resetCamera: vi.fn(),
    toggleSpin: vi.fn(),
    toggleBackground: vi.fn(),
  }),
}))

const stubs = {
  ProjectArtifactImportModal: true,
  AButton: { template: '<button><slot /></button>' },
  ASpace: { template: '<div><slot /></div>' },
  ASelect: true,
  ASlider: true,
  ATag: true,
  AAlert: true,
  AEmpty: true,
  ASpin: true,
  ATooltip: { template: '<span><slot /></span>' },
  ADropdown: { template: '<div><slot /></div>' },
  AMenu: true,
  AMenuItem: true,
}

describe('StructureWorkbench route artifact auto-load', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.query = {}
    mockInit.mockResolvedValue(undefined)
    mockAddStructure.mockResolvedValue(undefined)
  })

  it('路由携带 artifact_id 与 version_id 时，画布初始化后自动拉取并加载结构', async () => {
    routeState.query = {
      project_id: 'proj-egfr',
      artifact_id: 'art-pdb',
      version_id: 'ver-2',
    }
    mockGetArtifact.mockResolvedValue({
      data: {
        id: 'art-pdb',
        project_id: 'proj-egfr',
        name: 'EGFR_kinase',
        latest_version: {
          id: 'ver-2',
          version: 2,
          filename: 'receptor.pdb',
          size_bytes: 2048,
        },
      },
    })
    mockFetchProtectedFileText.mockResolvedValue('ATOM      1  CA  ALA A   1       0.000   0.000   0.000\n')

    const wrapper = mount(StructureWorkbench, { global: { stubs } })
    await flushPromises()

    expect(mockInit).toHaveBeenCalledTimes(1)
    expect(mockGetArtifact).toHaveBeenCalledWith('art-pdb')
    expect(mockFetchProtectedFileText).toHaveBeenCalledWith(
      '/api/v1/artifacts/art-pdb/versions/ver-2/download'
    )
    expect(mockAddStructure).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'EGFR_kinase',
        filename: 'receptor.pdb',
        format: 'pdb',
        sourceLabel: 'v2',
        artifactId: 'art-pdb',
        versionId: 'ver-2',
        projectId: 'proj-egfr',
      })
    )
    expect(mockMessageSuccess).toHaveBeenCalledWith('viewer.importedCount')
    wrapper.unmount()
  })

  it('路由未携带 artifact_id 时不触发自动拉取', async () => {
    routeState.query = { project_id: 'proj-egfr' }

    const wrapper = mount(StructureWorkbench, { global: { stubs } })
    await flushPromises()

    expect(mockInit).toHaveBeenCalledTimes(1)
    expect(mockGetArtifact).not.toHaveBeenCalled()
    expect(mockAddStructure).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
