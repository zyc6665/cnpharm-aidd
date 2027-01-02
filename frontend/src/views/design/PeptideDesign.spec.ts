import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'
import PeptideDesign from './PeptideDesign.vue'

const THERAPAINTER = 'therapainter-peptide-prediction'
const POCKETXMOL = 'pocketxmol-peptide-design'

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  listTools: vi.fn(),
  listProjects: vi.fn(),
  resolve: vi.fn(),
  submit: vi.fn(),
  upload: vi.fn(),
  resolvePocketBinding: vi.fn(),
  uploadProjectArtifact: vi.fn(),
  push: vi.fn(),
  replace: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.query }),
  useRouter: () => ({ push: mocks.push, replace: mocks.replace })
}))
vi.mock('ant-design-vue', () => ({
  message: { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
}))
vi.mock('@/api/design', () => ({
  listDesignProjects: mocks.listProjects,
  resolveToolBySlug: mocks.resolve,
  resolvePocketInputBinding: mocks.resolvePocketBinding,
  submitDesignTask: mocks.submit
}))
vi.mock('@/api/tools', () => ({ getToolList: mocks.listTools }))
vi.mock('@/api/files', () => ({ uploadFile: mocks.upload }))
vi.mock('@/api/artifacts', () => ({ uploadProjectArtifact: mocks.uploadProjectArtifact }))
vi.mock('@/stores/user', () => ({ useUserStore: () => ({ userInfo: { id: 'test-user' } }) }))

const therapainterTool = {
  id: THERAPAINTER,
  slug: THERAPAINTER,
  name: 'TheraPainter',
  status: 'published',
  current_version: { id: `${THERAPAINTER}-v1`, version: '1.0.0' },
  contract: {
    model_family: 'peptide_design',
    schema: {
      input: {
        type: 'object',
        required: ['sequence'],
        properties: {
          sequence: { type: 'string', format: 'textarea' },
          prediction_mode: { type: 'string', enum: ['joint', 'activity', 'toxicity'], default: 'joint' },
          deduplicate: { type: 'boolean', default: true },
          batch_size: { type: 'integer', default: 32, minimum: 1, maximum: 256 }
        }
      }
    },
    artifacts: { inputs: [], outputs: [] },
    capability: { enabled: true, inputs: [], outputs: [], defaults: {} }
  }
}

const pocketxmolTool = {
  id: POCKETXMOL,
  slug: POCKETXMOL,
  name: 'PocketXMol',
  status: 'published',
  current_version: { id: `${POCKETXMOL}-v1`, version: '1.0.0' },
  contract: {
    model_family: 'peptide_design',
    schema: {
      input: {
        type: 'object',
        properties: {
          peptide_mode: {
            type: 'string',
            enum: [
              'pep_denovo',
              'pep_cyclic_denovo',
              'pep_invfold',
              'pep_invfold_bbflex',
              'pep_sc_pack',
              'pep_opt',
              'pep_constrained',
              'pep_dock'
            ],
            default: 'pep_denovo'
          },
          peptide_length: { type: 'integer', default: 10, minimum: 3, maximum: 30 },
          peptide_sequence: { type: 'string', default: '' },
          n_samples: { type: 'integer', default: 5 },
          batch_size: { type: 'integer', default: 4 },
          num_steps: { type: 'integer', default: 100 },
          init_step: { type: 'number', minimum: 0.05, maximum: 1.0, default: 1.0 },
          bb_level_min: { type: 'number', minimum: 0, maximum: 1, default: 0.0 },
          sc_level_min: { type: 'number', minimum: 0, maximum: 1, default: 0.0 },
          seed: { type: 'integer', default: 0 },
          model_variant: { type: 'string', enum: ['base', 'large'], default: 'base' },
          pocket_radius: { type: 'number', default: 12 },
          center_x: { type: 'number' },
          center_y: { type: 'number' },
          center_z: { type: 'number' },
          save_traj_prob: { type: 'number', default: 0 }
        }
      }
    },
    artifacts: {
      inputs: [
        { name: 'protein_pdb', type: 'protein_structure@1', required: true },
        { name: 'pocket', type: 'binding_pocket@1', required: false },
        { name: 'peptide_pdb', type: 'ligand_structure@1', required: false },
        { name: 'ref_ligand', type: 'ligand_structure@1', required: false }
      ],
      outputs: [
        { name: 'peptides', type: 'molecule_table@1', cardinality: 'one', required: true },
        { name: 'ligands', type: 'ligand_structure@1', cardinality: 'one', required: false },
        { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
      ]
    },
    capability: {
      enabled: true,
      inputs: [
        { field: 'protein_pdb', semantic_type: 'protein_structure@1', required: true },
        { field: 'peptide_pdb', semantic_type: 'ligand_structure@1', required: false }
      ],
      outputs: [],
      defaults: {}
    }
  }
}

const ModelSelect = defineComponent({
  props: ['modelValue', 'options', 'loading', 'disabled'],
  emits: ['update:modelValue'],
  template: `<select data-testid="model" :value="modelValue" :disabled="disabled"
    @change="$emit('update:modelValue', $event.target.value)">
    <option v-for="option in options" :key="option.slug" :value="option.slug">{{ option.name }}</option>
  </select>`
})
const PocketPicker = defineComponent({
  props: [
    'modelValue',
    'defaultProjectId',
    'projectId',
    'initialTargetId',
    'initialProteinId',
    'initialStructureId',
    'initialPocketId',
    'hideProjectSelect',
    'hidePocketSelect'
  ],
  emits: ['update:modelValue', 'structure-change'],
  template: '<div data-testid="pocket-picker-stub" />'
})
const ParameterForm = defineComponent({
  props: ['modelValue', 'schema', 'overrides', 'primaryKeys', 'disabled', 'validateOnBlur', 'forceValidate'],
  emits: ['update:modelValue'],
  template: '<div data-testid="param-form" />'
})
const RadioGroup = defineComponent({
  props: ['value', 'disabled', 'size', 'buttonStyle'],
  emits: ['update:value'],
  template:
    '<fieldset :disabled="disabled" :data-value="value" @click="$emit(\'update:value\', $event.target.value)"><slot /></fieldset>'
})
const RadioButton = defineComponent({
  props: ['value'],
  template: '<button :value="value"><slot /></button>'
})
const Upload = defineComponent({
  props: ['beforeUpload', 'disabled', 'accept'],
  template: '<div><slot /></div>'
})
const Button = defineComponent({
  props: ['type', 'disabled', 'loading', 'size'],
  template: '<button :disabled="disabled || loading" :data-variant="type"><slot /></button>'
})
const Select = defineComponent({
  props: ['value', 'options', 'placeholder', 'disabled'],
  emits: ['update:value'],
  template: `<select :value="value" :disabled="disabled" @change="$emit('update:value', $event.target.value)">
    <option v-for="option in (options || [])" :key="option.value" :value="option.value">{{ option.label }}</option>
  </select>`
})
const InputNumber = defineComponent({
  props: ['value', 'disabled', 'step', 'precision', 'placeholder'],
  emits: ['update:value'],
  template: `<input type="number" :value="value ?? ''" :disabled="disabled"
    @input="$emit('update:value', $event.target.value === '' ? null : Number($event.target.value))" />`
})
const Alert = defineComponent({
  props: ['message', 'type', 'description'],
  template: '<div class="alert-stub">{{ message }}<span class="alert-desc">{{ description }}</span><slot name="action" /></div>'
})

function structureFile(name: string, text: string): File {
  const file = new File([text], name)
  Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue(text) })
  return file
}

function mountPage() {
  return mount(PeptideDesign, {
    global: {
      plugins: [i18n],
      stubs: {
        PocketPicker,
        ModelSelect,
        AppPageHeader: true,
        ModelParameterForm: ParameterForm,
        'a-alert': Alert,
        'a-radio-button': RadioButton,
        'a-radio-group': RadioGroup,
        'a-select': Select,
        'a-button': Button,
        'a-upload': Upload,
        'a-input-number': InputNumber,
        'a-spin': defineComponent({ template: '<div><slot /></div>' })
      }
    }
  })
}

const t = i18n.global.t
const byId = (id: string) => `[data-testid="${id}"]`
let wrapper: ReturnType<typeof mountPage>
const get = (id: string) => wrapper.get(byId(id))
const submit = () => get('peptide-submit')
const blocked = () => submit().attributes('disabled') !== undefined
const hidden = (id: string) => !wrapper.find(byId(id)).exists()

async function selectModel(slug: string) {
  await get('model').setValue(slug)
  await flushPromises()
}

async function chooseUpload(testId: string, file: File) {
  const target = wrapper.findAllComponents(Upload).find(w => w.attributes('data-testid') === testId)
  expect(target).toBeDefined()
  const { beforeUpload } = target!.props()
  expect(await beforeUpload(file)).toBe(false)
  await flushPromises()
}

async function setParams(patch: Record<string, unknown>) {
  const form = wrapper.getComponent(ParameterForm)
  const current = form.props('modelValue') as Record<string, unknown>
  form.vm.$emit('update:modelValue', { ...current, ...patch })
  await flushPromises()
}

async function prepareStructuralInputs() {
  await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
  await flushPromises()
  await chooseUpload('peptide-upload-structure', structureFile('protein.pdb', 'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n'))
  await get('molecule-pocket-mode-coords').trigger('click')
  await flushPromises()
  await get('molecule-center-x').setValue('1')
  await get('molecule-center-y').setValue('2')
  await get('molecule-center-z').setValue('3')
  await flushPromises()
}

beforeEach(async () => {
  localStorage.clear()
  mocks.query = {}
  vi.clearAllMocks()
  mocks.listTools.mockResolvedValue({ data: { items: [therapainterTool, pocketxmolTool] } })
  mocks.listProjects.mockResolvedValue([{ id: 'project', name: 'Demo Project', role: 'owner', status: 'active' }])
  mocks.resolve.mockImplementation(async (slug: string) => ({
    tool: slug === POCKETXMOL ? pocketxmolTool : therapainterTool,
    version: { id: `${slug}-v1` }
  }))
  mocks.submit.mockResolvedValue({ data: { id: 'task-1' } })
  mocks.upload.mockImplementation(async (file: File) => ({ data: { id: `file-${file.name}` } }))
  mocks.resolvePocketBinding.mockResolvedValue({ pocket: 'pocket-binding' })
  mocks.uploadProjectArtifact.mockResolvedValue({ data: { id: 'artifact' } })
  wrapper = mountPage()
  await flushPromises()
})

afterEach(() => wrapper.unmount())

describe('PeptideDesign', () => {
  it('U27 首次进入显示中性输入引导，不提前展示校验红字', async () => {
    expect(wrapper.find(byId('peptide-sequence-guidance')).exists()).toBe(true)
    expect(wrapper.find(byId('peptide-sequence-guidance')).text()).toBe(
      t('design.peptide.sequenceGuidance')
    )
    expect(hidden('peptide-sequence-length-alert')).toBe(true)
    const form = wrapper.getComponent(ParameterForm)
    expect(form.props('validateOnBlur')).toBe(true)
    expect(form.props('forceValidate')).toBe(false)

    await setParams({ sequence: 'MK' })
    expect(form.props('forceValidate')).toBe(false)
    expect(get('peptide-sequence-length-alert').text()).toBe(t('design.peptide.sequenceTooShort'))

    await setParams({ sequence: '' })
    await (wrapper.vm as unknown as { handleSubmit: () => Promise<void> }).handleSubmit()
    await flushPromises()
    expect(wrapper.getComponent(ParameterForm).props('forceValidate')).toBe(true)
  })

  it('keeps TheraPainter pure-sequence prediction mode compatible', async () => {
    expect(hidden('peptide-section-input')).toBe(true)
    expect(hidden('peptide-mode-section')).toBe(true)
    expect(hidden('peptide-pdb-section')).toBe(true)

    const form = wrapper.getComponent(ParameterForm)
    expect(form.props('modelValue')).toMatchObject({
      prediction_mode: 'joint',
      deduplicate: true,
      batch_size: 32
    })
    expect(form.props('modelValue')).not.toHaveProperty('sequence')
    expect(form.props('overrides')).toEqual({})
    expect(form.props('primaryKeys')).toEqual([])
    expect(blocked()).toBe(true)

    await setParams({ sequence: 'MK' })
    expect(get('peptide-sequence-length-alert').text()).toBe(t('design.peptide.sequenceTooShort'))
    expect(blocked()).toBe(true)

    await setParams({ sequence: 'MKTAYIAK' })
    expect(hidden('peptide-sequence-length-alert')).toBe(true)
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    const payload = mocks.submit.mock.calls[0]?.[0]
    expect(payload).toMatchObject({
      projectId: 'project',
      toolId: THERAPAINTER,
      toolVersionId: `${THERAPAINTER}-v1`,
      params: {
        sequence: 'MKTAYIAK',
        prediction_mode: 'joint',
        deduplicate: true,
        batch_size: 32
      }
    })
    expect(payload.standardInputUploads).toBeUndefined()
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.push).toHaveBeenCalledWith({ name: 'GenerationResults', params: { id: 'task-1' } })
  })

  it('renders the PocketXMol structural peptide workbench from the tool contract', async () => {
    await selectModel(POCKETXMOL)

    expect(hidden('peptide-section-input')).toBe(false)
    expect(hidden('peptide-mode-section')).toBe(false)
    expect(hidden('peptide-pdb-section')).toBe(true)

    const modes = [
      'pep_denovo',
      'pep_cyclic_denovo',
      'pep_invfold',
      'pep_invfold_bbflex',
      'pep_sc_pack',
      'pep_opt',
      'pep_constrained',
      'pep_dock'
    ]
    for (const mode of modes) {
      expect(wrapper.find(byId(`peptide-mode-${mode}`)).exists()).toBe(true)
    }
    expect(get('peptide-mode-section').text()).toContain(t('design.peptide.modeTitles.pep_invfold'))

    const form = wrapper.getComponent(ParameterForm)
    expect(form.props('overrides')).toMatchObject({
      peptide_mode: { hidden: true },
      center_x: { hidden: true },
      center_y: { hidden: true },
      center_z: { hidden: true }
    })
    expect(form.props('primaryKeys')).toEqual(
      expect.arrayContaining(['n_samples', 'batch_size', 'num_steps', 'model_variant', 'peptide_length'])
    )
    expect(form.props('modelValue')).toMatchObject({
      peptide_mode: 'pep_denovo',
      peptide_length: 10,
      n_samples: 5,
      batch_size: 4,
      num_steps: 100,
      init_step: 1.0,
      bb_level_min: 0.0,
      sc_level_min: 0.0,
      model_variant: 'base'
    })
  })

  it('requires peptide_pdb for invfold-style modes and submits receptor + peptide inputs', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_invfold').trigger('click')
    await flushPromises()

    expect(get('peptide-pdb-alert').text()).toBe(t('design.peptide.peptidePdbRequired'))
    expect(get('peptide-pdb-hint').text()).toBe(t('design.peptide.peptidePdbHintRequired'))
    expect(blocked()).toBe(true)

    await prepareStructuralInputs()
    expect(blocked()).toBe(true)

    await setParams({ n_samples: 9 })
    await chooseUpload(
      'peptide-upload-peptide-pdb',
      structureFile('peptide.pdb', 'ATOM      2  CA  GLY A   1       1.000   2.000   3.000  1.00  0.00           C\nEND\n')
    )

    expect(hidden('peptide-pdb-alert')).toBe(true)
    expect(get('peptide-upload-peptide-pdb-name').text()).toBe('peptide.pdb')
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    expect(mocks.upload).toHaveBeenCalledTimes(2)
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project',
      toolId: POCKETXMOL,
      toolVersionId: `${POCKETXMOL}-v1`,
      params: expect.objectContaining({
        peptide_mode: 'pep_invfold',
        n_samples: 9,
        center_x: 1,
        center_y: 2,
        center_z: 3
      }),
      standardInputUploads: {
        protein_pdb: 'file-protein.pdb',
        peptide_pdb: 'file-peptide.pdb'
      }
    }))
    expect(mocks.push).toHaveBeenCalledWith({ name: 'GenerationResults', params: { id: 'task-1' } })
  })

  it('validates pep_dock requires either peptide_pdb or peptide_sequence', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_dock').trigger('click')
    await flushPromises()

    expect(get('peptide-pdb-alert').text()).toBe(t('design.peptide.peptideDockInputRequired'))
    expect(get('peptide-pdb-hint').text()).toBe(t('design.peptide.peptidePdbHintDock'))

    await prepareStructuralInputs()
    expect(blocked()).toBe(true)
    expect(get('peptide-pdb-alert').text()).toBe(t('design.peptide.peptideDockInputRequired'))

    await setParams({ peptide_sequence: 'ACDEFGHIK' })
    expect(hidden('peptide-pdb-alert')).toBe(true)
    expect(blocked()).toBe(false)

    await setParams({ peptide_sequence: '' })
    expect(get('peptide-pdb-alert').text()).toBe(t('design.peptide.peptideDockInputRequired'))
    expect(blocked()).toBe(true)

    await chooseUpload(
      'peptide-upload-peptide-pdb',
      structureFile('dock-peptide.pdb', 'ATOM      2  CA  GLY A   1       1.000   2.000   3.000  1.00  0.00           C\nEND\n')
    )
    expect(hidden('peptide-pdb-alert')).toBe(true)
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    const payload = mocks.submit.mock.calls[0]?.[0]
    expect(payload.params).toMatchObject({
      peptide_mode: 'pep_dock',
      center_x: 1,
      center_y: 2,
      center_z: 3
    })
    expect(payload.params.peptide_sequence).toBeUndefined()
    expect(payload.standardInputUploads).toMatchObject({
      protein_pdb: 'file-protein.pdb',
      peptide_pdb: 'file-dock-peptide.pdb'
    })
  })

  it('submits pep_dock with peptide_sequence only and no peptide_pdb upload', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_dock').trigger('click')
    await prepareStructuralInputs()
    await setParams({ peptide_sequence: 'ACDEFGHIK' })

    expect(blocked()).toBe(false)
    await submit().trigger('click')
    await flushPromises()

    expect(mocks.upload).toHaveBeenCalledTimes(1)
    const payload = mocks.submit.mock.calls[0]?.[0]
    expect(payload.params).toMatchObject({
      peptide_mode: 'pep_dock',
      peptide_sequence: 'ACDEFGHIK',
      center_x: 1,
      center_y: 2,
      center_z: 3
    })
    expect(payload.standardInputUploads).toEqual({ protein_pdb: 'file-protein.pdb' })
  })

  it('submits with protein_pdb and peptide_pdb only when no center coordinates are set', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_invfold').trigger('click')
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload(
      'peptide-upload-structure',
      structureFile('protein-only.pdb', 'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n')
    )
    await chooseUpload(
      'peptide-upload-peptide-pdb',
      structureFile('peptide-only.pdb', 'ATOM      2  CA  GLY A   1       1.000   2.000   3.000  1.00  0.00           C\nEND\n')
    )

    expect(hidden('peptide-pdb-alert')).toBe(true)
    expect(hidden('peptide-center-missing')).toBe(true)
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    const payload = mocks.submit.mock.calls[0]?.[0]
    expect(payload.params).toMatchObject({ peptide_mode: 'pep_invfold' })
    expect(payload.params).not.toHaveProperty('center_x')
    expect(payload.params).not.toHaveProperty('center_y')
    expect(payload.params).not.toHaveProperty('center_z')
    expect(payload.standardInputUploads).toEqual({
      protein_pdb: 'file-protein-only.pdb',
      peptide_pdb: 'file-peptide-only.pdb'
    })
  })

  it('applies official peptide mode defaults and preserves manual overrides when switching modes', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_opt').trigger('click')
    await flushPromises()

    expect(wrapper.getComponent(ParameterForm).props('modelValue')).toMatchObject({
      peptide_mode: 'pep_opt',
      num_steps: 30,
      init_step: 0.3,
      bb_level_min: 0.8,
      sc_level_min: 0.2
    })

    await prepareStructuralInputs()
    await chooseUpload(
      'peptide-upload-peptide-pdb',
      structureFile('pep-opt.pdb', 'ATOM      2  CA  GLY A   1       1.000   2.000   3.000  1.00  0.00           C\nEND\n')
    )
    expect(blocked()).toBe(false)
    await submit().trigger('click')
    await flushPromises()

    const optPayload = mocks.submit.mock.calls[0]?.[0]
    expect(optPayload.params).toMatchObject({
      peptide_mode: 'pep_opt',
      num_steps: 30,
      init_step: 0.3,
      bb_level_min: 0.8,
      sc_level_min: 0.2
    })

    await get('peptide-mode-pep_invfold_bbflex').trigger('click')
    await flushPromises()
    expect(wrapper.getComponent(ParameterForm).props('modelValue')).toMatchObject({
      peptide_mode: 'pep_invfold_bbflex',
      num_steps: 100,
      init_step: 1.0,
      bb_level_min: 0.95,
      sc_level_min: 0.0
    })

    await submit().trigger('click')
    await flushPromises()
    const bbflexPayload = mocks.submit.mock.calls[1]?.[0]
    expect(bbflexPayload.params).toMatchObject({
      peptide_mode: 'pep_invfold_bbflex',
      num_steps: 100,
      init_step: 1.0,
      bb_level_min: 0.95,
      sc_level_min: 0.0
    })
  })

  it('preserves manually modified parameters when switching peptide modes', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_opt').trigger('click')
    await flushPromises()
    await setParams({ num_steps: 60 })

    await get('peptide-mode-pep_invfold_bbflex').trigger('click')
    await flushPromises()

    expect(wrapper.getComponent(ParameterForm).props('modelValue')).toMatchObject({
      peptide_mode: 'pep_invfold_bbflex',
      num_steps: 60,
      init_step: 1.0,
      bb_level_min: 0.95,
      sc_level_min: 0.0
    })
  })

  it('blocks submission when a stale reference ligand is inactive after switching to coords with no center', async () => {
    await selectModel(POCKETXMOL)
    await get('molecule-pocket-mode-ligand').trigger('click')
    await flushPromises()
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload(
      'peptide-upload-structure',
      structureFile('protein.pdb', 'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n')
    )
    await chooseUpload(
      'molecule-upload-ref-ligand',
      structureFile('ref.sdf', [
        'Ref',
        '  RDKit          3D',
        '',
        '  2  1  0  0  0  0  0  0  0  0999 V2000',
        '   10.0000   20.0000   30.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
        '   14.0000   26.0000   38.0000 O   0  0  0  0  0  0  0  0  0  0  0  0',
        '  1  2  1  0',
        'M  END',
        '$$$$',
        ''
      ].join('\n'))
    )
    expect(blocked()).toBe(false)

    await get('molecule-pocket-mode-coords').trigger('click')
    await flushPromises()

    expect(get('peptide-center-missing').text()).toBe(t('design.peptide.pocketReferenceMissing'))
    expect(blocked()).toBe(true)
    await submit().trigger('click')
    await flushPromises()
    expect(mocks.submit).not.toHaveBeenCalled()
  })

  it('blocks submission when a stale pocket file is inactive after switching to coords with no center', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload(
      'peptide-upload-structure',
      structureFile('protein.pdb', 'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n')
    )
    await get('molecule-pocket-mode-file').trigger('click')
    await flushPromises()
    await chooseUpload(
      'molecule-upload-pocket',
      structureFile('pocket0.pdb', 'HETATM    1  C1  UNL A   1       3.000   4.000   5.000  1.00  0.00           C\nEND\n')
    )
    expect(blocked()).toBe(false)

    await get('molecule-pocket-mode-coords').trigger('click')
    await flushPromises()

    expect(get('peptide-center-missing').text()).toBe(t('design.peptide.pocketReferenceMissing'))
    expect(blocked()).toBe(true)
    await submit().trigger('click')
    await flushPromises()
    expect(mocks.submit).not.toHaveBeenCalled()
  })

  it('does not treat or submit an inactive peptide_pdb after switching to de novo mode', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-mode-pep_invfold').trigger('click')
    await flushPromises()
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload(
      'peptide-upload-structure',
      structureFile('protein.pdb', 'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n')
    )
    await chooseUpload(
      'peptide-upload-peptide-pdb',
      structureFile('pep.pdb', 'ATOM      2  CA  GLY A   1       1.000   2.000   3.000  1.00  0.00           C\nEND\n')
    )
    expect(blocked()).toBe(false)

    await get('peptide-mode-pep_denovo').trigger('click')
    await flushPromises()
    expect(get('peptide-center-missing').text()).toBe(t('design.peptide.pocketReferenceMissing'))
    expect(blocked()).toBe(true)

    await get('molecule-pocket-mode-coords').trigger('click')
    await flushPromises()
    await get('molecule-center-x').setValue('1')
    await get('molecule-center-y').setValue('2')
    await get('molecule-center-z').setValue('3')
    await flushPromises()
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    expect(mocks.upload).toHaveBeenCalledTimes(1)
    const payload = mocks.submit.mock.calls[0]?.[0]
    expect(payload.standardInputUploads).toEqual({ protein_pdb: 'file-protein.pdb' })
  })

  it('resets and restores per-model parameter memory when switching models', async () => {
    await selectModel(POCKETXMOL)
    await prepareStructuralInputs()
    await setParams({ n_samples: 9 })
    expect(blocked()).toBe(false)

    await submit().trigger('click')
    await flushPromises()

    await selectModel(THERAPAINTER)
    expect(hidden('peptide-section-input')).toBe(true)
    expect(hidden('peptide-mode-section')).toBe(true)
    const theraForm = wrapper.getComponent(ParameterForm)
    expect(theraForm.props('modelValue')).not.toHaveProperty('n_samples')
    expect(theraForm.props('modelValue')).toMatchObject({
      prediction_mode: 'joint',
      batch_size: 32
    })

    await selectModel(POCKETXMOL)
    expect(hidden('peptide-section-input')).toBe(false)
    expect(wrapper.getComponent(ParameterForm).props('modelValue')).toMatchObject({
      peptide_mode: 'pep_denovo',
      n_samples: 9
    })
  })

  it('switching project updates the URL, follows both selectors and clears old uploads', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project', target_id: 't-old' }
    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'owner', status: 'active' },
      { id: 'project-b', name: 'Project B', role: 'editor', status: 'active' }
    ])
    wrapper = mountPage()
    await flushPromises()
    await selectModel(POCKETXMOL)
    await prepareStructuralInputs()
    expect(blocked()).toBe(false)

    await wrapper.get('[data-testid="peptide-project"]').setValue('project-b')
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith({ query: { project_id: 'project-b' } })
    expect(wrapper.getComponent(PocketPicker).props('projectId')).toBe('project-b')
    expect(hidden('peptide-upload-structure-name')).toBe(true)
    expect(blocked()).toBe(true)
  })

  it('blocks submission when the project role is viewer or unknown and recovers on retry', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project' }
    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'viewer', status: 'active' }
    ])
    wrapper = mountPage()
    await flushPromises()
    await selectModel(POCKETXMOL)
    await prepareStructuralInputs()

    expect(blocked()).toBe(true)
    expect(get('peptide-access-notice').text()).toContain(t('tools.access.runForbidden'))

    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'editor', status: 'active' }
    ])
    await get('peptide-access-retry').trigger('click')
    await flushPromises()
    expect(hidden('peptide-access-notice')).toBe(true)
    expect(blocked()).toBe(false)
  })

  it('blocks submission when the project role cannot be confirmed and can retry', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project' }
    mocks.listProjects.mockResolvedValue([{ id: 'project', name: 'Demo Project', status: 'active' }])
    wrapper = mountPage()
    await flushPromises()
    await selectModel(POCKETXMOL)
    await prepareStructuralInputs()

    expect(blocked()).toBe(true)
    expect(get('peptide-access-notice').text()).toContain(t('tools.access.projectUnknown'))

    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'owner', status: 'active' }
    ])
    await get('peptide-access-retry').trigger('click')
    await flushPromises()
    expect(hidden('peptide-access-notice')).toBe(true)
    expect(blocked()).toBe(false)
  })

  it('does not submit with an old source file after switching protein source', async () => {
    await selectModel(POCKETXMOL)
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload('peptide-upload-structure', structureFile('old.pdb', 'ATOM      1  CA  ALA A   1 0.0 0.0 0.0\nEND\n'))
    await get('molecule-pocket-mode-coords').trigger('click')
    await get('molecule-center-x').setValue('1')
    await get('molecule-center-y').setValue('2')
    await get('molecule-center-z').setValue('3')
    await flushPromises()
    expect(blocked()).toBe(false)

    await get('peptide-source-mode').get('button[value="project"]').trigger('click')
    await flushPromises()
    expect(hidden('peptide-upload-structure-name')).toBe(true)
    expect(blocked()).toBe(true)
  })

  it('aborts leftover upload when project switches during upload and never submits to the new project', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project' }
    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'owner', status: 'active' },
      { id: 'project-b', name: 'Project B', role: 'owner', status: 'active' }
    ])
    wrapper = mountPage()
    await flushPromises()
    await selectModel(POCKETXMOL)
    await get('peptide-source-mode').get('button[value="upload"]').trigger('click')
    await flushPromises()
    await chooseUpload('peptide-upload-structure', structureFile('a.pdb', 'ATOM      1  CA  ALA A   1 0.0 0.0 0.0\nEND\n'))
    await get('molecule-pocket-mode-coords').trigger('click')
    await get('molecule-center-x').setValue('1')
    await get('molecule-center-y').setValue('2')
    await get('molecule-center-z').setValue('3')
    await flushPromises()

    let resolveUpload: (value: { data: { id: string } }) => void = () => undefined
    mocks.upload.mockImplementation(
      () => new Promise(resolve => { resolveUpload = resolve })
    )
    await submit().trigger('click')
    await flushPromises()

    // 上传途中切到 B（再切回 A 也应保持作废）：旧上传回执不能触发提交或跳转。
    await (wrapper.vm as unknown as { handleProjectSelect: (id: string) => void }).handleProjectSelect('project-b')
    await flushPromises()
    await (wrapper.vm as unknown as { handleProjectSelect: (id: string) => void }).handleProjectSelect('project')
    await flushPromises()
    resolveUpload({ data: { id: 'file-old-project' } })
    await flushPromises()

    expect(mocks.submit).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()
    expect((wrapper.vm as unknown as { submitting: boolean }).submitting).toBe(false)
  })

  it('ignores a stale submit response after switching project and back during the request', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project' }
    mocks.listProjects.mockResolvedValue([
      { id: 'project', name: 'Demo Project', role: 'owner', status: 'active' },
      { id: 'project-b', name: 'Project B', role: 'owner', status: 'active' }
    ])
    wrapper = mountPage()
    await flushPromises()
    await selectModel(POCKETXMOL)
    await prepareStructuralInputs()
    expect(blocked()).toBe(false)

    let resolveSubmit: (value: { data: { id: string } }) => void = () => undefined
    mocks.submit.mockImplementation(() => new Promise(resolve => { resolveSubmit = resolve }))
    await submit().trigger('click')
    await flushPromises()

    const vm = wrapper.vm as unknown as { handleProjectSelect: (id: string) => void; submitting: boolean }
    vm.handleProjectSelect('project-b')
    await flushPromises()
    vm.handleProjectSelect('project')
    await flushPromises()
    resolveSubmit({ data: { id: 'task-stale' } })
    await flushPromises()

    expect(mocks.push).not.toHaveBeenCalled()
    expect(vm.submitting).toBe(false)
  })

  it('#720 renders ProjectWorkspaceNav standalone when project is bound and hides it when embedded via initialProjectId', async () => {
    wrapper.unmount()
    mocks.query = { project_id: 'project' }
    const navStub = { props: ['projectId'], template: '<nav data-testid="workspace-nav" :data-project-id="projectId" />' }
    const baseStubs = {
      ProjectWorkspaceNav: navStub,
      PocketPicker,
      ModelSelect,
      AppPageHeader: true,
      ModelParameterForm: ParameterForm,
      'a-alert': Alert,
      'a-radio-button': RadioButton,
      'a-radio-group': RadioGroup,
      'a-select': Select,
      'a-button': Button,
      'a-upload': Upload,
      'a-input-number': InputNumber,
      'a-spin': defineComponent({ template: '<div><slot /></div>' })
    }
    wrapper = mount(PeptideDesign, { global: { plugins: [i18n], stubs: baseStubs } })
    await flushPromises()
    expect(wrapper.find('[data-testid="workspace-nav"]').attributes('data-project-id')).toBe('project')

    wrapper.unmount()
    wrapper = mount(PeptideDesign, {
      props: { initialProjectId: 'project' },
      global: { plugins: [i18n], stubs: baseStubs }
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="workspace-nav"]').exists()).toBe(false)
  })
})
