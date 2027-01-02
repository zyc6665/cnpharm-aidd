import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MdSubmit from './MdSubmit.vue'
import ModelParameterForm from '@/components/design/ModelParameterForm.vue'
import type { ToolSchema } from '@/types/models'

const api = vi.hoisted(() => ({ listProjects: vi.fn(), listTargets: vi.fn(), getTarget: vi.fn(), getProtein: vi.fn(), getStructure: vi.fn(), listStructures: vi.fn(), findToolBySlug: vi.fn(), resolveToolVersionId: vi.fn(), submitMdTask: vi.fn(), uploadFile: vi.fn(), getAllProjectArtifacts: vi.fn() }))
const nav = vi.hoisted(() => ({ query: {} as Record<string, unknown>, push: vi.fn(), replace: vi.fn() }))
const model = vi.hoisted(() => ({ schema: null as ToolSchema | null }))
const feedback = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn(), success: vi.fn() }))
vi.mock('@/api/projects', () => ({ listProjects: api.listProjects }))
vi.mock('@/api/files', () => ({ uploadFile: api.uploadFile }))
vi.mock('@/api/artifacts', () => ({ getAllProjectArtifacts: api.getAllProjectArtifacts }))
vi.mock('@/api/targets', () => ({ listTargets: api.listTargets, getTarget: api.getTarget, getProtein: api.getProtein, getStructure: api.getStructure, listStructures: api.listStructures }))
vi.mock('@/api/md', () => ({ findToolBySlug: api.findToolBySlug, resolveToolVersionId: api.resolveToolVersionId, submitMdTask: api.submitMdTask, MD_TOOL_SLUG: 'gromacs-md' }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: nav.query }), useRouter: () => ({ push: nav.push, replace: nav.replace }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, te: () => false }) }))
vi.mock('ant-design-vue', () => ({ message: feedback }))
vi.mock('@/composables/useModelOptions', () => ({ useModelOptions: () => ({ options: ref([{ slug: 'gromacs-md', parameterSchema: model.schema }]), selectedSlug: ref('gromacs-md'), selectedOption: ref({ slug: 'gromacs-md', parameterSchema: model.schema }), loading: ref(false), load: vi.fn() }) }))

const projects = [{ id: 'p1', name: 'Project', role: 'owner', status: 'active' }]
const target = { id: 't1', name: 'Target', project_id: 'p1', proteins: [{ id: 'pr1', name: 'Protein', target_id: 't1' }] }
const structure = { id: 's1', protein_id: 'pr1', structure_file_id: 'file1', prepared_file_id: 'prepared1' }
function makeArtifact(overrides: Record<string, unknown>) {
  return {
    id: 'a1',
    project_id: 'p1',
    artifact_type: 'ligand_structure',
    semantic_type: 'ligand_structure',
    standard_type: null,
    name: 'ligand',
    latest_version: { id: 'v1', version: 1, filename: 'ligand.sdf', files: [] },
    created_at: '',
    updated_at: '',
    ...overrides
  }
}

type MdSubmitVm = {
  form: {
    projectId?: string
    targetId?: string
    proteinId?: string
    structureId?: string
    keepStructuralIons: boolean
    protonateZnCys: boolean
  }
  structures: typeof structure[]
  proteinSource: 'project' | 'upload'
  uploadedProteinFileId: string | null
  proteinInspectionIssues: Array<'hetatm' | 'altloc' | 'modres'>
  ligandSource: 'upload' | 'artifact'
  ligandFileId: string | null
  ligandArtifactId: string | undefined
  projectArtifacts: ReturnType<typeof makeArtifact>[]
  ligandArtifactOptions: Array<{ value: string }>
  advancedParamsOpen: string[]
  activeDurationPreset: 'quick' | 'short' | 'standard' | 'custom'
  formattedDuration: string
  targetFrames: number
  effectiveOutputInterval: number
  estimatedSavedFrames: number
  formParams: Record<string, unknown>
  clearProteinUpload: () => void
  resetForm: () => void
  handleProteinBeforeUpload: (file: File) => Promise<boolean>
  handleLigandBeforeUpload: (file: File) => Promise<boolean>
  handleLigandArtifactDropdownOpen: (open: boolean) => void
  handleSubmit: () => Promise<void>
}

function makeWrapper(stubOverrides: Record<string, unknown> = {}) {
  const slot = { template: '<div><slot /></div>' }
  return mount(MdSubmit, {
    global: {
      plugins: [createPinia()],
      stubs: {
        'app-page-header': true,
        'a-card': slot,
        'a-spin': slot,
        'a-empty': true,
        'a-form': slot,
        'a-row': slot,
        'a-col': slot,
        'a-form-item': slot,
        'a-select': {
          props: ['options', 'value'],
          template: '<select :value="value"><option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option></select>'
        },
        'a-input-number': {
          props: ['value', 'min', 'max', 'precision', 'step', 'disabled'],
          emits: ['update:value'],
          template:
            '<input type="number" :value="value" :min="min" :max="max" :step="step" :disabled="disabled" @input="$emit(\'update:value\', Number($event.target.value))" />'
        },
        'a-upload': slot,
        'a-tag': slot,
        'a-radio-group': {
          props: ['value', 'disabled'],
          emits: ['update:value', 'change'],
          provide() {
            const self = this as unknown as { disabled?: boolean; $emit: (ev: string, ...args: unknown[]) => void }
            return {
              selectRadioValue: (val: unknown) => {
                if (self.disabled) return
                self.$emit('update:value', val)
                self.$emit('change', { target: { value: val } })
              }
            }
          },
          template: '<div class="ant-radio-group" :data-value="value"><slot /></div>'
        },
        'a-radio-button': {
          props: ['value'],
          inject: { selectRadioValue: { default: () => () => {} } },
          template: '<button type="button" :data-value="value" @click="selectRadioValue(value)"><slot /></button>'
        },
        'a-collapse': {
          props: ['activeKey'],
          emits: ['update:activeKey'],
          provide() {
            const self = this as unknown as {
              activeKey?: string[] | string
              $emit: (event: string, value: string[]) => void
            }
            return {
              collapseActiveKeys: () =>
                Array.isArray(self.activeKey) ? self.activeKey : self.activeKey ? [self.activeKey] : [],
              toggleCollapseKey: (key: string) => {
                const current = Array.isArray(self.activeKey)
                  ? [...self.activeKey]
                  : self.activeKey
                    ? [self.activeKey]
                    : []
                const next = current.includes(key) ? current.filter(k => k !== key) : [...current, key]
                self.$emit('update:activeKey', next)
              }
            }
          },
          template: '<div class="ant-collapse"><slot /></div>'
        },
        'a-collapse-panel': {
          props: ['header'],
          inject: ['collapseActiveKeys', 'toggleCollapseKey'],
          computed: {
            panelKey() {
              const self = this as unknown as { $: { vnode: { key?: unknown } } }
              return String(self.$.vnode.key ?? 'advanced')
            },
            isOpen() {
              const self = this as unknown as { collapseActiveKeys: () => string[]; panelKey: string }
              return self.collapseActiveKeys().includes(self.panelKey)
            }
          },
          template: `
            <div class="ant-collapse-item" :data-open="String(isOpen)">
              <div class="ant-collapse-header" data-testid="md-advanced-params-header" @click="toggleCollapseKey(panelKey)">
                <slot name="header">{{ header }}</slot>
              </div>
              <div v-if="isOpen" class="ant-collapse-content">
                <slot />
              </div>
            </div>
          `
        },
        'a-divider': true,
        'a-alert': true,
        'a-switch': {
          props: ['checked', 'disabled'],
          emits: ['update:checked'],
          template: '<input type="checkbox" :checked="checked" :disabled="disabled" @change="$emit(\'update:checked\', $event.target.checked)" />'
        },
        'a-button': { template: '<button><slot /></button>' },
        ModelSelect: true,
        ...stubOverrides
      }
    }
  })
}

describe('MdSubmit', () => {
  const memoryKey = 'design:u:anon:params:md:gromacs-md'
  beforeEach(() => {
    model.schema = null
    localStorage.removeItem(memoryKey)
  })
  beforeEach(() => { vi.clearAllMocks(); nav.query = {}; api.listProjects.mockResolvedValue({ data: { items: projects } }); api.listTargets.mockResolvedValue({ data: { items: [{ id: 't1', name: 'Target' }] } }); api.getTarget.mockResolvedValue({ data: target }); api.getProtein.mockResolvedValue({ data: { id: 'pr1', target_id: 't1' } }); api.getStructure.mockResolvedValue({ data: structure }); api.listStructures.mockResolvedValue({ data: { items: [structure] } }); api.findToolBySlug.mockResolvedValue({ id: 'tool1' }); api.resolveToolVersionId.mockResolvedValue('version1'); api.submitMdTask.mockResolvedValue('task1'); api.uploadFile.mockResolvedValue({ data: { id: 'lig-file-1' } }); api.getAllProjectArtifacts.mockResolvedValue({ data: { items: [] } }) })
  afterEach(() => { vi.restoreAllMocks() })
  it('resolves and validates partial structure ancestry before applying the cascade', async () => { nav.query = { project_id: 'p1', structure_id: 's1' }; makeWrapper(); await flushPromises(); expect(api.getStructure).toHaveBeenCalledWith('s1'); expect(api.getProtein).toHaveBeenCalledWith('pr1'); expect(api.getTarget).toHaveBeenCalledWith('t1') })
  it('uses the prepared file ID for submission', async () => { const wrapper = makeWrapper(); await flushPromises(); const vm = wrapper.vm as unknown as { form: { projectId: string; targetId: string; proteinId: string; structureId: string }; structures: typeof structure[]; handleSubmit: () => Promise<void> }; vm.form.projectId = 'p1'; vm.form.targetId = 't1'; vm.form.proteinId = 'pr1'; vm.structures = [structure]; vm.form.structureId = 's1'; await vm.handleSubmit(); expect(api.submitMdTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', complexFileId: 'prepared1', ligandFileId: null })) })

  it.each(['charmm36', 'CHARMM36'])('filters %s from the selector and falls back on submit', async legacyForceField => {
    model.schema = {
      type: 'object',
      required: ['force_field'],
      properties: {
        force_field: { type: 'string', enum: ['amber99sb-ildn', legacyForceField], default: legacyForceField },
        nsteps: { type: 'integer', default: 2500 }
      }
    }
    localStorage.setItem(memoryKey, JSON.stringify({ v: 1, params: { force_field: legacyForceField, nsteps: 10000 } }))
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()

    const selector = wrapper.get<HTMLSelectElement>('[data-testid="model-parameter-force_field"]')
    expect(selector.findAll('option').map(option => option.text())).toEqual(['amber99sb-ildn'])
    expect(selector.element.value).toBe('amber99sb-ildn')
    await wrapper.get('[data-testid="md-submit-btn"]').trigger('click')
    await flushPromises()
    expect(api.submitMdTask).toHaveBeenCalledWith(expect.objectContaining({
      params: { force_field: 'amber99sb-ildn', nsteps: 10000 }
    }))

    // A stale form update must also be sanitized before it reaches the selector or API.
    wrapper.getComponent(ModelParameterForm).vm.$emit('update:modelValue', { force_field: legacyForceField, nsteps: 20000 })
    await wrapper.get('[data-testid="md-submit-btn"]').trigger('click')
    await flushPromises()
    expect(selector.element.value).toBe('amber99sb-ildn')
    expect(api.submitMdTask).toHaveBeenLastCalledWith(expect.objectContaining({
      params: { force_field: 'amber99sb-ildn', nsteps: 20000 }
    }))
  })
  it('uploads and submits optional ligand file ID alongside protein structure', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as { form: { projectId: string; targetId: string; proteinId: string; structureId: string }; structures: typeof structure[]; handleLigandBeforeUpload: (file: File) => Promise<boolean>; handleSubmit: () => Promise<void> }
    vm.form.projectId = 'p1'; vm.form.targetId = 't1'; vm.form.proteinId = 'pr1'; vm.structures = [structure]; vm.form.structureId = 's1'
    const ret = await vm.handleLigandBeforeUpload(new File(['M  END\n'], 'aspirin.sdf'))
    expect(ret).toBe(false)
    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', complexFileId: 'prepared1', ligandFileId: 'lig-file-1' }))
  })

  it('rejects a ligand PDB before it reaches the parameterizer', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as { handleLigandBeforeUpload: (file: File) => Promise<boolean> }
    const ret = await vm.handleLigandBeforeUpload(new File(['ATOM\n'], 'ligand.pdb'))
    expect(ret).toBe(false)
    expect(api.uploadFile).not.toHaveBeenCalled()
  })

  it('prefills the ligand file handed over from a docking pose', async () => {
    nav.query = { project_id: 'p1', structure_id: 's1', ligand_file_id: 'pose-file-1', ligand_name: 'pose-3.sdf' }
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as { ligandFileId: string | null; ligandFilename: string; ligandSource: string }
    expect(vm.ligandFileId).toBe('pose-file-1')
    expect(vm.ligandFilename).toBe('pose-3.sdf')
    expect(vm.ligandSource).toBe('upload')
  })

  it('uploads a local PDB with project_id and submits the uploaded file ID as complexFileId', async () => {
    api.uploadFile.mockResolvedValueOnce({ data: { id: 'pdb-file-1' } })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.form.projectId = 'p1'
    vm.proteinSource = 'upload'
    await flushPromises()

    const cleanPdb = [
      'ATOM      1  N   ALA A   1      11.104  13.207  10.000  1.00 20.00           N',
      'HETATM    2  O   HOH A 101      14.000  15.000  16.000  1.00 30.00           O',
      'END'
    ].join('\n')
    const ret = await vm.handleProteinBeforeUpload(new File([cleanPdb], 'complex.pdb'))
    await flushPromises()
    expect(ret).toBe(false)
    expect(api.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'complex.pdb' }),
      { project_id: 'p1' }
    )
    expect(vm.proteinInspectionIssues).toEqual([])
    expect(wrapper.find('[data-testid="md-protein-inspection-warning"]').exists()).toBe(false)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1', complexFileId: 'pdb-file-1' })
    )
  })

  it('shows a stronger preparation warning for raw crystal PDBs and clears it on reset/clear', async () => {
    api.uploadFile.mockResolvedValue({ data: { id: 'raw-pdb-1' } })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.form.projectId = 'p1'
    vm.proteinSource = 'upload'
    await flushPromises()

    const rawCrystalPdb = [
      'MODRES 1ABC MSE A   10  MET  SELENOMETHIONINE',
      'ATOM      1  N  AALA A   1      11.104  13.207  10.000  0.50 20.00           N',
      'ATOM      2  N  BALA A   1      11.204  13.307  10.100  0.50 20.00           N',
      'HETATM 1001  C1  LIG A 201      15.104  16.207  17.000  1.00 25.00           C',
      'END'
    ].join('\n')
    await vm.handleProteinBeforeUpload(new File([rawCrystalPdb], '1abc.pdb'))
    await flushPromises()

    expect(vm.proteinInspectionIssues).toEqual(['hetatm', 'altloc', 'modres'])
    expect(wrapper.find('[data-testid="md-protein-inspection-warning"]').exists()).toBe(true)

    vm.clearProteinUpload()
    await flushPromises()
    expect(vm.proteinInspectionIssues).toEqual([])
    expect(wrapper.find('[data-testid="md-protein-inspection-warning"]').exists()).toBe(false)
  })

  it('rejects a non-PDB local protein file', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.proteinSource = 'upload'

    const ret = await vm.handleProteinBeforeUpload(new File(['ATOM\n'], 'complex.cif'))
    expect(ret).toBe(false)
    expect(api.uploadFile).not.toHaveBeenCalled()
    expect(feedback.error).toHaveBeenCalledWith('md.submit.proteinFormatUnsupported')
  })

  it('filters project artifacts to 3D ligand structures only', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.projectArtifacts = [
      makeArtifact({ id: 'a1', latest_version: { id: 'v1', version: 1, filename: 'docked.sdf', files: [] } }),
      makeArtifact({ id: 'a2', latest_version: { id: 'v2', version: 1, filename: 'lig.mol2', files: [] } }),
      makeArtifact({ id: 'a3', artifact_type: 'protein_structure', semantic_type: 'protein_structure', latest_version: { id: 'v3', version: 1, filename: 'receptor.pdb', files: [] } }),
      makeArtifact({ id: 'a4', artifact_type: 'molecule_table', semantic_type: 'molecule_table', latest_version: { id: 'v4', version: 1, filename: 'mols.sdf', files: [] } }),
      makeArtifact({ id: 'a5', latest_version: { id: 'v5', version: 1, filename: '', files: [] } }),
      makeArtifact({ id: 'a6', artifact_type: '', semantic_type: '', latest_version: { id: 'v6', version: 1, filename: 'legacy.sd', files: [] } })
    ]
    expect(vm.ligandArtifactOptions.map(option => option.value)).toEqual(['v1', 'v2', 'v6'])
  })

  it('refreshes artifacts after the 30s TTL and clears a stale selection', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [makeArtifact({ latest_version: { id: 'v1', version: 1, filename: 'docked.sdf', files: [] } })] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.form.projectId = 'p1'

    vm.handleLigandArtifactDropdownOpen(true)
    await flushPromises()
    expect(api.getAllProjectArtifacts).toHaveBeenCalledTimes(1)
    vm.ligandArtifactId = 'v1'

    now.mockReturnValue(1_000_000 + 29_999)
    vm.handleLigandArtifactDropdownOpen(true)
    await flushPromises()
    expect(api.getAllProjectArtifacts).toHaveBeenCalledTimes(1)

    now.mockReturnValue(1_000_000 + 30_000)
    api.getAllProjectArtifacts.mockResolvedValue({ data: { items: [] } })
    vm.handleLigandArtifactDropdownOpen(true)
    await flushPromises()
    expect(api.getAllProjectArtifacts).toHaveBeenCalledTimes(2)
    expect(vm.ligandArtifactId).toBeUndefined()
    expect(feedback.warning).toHaveBeenCalledWith('md.submit.ligandArtifactRemoved')
  })

  it('submits a selected ligand artifact without a ligand file ID', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.form.projectId = 'p1'
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.structures = [structure]
    vm.form.structureId = 's1'
    vm.ligandSource = 'artifact'
    await flushPromises()
    vm.ligandArtifactId = 'artifact-version-1'

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'p1',
        complexFileId: 'prepared1',
        ligandArtifactId: 'artifact-version-1',
        ligandFileId: null
      })
    )
  })

  it('clears incompatible selections when switching protein and ligand modes', async () => {
    api.uploadFile
      .mockResolvedValueOnce({ data: { id: 'pdb-file-1' } })
      .mockResolvedValueOnce({ data: { id: 'lig-file-1' } })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    vm.form.projectId = 'p1'

    vm.proteinSource = 'upload'
    await flushPromises()
    await vm.handleProteinBeforeUpload(new File(['ATOM\n'], 'complex.pdb'))
    expect(vm.uploadedProteinFileId).toBe('pdb-file-1')
    vm.proteinSource = 'project'
    await flushPromises()
    expect(vm.uploadedProteinFileId).toBeNull()

    vm.form.structureId = 's1'
    vm.proteinSource = 'upload'
    await flushPromises()
    expect(vm.form.structureId).toBeUndefined()

    await vm.handleLigandBeforeUpload(new File(['M  END\n'], 'ligand.sdf'))
    expect(vm.ligandFileId).toBe('lig-file-1')
    vm.ligandSource = 'artifact'
    await flushPromises()
    expect(vm.ligandFileId).toBeNull()

    vm.ligandArtifactId = 'artifact-version-1'
    vm.ligandSource = 'upload'
    await flushPromises()
    expect(vm.ligandArtifactId).toBeUndefined()
  })

  it('defaults structural ion retention switches to false and hides protonateZnCys', async () => {
    nav.query = { project_id: 'p1', structure_id: 's1' }
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    expect(vm.form.keepStructuralIons).toBe(false)
    expect(vm.form.protonateZnCys).toBe(false)
    expect(vm.advancedParamsOpen).toEqual([])
    expect(wrapper.find('[data-testid="md-keep-structural-ions-switch"]').exists()).toBe(false)

    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    const keepSwitch = wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]')
    expect(keepSwitch.element.checked).toBe(false)
    expect(wrapper.find('[data-testid="md-protonate-zn-cys-switch"]').exists()).toBe(false)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(expect.objectContaining({ params: {} }))
  })

  it('reveals protonateZnCys when keepStructuralIons is enabled and submits selected ion flags', async () => {
    nav.query = { project_id: 'p1', structure_id: 's1' }
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    await wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]').setValue(true)
    await flushPromises()
    expect(vm.form.keepStructuralIons).toBe(true)
    expect(wrapper.get('[data-testid="md-advanced-params-summary"]').text()).toContain('CA/MG/ZN')
    const protonateSwitch = wrapper.get<HTMLInputElement>('[data-testid="md-protonate-zn-cys-switch"]')
    expect(protonateSwitch.element.checked).toBe(false)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { keep_structural_ions: true } })
    )

    await protonateSwitch.setValue(true)
    await flushPromises()
    expect(vm.form.protonateZnCys).toBe(true)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { keep_structural_ions: true, protonate_zn_cys: true } })
    )
  })

  it('resets protonateZnCys when keepStructuralIons is turned off and on form reset', async () => {
    nav.query = { project_id: 'p1', structure_id: 's1' }
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    await wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]').setValue(true)
    await flushPromises()
    await wrapper.get<HTMLInputElement>('[data-testid="md-protonate-zn-cys-switch"]').setValue(true)
    await flushPromises()
    expect(vm.form.keepStructuralIons).toBe(true)
    expect(vm.form.protonateZnCys).toBe(true)

    await wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]').setValue(false)
    await flushPromises()
    expect(vm.form.keepStructuralIons).toBe(false)
    expect(vm.form.protonateZnCys).toBe(false)
    expect(wrapper.find('[data-testid="md-protonate-zn-cys-switch"]').exists()).toBe(false)

    await wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]').setValue(true)
    await flushPromises()
    await wrapper.get<HTMLInputElement>('[data-testid="md-protonate-zn-cys-switch"]').setValue(true)
    await flushPromises()
    vm.resetForm()
    await flushPromises()
    expect(vm.form.keepStructuralIons).toBe(false)
    expect(vm.form.protonateZnCys).toBe(false)
    expect(vm.advancedParamsOpen).toEqual([])
  })

  it('splits parameters into visible core fields and collapsed-by-default advanced fields', async () => {
    model.schema = {
      type: 'object',
      required: ['nsteps', 'temperature', 'force_field'],
      properties: {
        force_field: { type: 'string', enum: ['amber99sb-ildn'], default: 'amber99sb-ildn' },
        dt: { type: 'number', default: 0.002, minimum: 0.0005, maximum: 0.005 },
        temperature: { type: 'number', default: 300 },
        nsteps: { type: 'integer', default: 2500 },
        box_distance: { type: 'number', default: 1.0 },
        water_model: { type: 'string', enum: ['tip3p', 'spce'], default: 'tip3p' },
        device: { type: 'string', enum: ['auto', 'gpu', 'cpu'], default: 'auto' },
        output_interval: { type: 'integer', minimum: 1, maximum: 100000, default: 500 },
        keep_structural_ions: { type: 'boolean', default: false },
        protonate_zn_cys: { type: 'boolean', default: false }
      }
    }
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    // Core params are visible immediately; advanced params, target frames, and ion switches stay hidden until expanded.
    expect(wrapper.find('[data-testid="model-parameter-nsteps"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="model-parameter-temperature"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="model-parameter-force_field"]').exists()).toBe(true)
    expect(vm.advancedParamsOpen).toEqual([])
    expect(wrapper.find('[data-testid="model-parameter-dt"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="model-parameter-water_model"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="md-target-frames-input"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="md-keep-structural-ions-switch"]').exists()).toBe(false)

    // Summary reflects current advanced defaults including target frames summary.
    expect(wrapper.get('[data-testid="md-advanced-params-summary"]').text()).toBe(
      'dt 0.002 ps · tip3p · box 1 nm · auto · md.submit.targetFramesSummary'
    )

    // Expanding Advanced Parameters reveals expert fields, target frames control, and ion switches (hiding raw output_interval).
    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    expect(vm.advancedParamsOpen).toEqual(['advanced'])
    expect(wrapper.find('[data-testid="model-parameter-dt"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="model-parameter-water_model"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="model-parameter-box_distance"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="model-parameter-output_interval"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="md-target-frames-input"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="md-target-frames-hint"]').exists()).toBe(true)
    expect(vm.targetFrames).toBe(5)
    expect(wrapper.find('[data-testid="md-keep-structural-ions-switch"]').exists()).toBe(true)

    await wrapper.get<HTMLInputElement>('[data-testid="md-keep-structural-ions-switch"]').setValue(true)
    await flushPromises()
    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          nsteps: 2500,
          temperature: 300,
          force_field: 'amber99sb-ildn',
          dt: 0.002,
          water_model: 'tip3p',
          box_distance: 1,
          device: 'auto',
          output_interval: 500,
          keep_structural_ions: true
        })
      })
    )
  })

  it('U30 短任务估时按分钟展示并附估算区间与排队提示', async () => {
    model.schema = {
      type: 'object',
      properties: {
        nsteps: { type: 'integer', default: 2500 },
        dt: { type: 'number', default: 0.002 }
      }
    }
    nav.query = { project_id: 'p1', structure_id: 's1' }
    const wrapper = makeWrapper({
      'a-alert': {
        props: ['message'],
        template: '<div><span>{{ message }}</span><slot name="description" /></div>'
      }
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="md-estimate"]').text()).toBe('md.submit.estimateValueMinutes')
    expect(wrapper.get('[data-testid="md-estimate"]').text()).not.toContain('0 小时')
    expect(wrapper.get('[data-testid="md-estimate-range"]').text()).toBe('md.submit.estimateRangeMinutes')
    expect(wrapper.get('[data-testid="md-estimate-queue"]').text()).toBe('md.submit.estimateQueueHint')
  })

  it('U30 空项目允许直接切换为本地 PDB 上传', async () => {
    api.listTargets.mockResolvedValue({ data: { items: [] } })
    nav.query = { project_id: 'p1' }
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as { proteinSource: string }

    expect(wrapper.find('[data-testid="md-empty-project-hint"]').exists()).toBe(true)
    expect(vm.proteinSource).toBe('project')
    await wrapper.get('[data-testid="md-switch-local-upload"]').trigger('click')
    await flushPromises()
    expect(vm.proteinSource).toBe('upload')
  })

  it('applies duration presets, updates nsteps and output_interval, and switches to custom on manual edits', async () => {
    model.schema = {
      type: 'object',
      required: ['nsteps'],
      properties: {
        nsteps: { type: 'integer', default: 2500, minimum: 1, maximum: 100000000 },
        dt: { type: 'number', default: 0.002 },
        temperature: { type: 'number', default: 300 },
        force_field: { type: 'string', enum: ['amber99sb-ildn'], default: 'amber99sb-ildn' },
        output_interval: { type: 'integer', minimum: 1, maximum: 100000, default: 500 }
      }
    }
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    expect(wrapper.find('[data-testid="md-duration-presets"]').exists()).toBe(true)
    expect(vm.activeDurationPreset).toBe('quick')
    expect(vm.formattedDuration).toBe('5.0 ps')
    expect(vm.targetFrames).toBe(5)
    expect(vm.formParams.output_interval).toBe(500)

    await wrapper.get('[data-testid="md-duration-preset-short"]').trigger('click')
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('short')
    expect(vm.formattedDuration).toBe('1.0 ns')
    expect(vm.formParams.nsteps).toBe(500000)
    expect(vm.formParams.output_interval).toBe(5000)
    expect(vm.targetFrames).toBe(100)

    await wrapper.get('[data-testid="md-duration-preset-standard"]').trigger('click')
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('standard')
    expect(vm.formattedDuration).toBe('10.0 ns')
    expect(vm.formParams.nsteps).toBe(5000000)
    expect(vm.formParams.output_interval).toBe(50000)
    expect(vm.targetFrames).toBe(100)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          nsteps: 5000000,
          output_interval: 50000
        })
      })
    )

    await wrapper.get('[data-testid="md-duration-preset-quick"]').trigger('click')
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('quick')
    expect(vm.formattedDuration).toBe('5.0 ps')
    expect(vm.formParams.nsteps).toBe(2500)
    expect(vm.formParams.output_interval).toBe(500)
    expect(vm.targetFrames).toBe(5)

    // Custom dt: preset derives nsteps and output_interval dynamically from dt.
    vm.formParams = { ...vm.formParams, dt: 0.004 }
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('custom')
    expect(vm.formattedDuration).toBe('10.0 ps')

    await wrapper.get('[data-testid="md-duration-preset-short"]').trigger('click')
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('short')
    expect(vm.formattedDuration).toBe('1.0 ns')
    expect(vm.formParams.nsteps).toBe(250000)
    expect(vm.formParams.output_interval).toBe(2500)
    expect(vm.targetFrames).toBe(100)

    vm.formParams = { ...vm.formParams, dt: 0.001 }
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('custom')
    expect(vm.formattedDuration).toBe('250.0 ps')

    await wrapper.get('[data-testid="md-duration-preset-standard"]').trigger('click')
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('standard')
    expect(vm.formattedDuration).toBe('10.0 ns')
    expect(vm.formParams.nsteps).toBe(10000000)
    expect(vm.formParams.output_interval).toBe(100000)
    expect(vm.targetFrames).toBe(100)

    // Manual edit to non-preset nsteps switches active preset to custom and preserves targetFrames.
    vm.formParams = { ...vm.formParams, dt: 0.002, nsteps: 10000 }
    await flushPromises()
    expect(vm.activeDurationPreset).toBe('custom')
    expect(vm.formattedDuration).toBe('20.0 ps')
    expect(vm.targetFrames).toBe(100)
    expect(vm.formParams.output_interval).toBe(100)
  })

  it('syncs targetFrames edits with output_interval, preserves frames when nsteps changes, and resets cleanly', async () => {
    model.schema = {
      type: 'object',
      required: ['nsteps'],
      properties: {
        nsteps: { type: 'integer', default: 2500, minimum: 1, maximum: 100000000 },
        dt: { type: 'number', default: 0.002 },
        temperature: { type: 'number', default: 300 },
        force_field: { type: 'string', enum: ['amber99sb-ildn'], default: 'amber99sb-ildn' },
        output_interval: { type: 'integer', minimum: 1, maximum: 100000, default: 500 }
      }
    }
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    // Switch to 1 ns preset (500,000 steps, 100 frames, output_interval 5000).
    await wrapper.get('[data-testid="md-duration-preset-short"]').trigger('click')
    await flushPromises()
    expect(vm.formParams.nsteps).toBe(500000)
    expect(vm.formParams.output_interval).toBe(5000)
    expect(vm.targetFrames).toBe(100)

    // Expand Advanced Parameters and set targetFrames to 200 -> output_interval becomes 2500.
    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    const framesInput = wrapper.get<HTMLInputElement>('[data-testid="md-target-frames-input"]')
    await framesInput.setValue('200')
    await flushPromises()
    expect(vm.targetFrames).toBe(200)
    expect(vm.formParams.output_interval).toBe(2500)
    expect(vm.effectiveOutputInterval).toBe(2500)
    expect(vm.estimatedSavedFrames).toBe(200)

    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          nsteps: 500000,
          output_interval: 2500
        })
      })
    )

    // Manually changing nsteps from 500000 to 1000000 keeps targetFrames=200 and updates output_interval to 5000.
    vm.formParams = { ...vm.formParams, nsteps: 1000000 }
    await flushPromises()
    expect(vm.targetFrames).toBe(200)
    expect(vm.formParams.output_interval).toBe(5000)
    expect(vm.effectiveOutputInterval).toBe(5000)
    expect(vm.estimatedSavedFrames).toBe(200)

    // Reset restores default nsteps, output_interval, and targetFrames.
    vm.resetForm()
    await flushPromises()
    expect(vm.formParams.nsteps).toBe(2500)
    expect(vm.formParams.output_interval).toBe(500)
    expect(vm.targetFrames).toBe(5)
  })

  it('derives targetFrames from restored parameter memory and supports legacy trajectory_stride key', async () => {
    model.schema = {
      type: 'object',
      required: ['nsteps'],
      properties: {
        nsteps: { type: 'integer', default: 2500 },
        dt: { type: 'number', default: 0.002 },
        trajectory_stride: { type: 'integer', default: 500 }
      }
    }
    localStorage.setItem(memoryKey, JSON.stringify({ v: 1, params: { nsteps: 500000, trajectory_stride: 2500 } }))
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    expect(vm.targetFrames).toBe(200)
    await wrapper.get('[data-testid="md-advanced-params-header"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="model-parameter-trajectory_stride"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="md-target-frames-input"]').exists()).toBe(true)

    await wrapper.get('[data-testid="md-duration-preset-short"]').trigger('click')
    await flushPromises()
    expect(vm.formParams.trajectory_stride).toBe(5000)
    expect(vm.targetFrames).toBe(100)
  })

  it('auto-expands advanced parameters if validation fails on an advanced field', async () => {
    model.schema = {
      type: 'object',
      required: ['nsteps', 'dt'],
      properties: {
        nsteps: { type: 'integer', default: 2500 },
        dt: { type: 'number', default: 0.002, minimum: 0.0005, maximum: 0.005 }
      }
    }
    nav.query = { project_id: 'p1', structure_id: 's1' }

    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm

    expect(vm.advancedParamsOpen).toEqual([])
    vm.formParams = { ...vm.formParams, dt: 0.5 }
    await flushPromises()

    await vm.handleSubmit()
    await flushPromises()
    expect(api.submitMdTask).not.toHaveBeenCalled()
    expect(vm.advancedParamsOpen).toEqual(['advanced'])
  })

  it('syncs the selected project to the URL and clears old project inputs on switch', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', role: 'owner', status: 'active' }, { id: 'p2', name: 'Project 2', role: 'editor', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; targetId?: string; proteinId?: string; structureId?: string }
      structures: typeof structure[]
      proteinSource: 'project' | 'upload'
      handleProjectSelect: (value: unknown) => void
      handleProteinSourceChange: (next: string, previous: string) => void
    }
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.form.structureId = 's1'
    vm.structures = [structure]

    vm.handleProjectSelect('p2')
    await flushPromises()

    expect(vm.form.projectId).toBe('p2')
    expect(vm.form.structureId).toBeUndefined()
    expect(vm.structures).toEqual([])
    expect(nav.replace).toHaveBeenCalledWith({ query: { project_id: 'p2' } })
  })

  it('does not submit with an old protein upload after switching the source', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; structureId?: string }
      proteinSource: 'project' | 'upload'
      uploadedProteinFileId: string | null
      handleProteinBeforeUpload: (file: File) => Promise<boolean>
      handleProteinSourceChange: (next: string, previous: string) => void
      canSubmitFlag?: unknown
    }
    vm.form.projectId = 'p1'
    vm.proteinSource = 'upload'
    await vm.handleProteinBeforeUpload(new File(['ATOM'], 'protein.pdb'))
    await flushPromises()
    expect(vm.uploadedProteinFileId).toBeTruthy()

    vm.proteinSource = 'project'
    vm.handleProteinSourceChange('project', 'upload')
    await flushPromises()
    expect(vm.uploadedProteinFileId).toBeNull()

    vm.proteinSource = 'upload'
    vm.handleProteinSourceChange('upload', 'project')
    await flushPromises()
    expect(vm.uploadedProteinFileId).toBeNull()
  })

  it('blocks submission when the project role is viewer or unknown and recovers on retry', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', role: 'viewer', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; targetId?: string; proteinId?: string; structureId?: string }
      structures: typeof structure[]
      handleSubmit: () => Promise<void>
    }
    vm.form.projectId = 'p1'
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.structures = [structure]
    vm.form.structureId = 's1'
    await flushPromises()

    expect(wrapper.find('[data-testid="md-submit-btn"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="md-access-notice"]').text()).toContain('tools.access.runForbidden')
    await vm.handleSubmit()
    expect(api.submitMdTask).not.toHaveBeenCalled()

    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', role: 'runner', status: 'active' }] }
    })
    await wrapper.find('[data-testid="md-access-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="md-access-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="md-submit-btn"]').attributes('disabled')).toBeUndefined()
  })

  it('shows an accurate missing-input hint and blocks submit with an unknown role', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as { form: { projectId?: string } }
    vm.form.projectId = 'p1'
    await flushPromises()

    expect(wrapper.find('[data-testid="md-access-notice"]').text()).toContain('tools.access.projectUnknown')
    expect(wrapper.find('[data-testid="md-submit-btn"]').attributes('disabled')).toBeDefined()
  })

  it('ignores a stale protein upload receipt after switching project (no old file reused)', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', role: 'owner', status: 'active' }, { id: 'p2', name: 'Project 2', role: 'owner', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string }
      proteinSource: 'project' | 'upload'
      uploadedProteinFileId: string | null
      uploadingProtein: boolean
      handleProteinBeforeUpload: (file: File) => Promise<boolean>
      handleProjectSelect: (value: unknown) => void
    }
    vm.form.projectId = 'p1'
    vm.proteinSource = 'upload'
    let resolveUpload: (value: { data: { id: string } }) => void = () => undefined
    api.uploadFile.mockImplementation(() => new Promise(resolve => { resolveUpload = resolve }))
    const pending = vm.handleProteinBeforeUpload(new File(['ATOM'], 'old.pdb'))
    await flushPromises()

    vm.handleProjectSelect('p2')
    await flushPromises()
    resolveUpload({ data: { id: 'file-old-project' } })
    await pending
    await flushPromises()

    expect(vm.uploadedProteinFileId).toBeNull()
    expect(vm.uploadingProtein).toBe(false)
    expect(feedback.success).not.toHaveBeenCalledWith('md.submit.proteinUploadSuccess')
  })

  it('ignores a stale MD submit receipt after switching project and back (A -> B -> A)', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Project', role: 'owner', status: 'active' }, { id: 'p2', name: 'Project 2', role: 'owner', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; targetId?: string; proteinId?: string; structureId?: string }
      structures: typeof structure[]
      submitting: boolean
      handleSubmit: () => Promise<void>
      handleProjectSelect: (value: unknown) => void
    }
    vm.form.projectId = 'p1'
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.structures = [structure]
    vm.form.structureId = 's1'
    await flushPromises()

    let resolveSubmit: (taskId: string) => void = () => undefined
    api.submitMdTask.mockImplementation(() => new Promise(resolve => { resolveSubmit = resolve }))
    const pending = vm.handleSubmit()
    await flushPromises()

    vm.handleProjectSelect('p2')
    await flushPromises()
    vm.handleProjectSelect('p1')
    await flushPromises()
    resolveSubmit('task-stale')
    await pending
    await flushPromises()

    expect(api.submitMdTask).toHaveBeenCalledTimes(1)
    expect(api.submitMdTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1' }))
    expect(nav.push).not.toHaveBeenCalled()
    expect(vm.submitting).toBe(false)
  })

  it('blocks project-scoped protein upload for run-only role and recalculates on project/source switch', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [
        { id: 'p1', name: 'Runner Project', role: 'runner', status: 'active' },
        { id: 'p3', name: 'Editor Project', role: 'editor', status: 'active' }
      ] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; targetId?: string; proteinId?: string; structureId?: string }
      structures: typeof structure[]
      proteinSource: 'project' | 'upload'
      uploadedProteinFileId: string | null
      canSubmit: boolean
      handleProteinBeforeUpload: (file: File) => Promise<boolean>
      handleProjectSelect: (value: unknown) => void
      handleSubmit: () => Promise<void>
    }
    vm.form.projectId = 'p1'
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.structures = [structure]
    vm.form.structureId = 's1'
    await flushPromises()

    // 项目结构来源只需要 run：runner 可提交，不显示无写入权限提示。
    expect(vm.canSubmit).toBe(true)
    expect(wrapper.find('[data-testid="md-upload-write-notice"]').exists()).toBe(false)

    // 切到本地上传来源：项目内上传需要 write，就地提示并阻断上传与提交。
    vm.proteinSource = 'upload'
    await flushPromises()
    expect(wrapper.find('[data-testid="md-upload-write-notice"]').text()).toContain(
      'tools.access.uploadWriteForbidden'
    )
    expect(wrapper.find('[data-testid="md-submit-missing-hint"]').text()).toContain(
      'tools.access.uploadWriteForbidden'
    )
    expect(vm.canSubmit).toBe(false)

    const pdb = new File(['ATOM'], 'runner.pdb')
    expect(await vm.handleProteinBeforeUpload(pdb)).toBe(false)
    expect(api.uploadFile).not.toHaveBeenCalled()
    expect(feedback.warning).toHaveBeenCalledWith('tools.access.uploadWriteForbidden')
    await vm.handleSubmit()
    expect(api.submitMdTask).not.toHaveBeenCalled()

    // 切到 editor 项目后重新计算：上传放行并带上新 project_id。
    vm.handleProjectSelect('p3')
    await flushPromises()
    expect(wrapper.find('[data-testid="md-upload-write-notice"]').exists()).toBe(false)
    expect(await vm.handleProteinBeforeUpload(pdb)).toBe(false)
    expect(api.uploadFile).toHaveBeenCalledTimes(1)
    expect(api.uploadFile.mock.calls[0]![1]).toEqual({ project_id: 'p3' })
    expect(vm.uploadedProteinFileId).toBe('lig-file-1')

    // 切回 runner 项目：清掉旧上传并重新禁用提交。
    api.uploadFile.mockClear()
    vm.handleProjectSelect('p1')
    await flushPromises()
    expect(vm.uploadedProteinFileId).toBeNull()
    expect(wrapper.find('[data-testid="md-upload-write-notice"]').text()).toContain(
      'tools.access.uploadWriteForbidden'
    )
    expect(vm.canSubmit).toBe(false)
  })

  it('keeps ligand local upload (private file) allowed for run-only role', async () => {
    nav.query = { project_id: 'p1' }
    api.listProjects.mockResolvedValue({
      data: { items: [{ id: 'p1', name: 'Runner Project', role: 'runner', status: 'active' }] }
    })
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string; targetId?: string; proteinId?: string; structureId?: string }
      structures: typeof structure[]
      ligandSource: 'upload' | 'artifact'
      ligandFileId: string | null
      uploadingLigand: boolean
      canSubmit: boolean
      handleLigandBeforeUpload: (file: File) => Promise<boolean>
      handleSubmit: () => Promise<void>
    }
    vm.form.projectId = 'p1'
    vm.form.targetId = 't1'
    vm.form.proteinId = 'pr1'
    vm.structures = [structure]
    vm.form.structureId = 's1'
    vm.ligandSource = 'upload'
    await flushPromises()

    await vm.handleLigandBeforeUpload(new File(['mol'], 'lig.sdf'))
    await flushPromises()
    expect(api.uploadFile).toHaveBeenCalledTimes(1)
    expect(api.uploadFile.mock.calls[0]!.length).toBe(1)
    expect(vm.ligandFileId).toBe('lig-file-1')
    expect(vm.uploadingLigand).toBe(false)
    expect(vm.canSubmit).toBe(true)
    await vm.handleSubmit()
    expect(api.submitMdTask).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1', ligandFileId: 'lig-file-1' })
    )
  })

  it('leaves private upload without a project unchanged', async () => {
    const wrapper = makeWrapper()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      form: { projectId?: string }
      proteinSource: 'project' | 'upload'
      uploadedProteinFileId: string | null
      handleProteinBeforeUpload: (file: File) => Promise<boolean>
    }
    vm.form.projectId = undefined
    vm.proteinSource = 'upload'
    await flushPromises()
    expect(await vm.handleProteinBeforeUpload(new File(['ATOM'], 'private.pdb'))).toBe(false)
    expect(api.uploadFile).toHaveBeenCalledTimes(1)
    expect(api.uploadFile.mock.calls[0]![1]).toEqual({ project_id: undefined })
    expect(vm.uploadedProteinFileId).toBe('lig-file-1')
  })

  it('#720 prefers artifact ligand mode when project has 3D SDF artifacts and no ligand_file_id handoff', async () => {
    api.getAllProjectArtifacts.mockResolvedValue({
      data: { items: [makeArtifact({ latest_version: { id: 'v-sdf', version: 1, filename: 'docked.sdf', files: [] } })] }
    })
    nav.query = { project_id: 'p1' }
    const wrapper = makeWrapper({
      ProjectWorkspaceNav: { props: ['projectId'], template: '<nav data-testid="workspace-nav" :data-project-id="projectId" />' }
    })
    await flushPromises()
    const vm = wrapper.vm as unknown as MdSubmitVm
    expect(vm.ligandSource).toBe('artifact')
    expect(wrapper.find('[data-testid="workspace-nav"]').attributes('data-project-id')).toBe('p1')

    // Explicit ligand_file_id handoff keeps upload mode even when project SDF artifacts exist
    nav.query = { project_id: 'p1', ligand_file_id: 'pose-file-1', ligand_name: 'pose.sdf' }
    const handoffWrapper = makeWrapper()
    await flushPromises()
    expect((handoffWrapper.vm as unknown as MdSubmitVm).ligandSource).toBe('upload')
  })
})
