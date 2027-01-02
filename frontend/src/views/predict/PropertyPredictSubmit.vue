<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { message } from 'ant-design-vue'
import AppPageHeader from '@/components/common/AppPageHeader.vue'
import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
import { getAllProjectArtifacts } from '@/api/artifacts'
import { uploadFile } from '@/api/files'
import { exportCandidateSet, listCandidateSets } from '@/api/compounds'
import { submitToolTask } from '@/api/predict'
import { listProjects } from '@/api/projects'
import { getTarget, listStructures, listTargets } from '@/api/targets'
import { structureOptionLabel } from '@/domain/targets/structure-option'
import ModelSelect from '@/components/design/ModelSelect.vue'
import ModelParameterForm from '@/components/design/ModelParameterForm.vue'
import Smiles2DCell from '@/components/tasks/Smiles2DCell.vue'
import ToolInputSourceSelector from '@/components/tools/ToolInputSourceSelector.vue'
import ToolAccessNotice from '@/components/tools/ToolAccessNotice.vue'
import { resolveModelFamily } from '@/domain/design/modelFamilies'
import { useModelOptions } from '@/composables/useModelOptions'
import { useParameterMemory } from '@/composables/useParameterMemory'
import { useOperationGuard } from '@/composables/useOperationGuard'
import { useProjectAccess } from '@/composables/useProjectAccess'
import { useRequestSequence } from '@/composables/useRequestSequence'
import {
  buildToolInputSourceOptions,
  toolSourceOption
} from '@/domain/tools/input-sources'
import { saveBlobAsFile } from '@/utils/protected-file-access'
import { buildInlineSmilesFile as makeInlineSmilesFile, parseInlineSmiles } from '@/domain/molecules/submission-smiles'
import {
  buildDefaultValues,
  normalizeParameters,
  validateParameters,
  type ParameterValues
} from '@/domain/tools/parameterSchema'
import {
  ADMET_TOOL_SLUG,
  PREDICT_GROUP_I18N,
  PREDICT_TASK_GROUPS
} from '@/types/predict'
import type { PredictTaskGroup } from '@/types/predict'
import type { TypedArtifact } from '@/types/artifacts'
import type { CandidateSet } from '@/types/compounds'
import type { ProteinDetail, ProteinStructureDetail, TargetSummary } from '@/types/targets'

const props = withDefaults(
  defineProps<{
    projectIdOverride?: string
    /** 宿主直接指定初始预测类型（向导把亲和力单独做成一步时用）。 */
    initialType?: 'admet' | 'affinity' | 'property'
    initialGroups?: PredictTaskGroup[]
  }>(),
  { projectIdOverride: '', initialType: undefined, initialGroups: undefined }
)

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

/**
 * 项目上下文解析顺序：宿主传入 > URL query > 路由参数。
 * 三者都没有时页面**不能**再当作可用状态——任务的输入物化（standard_input_uploads →
 * ArtifactVersion）依赖 project_id，缺项目连"直接上传文件"都会在执行器阶段失败，
 * 所以这里保留空值并引导用户用页面上的项目选择器补选。
 */
const projectId = computed(() => {
  if (props.projectIdOverride) return props.projectIdOverride
  const raw = route.query.project_id
  if (typeof raw === 'string' && raw) return raw
  const paramId = route.params?.projectId
  return typeof paramId === 'string' ? paramId : ''
})

const projectAccess = useProjectAccess({
  projectId,
  action: 'run',
  loader: async () => (await listProjects()).data.items ?? []
})
const projectAccessLoading = projectAccess.loading
const projectOptions = computed(() =>
  projectAccess.projects.value.map(item => ({ label: item.name, value: item.id }))
)
const projectName = computed(
  () => projectAccess.projects.value.find(item => item.id === projectId.value)?.name ?? ''
)

/** 分子来源（ADMET / RDKit 描述符）：本地上传 / 项目候选集 / 项目分子表 / 手动输入。 */
const moleculeSourceOptions = computed(() =>
  buildToolInputSourceOptions([
    toolSourceOption('upload', 'upload', { testId: 'predict-submit-source-upload' }),
    toolSourceOption('history', 'candidate', {
      labelKey: 'tools.inputSource.candidateSet',
      testId: 'predict-submit-source-candidate'
    }),
    toolSourceOption('history', 'artifact', {
      labelKey: 'tools.inputSource.moleculeTable',
      testId: 'predict-submit-source-artifact'
    }),
    toolSourceOption('manual', 'smiles', { testId: 'predict-submit-source-smiles' })
  ])
)
/** 亲和力输入来源：本地上传 / 项目数据（靶点结构与项目候选集/产物）。 */
const affinitySourceOptions = computed(() =>
  buildToolInputSourceOptions([
    toolSourceOption('upload', 'upload', { testId: 'predict-affinity-source-upload' }),
    toolSourceOption('project', 'project', { testId: 'predict-affinity-source-project' })
  ])
)

const source = ref<'upload' | 'candidate' | 'artifact' | 'smiles'>('upload')
const sourceUserTouched = ref(false)
const affinitySourceUserTouched = ref(false)
let autoSelectingSource = false
let autoSelectingAffinitySource = false
const smilesFile = ref<File | null>(null)
const smilesFileName = ref('')
/** 上游（分子生成 / 虚拟筛选等）已经把文件落盘时，直接用 file_id 当输入，不再重复上传。 */
const preuploadedFileId = ref('')
const preuploadedFilename = ref('')
/** 手动粘贴 SMILES：DrugFlow 式「即时预览后再提交」。 */
const inlineSmiles = ref('')
const filePreview = ref<string[]>([])
const candidateSets = ref<CandidateSet[]>([])
const candidateSetId = ref<string>('')
const moleculeArtifactId = ref<string>('')
const admetParams = ref<ParameterValues>({})

const requestTrackers = { targets: useRequestSequence(), proteins: useRequestSequence(), structures: useRequestSequence(), candidateSets: useRequestSequence(), artifacts: useRequestSequence(), preview: useRequestSequence() }


const EXAMPLE_SMILES = [
  'CC(=O)Oc1ccccc1C(=O)O', // Aspirin
  'CC(C)Cc1ccc(cc1)C(C)C(=O)O', // Ibuprofen
  'Cn1cnc2c1c(=O)n(C)c(=O)n2C', // Caffeine
  'CN(C)C(=N)NC(=N)N', // Metformin
  'CC(=O)Nc1ccc(O)cc1', // Acetaminophen
  'CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CCC(O)CC(O)CC(=O)O' // Atorvastatin
]

// 工具页 / 项目单步工具通过 ?type=&tool= 进入时，预选对应能力族的模型。
const routeTool = typeof route.query.tool === 'string' ? route.query.tool : undefined

// 显式 type 优先；只带 ?tool=<affinity slug> 时按模型能力族兜底推断，
// 避免亲和力工具落到 ADMET 表单。
function resolvePredictType(type: unknown, tool?: string): 'admet' | 'affinity' | 'property' {
  if (props.initialType) return props.initialType
  if (type === 'affinity') return 'affinity'
  if (type === 'admet') return 'admet'
  if (type === 'property') return 'property'
  const family = tool ? resolveModelFamily({ slug: tool }) : null
  if (family === 'affinity') return 'affinity'
  if (family === 'property_prediction') return 'property'
  return 'admet'
}
const routePredictType = resolvePredictType(route.query.type, routeTool)

// 同类 ADMET/性质预测模型可自由选择；默认 molp-pc。
const {
  options: modelOptions,
  selectedSlug,
  selectedOption: admetSelected,
  loading: modelLoading,
  load: loadModels
} = useModelOptions('admet_prediction', {
  defaultSlug: ADMET_TOOL_SLUG,
  initialSlug: routePredictType === 'admet' ? routeTool : undefined
})

// 预测类型：ADMET 分子性质 / 结合亲和力（亲和力属于评估验证→性质预测环节）。
// 宿主可以固定初始类型，避免"点了亲和力这一步却停在上传 SMILES 的表单上"。
const predictType = ref(routePredictType)
watch([() => route.query.type, () => route.query.tool], ([type, tool]) => {
  predictType.value = resolvePredictType(type, typeof tool === 'string' ? tool : undefined)
})
const {
  options: affinityOptions,
  selectedSlug: affinitySlug,
  selectedOption: affinitySelected,
  loading: affinityLoading,
  load: loadAffinityModels
} = useModelOptions('affinity', {
  defaultSlug: 'msign-affinity-prediction',
  initialSlug: routePredictType === 'affinity' ? routeTool : undefined
})

// 传统 CADD 描述符：默认使用工具链中的 rdkit-properties。
const {
  options: propertyOptions,
  selectedSlug: propertySlug,
  selectedOption: propertySelected,
  loading: propertyLoading,
  load: loadPropertyModels
} = useModelOptions('property_prediction', {
  defaultSlug: 'rdkit-properties',
  initialSlug: routePredictType === 'property' ? routeTool : undefined
})

const proteinPdbFile = ref<File | null>(null)
const proteinPdbName = ref('')
const ligandSdfFile = ref<File | null>(null)
const ligandSdfName = ref('')
const ligandSmilesFile = ref<File | null>(null)
const ligandSmilesName = ref('')
const affinityParams = ref<ParameterValues>({})
const propertyParams = ref<ParameterValues>({})

// 亲和力的输入来源：本地上传 / 项目内已有资产（靶点结构 + 候选集）。
const affinitySource = ref<'upload' | 'project'>('upload')
const targets = ref<TargetSummary[]>([])
const proteins = ref<ProteinDetail[]>([])
const structures = ref<ProteinStructureDetail[]>([])
const selectedTargetId = ref('')
const selectedProteinId = ref('')
const selectedStructureId = ref('')
const affinityCandidateSetId = ref('')
const ARTIFACT_REFRESH_TTL_MS = 30_000
const projectArtifacts = ref<TypedArtifact[]>([])
const artifactsLoading = ref(false)
const affinityLigandArtifactId = ref('')
let artifactsLoadedAt = 0
let artifactsLoadedProjectId = ''

const requires3dLigandSdf = computed(
  () => affinitySlug.value === 'msign-affinity-prediction' && affinityInputFields.value.includes('ligand_sdf')
)

function artifactCandidateFilenames(artifact: TypedArtifact): string[] {
  const version = artifact.latest_version
  const names = version
    ? [version.filename, ...(version.files ?? []).map(file => file.filename)]
    : [artifact.name]
  return names.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
}

function is3dLigandSdfArtifact(artifact: TypedArtifact): boolean {
  const filenames = artifactCandidateFilenames(artifact)
  const hasSdfFilename = filenames.some(name => /\.(sdf|sd)$/i.test(name.trim()))
  const explicitTypes = [artifact.artifact_type, artifact.semantic_type, artifact.standard_type]
    .filter((value): value is string => typeof value === 'string' && Boolean(value))
  if (explicitTypes.length > 0) {
    const isLigand = explicitTypes.some(value => value === 'ligand_structure' || value.startsWith('ligand_structure@'))
    return isLigand && hasSdfFilename
  }
  return hasSdfFilename
}

function isMoleculeTableArtifact(artifact: TypedArtifact): boolean {
  const explicitTypes = [artifact.artifact_type, artifact.semantic_type, artifact.standard_type]
    .filter((value): value is string => typeof value === 'string' && Boolean(value))
  if (explicitTypes.length > 0) {
    return explicitTypes.some(value => value === 'molecule_table' || value.startsWith('molecule_table@'))
  }
  const filenames = artifactCandidateFilenames(artifact)
  return filenames.some(name => /\.(csv|smi|smiles|txt)$/i.test(name.trim()))
}

const moleculeTableArtifactOptions = computed(() =>
  projectArtifacts.value
    .filter(isMoleculeTableArtifact)
    .map(artifact => {
      const filename = artifact.latest_version?.filename || artifact.name || ''
      const name = artifact.name || filename || artifact.id
      const version = artifact.latest_version?.version
      const detail = [filename, typeof version === 'number' ? `v${version}` : ''].filter(Boolean).join(' · ')
      return {
        label: detail ? `${name} (${detail})` : name,
        value: artifact.latest_version?.id || artifact.id
      }
    })
)

const affinityLigandArtifactOptions = computed(() =>
  projectArtifacts.value
    .filter(is3dLigandSdfArtifact)
    .map(artifact => {
      const filename = artifact.latest_version?.filename || artifact.name || ''
      const name = artifact.name || filename || artifact.id
      const version = artifact.latest_version?.version
      const detail = [filename, typeof version === 'number' ? `v${version}` : ''].filter(Boolean).join(' · ')
      return {
        label: detail ? `${name} (${detail})` : name,
        value: artifact.latest_version?.id || artifact.id
      }
    })
)

const admetSchema = computed(() => admetSelected.value?.parameterSchema ?? null)
const affinitySchema = computed(() => affinitySelected.value?.parameterSchema ?? null)
const propertySchema = computed(() => propertySelected.value?.parameterSchema ?? null)
const admetMemory = useParameterMemory({
  scope: 'predict-admet',
  slug: selectedSlug,
  schema: admetSchema
})
const affinityMemory = useParameterMemory({
  scope: 'predict-affinity',
  slug: affinitySlug,
  schema: affinitySchema,
  omitKeys: ['sequence']
})
const propertyMemory = useParameterMemory({
  scope: 'predict-property',
  slug: propertySlug,
  schema: propertySchema
})
const usesProjectSequence = computed(() => affinitySlug.value === 'boltz2-affinity-prediction' && affinitySource.value === 'project')
const projectSequence = computed(() => proteins.value.find(item => item.id === selectedProteinId.value)?.sequence?.trim() ?? '')
const effectiveAffinityParams = computed(() => usesProjectSequence.value && projectSequence.value
  ? { ...affinityParams.value, sequence: projectSequence.value }
  : affinityParams.value)
const affinityInputFields = computed(() => affinitySelected.value?.inputFields ?? [])

const targetOptions = computed(() =>
  targets.value.map(item => ({ label: item.name, value: item.id }))
)
const proteinOptions = computed(() => proteins.value.map(item => ({ label: item.name, value: item.id })))
/** 只有落过盘的结构才能当输入（`file:<id>` 可物化成 ArtifactVersion）。 */
const structureOptions = computed(() =>
  structures.value
    .filter(item => Boolean(item.prepared_file_id || item.structure_file_id))
    .map(item => ({
      label: buildStructureLabel(item),
      value: item.id
    }))
)
const selectedStructure = computed(
  () => structures.value.find(item => item.id === selectedStructureId.value) ?? null
)
const selectedStructureFileId = computed(
  () => selectedStructure.value?.prepared_file_id || selectedStructure.value?.structure_file_id || ''
)

/** 该模型是否需要配体输入（SDF 或 SMILES 表任一）。 */
const ligandFieldsNeeded = computed(() => {
  const fields = affinityInputFields.value
  return fields.includes('ligand_sdf') || fields.includes('ligand_smiles')
})

/** 当前预测类型对应的工具解析结果（权限/可用性以公开工具列表返回为准）。 */
const activeSelectedOption = computed(() =>
  predictType.value === 'property'
    ? propertySelected.value
    : predictType.value === 'affinity'
      ? affinitySelected.value
      : admetSelected.value
)
const modelLoadings = computed(() => modelLoading.value || affinityLoading.value || propertyLoading.value)
const toolStatus = computed<'ready' | 'pending' | 'unavailable'>(() => {
  if (activeSelectedOption.value) return 'ready'
  return modelLoadings.value ? 'pending' : 'unavailable'
})
const submitBlockedReasonKey = computed(() => {
  const accessStatus = projectAccess.status.value
  if (accessStatus !== 'allowed') {
    return projectAccess.blockedReasonKey.value || 'tools.access.projectUnknown'
  }
  if (toolStatus.value === 'unavailable') return 'tools.access.toolUnavailable'
  if (toolStatus.value === 'pending') return 'tools.access.toolUnknown'
  return ''
})
const submitAccessRetryable = computed(
  () => !projectAccess.allowed.value || toolStatus.value !== 'ready'
)
async function retrySubmitAccess(): Promise<void> {
  if (!projectAccess.allowed.value) await projectAccess.retry()
  if (toolStatus.value !== 'ready') {
    await Promise.all([loadModels(), loadAffinityModels(), loadPropertyModels()])
  }
}

const affinityCanSubmit = computed(() => {
  if (submitting.value || !projectId.value) return false
  if (!projectAccess.allowed.value || toolStatus.value !== 'ready') return false
  const fields = affinityInputFields.value
  if (affinitySource.value === 'project') {
    if (fields.includes('protein_pdb') && !selectedStructureFileId.value) return false
    if (!fields.includes('protein_pdb') && fields.length === 0) return false
    if (requires3dLigandSdf.value) {
      if (!affinityLigandArtifactId.value) return false
    } else if (ligandFieldsNeeded.value && !affinityCandidateSetId.value) {
      return false
    }
    return validateParameters(affinitySchema.value, effectiveAffinityParams.value).length === 0
  }
  if (fields.includes('protein_pdb') && !proteinPdbFile.value) return false
  if (requires3dLigandSdf.value) {
    if (!ligandSdfFile.value) return false
  } else if (ligandFieldsNeeded.value) {
    const hasLigand =
      (fields.includes('ligand_sdf') && Boolean(ligandSdfFile.value)) ||
      (fields.includes('ligand_smiles') && Boolean(ligandSmilesFile.value))
    if (!hasLigand) return false
  }
  return validateParameters(affinitySchema.value, effectiveAffinityParams.value).length === 0
})

watch(affinitySource, () => {
  if (!autoSelectingAffinitySource) {
    affinitySourceUserTouched.value = true
    cancelPendingSubmit()
  }
}, { flush: 'sync' })
watch(predictType, () => cancelPendingSubmit(), { flush: 'sync' })

watch(
  admetSchema,
  schema => {
    admetParams.value = admetMemory.restore(schema).values
  },
  { immediate: true }
)

watch(
  affinitySchema,
  schema => {
    affinityParams.value = affinityMemory.restore(schema).values
  },
  { immediate: true }
)

watch(
  propertySchema,
  schema => {
    propertyParams.value = propertyMemory.restore(schema).values
  },
  { immediate: true }
)

watch(affinitySlug, () => {
  if (requires3dLigandSdf.value) {
    ligandSmilesFile.value = null
    ligandSmilesName.value = ''
    affinityCandidateSetId.value = ''
  } else {
    affinityLigandArtifactId.value = ''
  }
})

/** 亲和力来源切换：清空旧来源的文件与项目选择，避免切回旧来源或提交时带上旧数据。 */
function handleAffinitySourceChange(next: string, previous: string): void {
  if (next === previous) return
  if (!autoSelectingAffinitySource) affinitySourceUserTouched.value = true
  cancelPendingSubmit()
  if (next === 'upload') {
    selectedTargetId.value = ''
    selectedProteinId.value = ''
    selectedStructureId.value = ''
    affinityCandidateSetId.value = ''
    affinityLigandArtifactId.value = ''
    proteins.value = []
    structures.value = []
  } else {
    proteinPdbFile.value = null
    proteinPdbName.value = ''
    ligandSdfFile.value = null
    ligandSdfName.value = ''
    ligandSmilesFile.value = null
    ligandSmilesName.value = ''
    if (projectId.value && targets.value.length === 0) {
      void loadTargets()
    }
  }
}

watch(
  projectId,
  (id, oldId) => {
    if (oldId && id !== oldId) {
      // 换项目：作废在途提交并清掉旧项目的本地上传文件、上游文件与项目产物选择。
      cancelPendingSubmit()
      requestTrackers.preview.invalidate()
      smilesFile.value = null
      smilesFileName.value = ''
      filePreview.value = []
      proteinPdbFile.value = null
      proteinPdbName.value = ''
      ligandSdfFile.value = null
      ligandSdfName.value = ''
      ligandSmilesFile.value = null
      ligandSmilesName.value = ''
      preuploadedFileId.value = ''
      preuploadedFilename.value = ''
      candidateSetId.value = ''
      moleculeArtifactId.value = ''
      affinityCandidateSetId.value = ''
      affinityLigandArtifactId.value = ''
      selectedTargetId.value = ''
      selectedProteinId.value = ''
      selectedStructureId.value = ''
      sourceUserTouched.value = false
      affinitySourceUserTouched.value = false
      autoSelectingSource = true
      source.value = 'upload'
      autoSelectingSource = false
      autoSelectingAffinitySource = true
      affinitySource.value = 'upload'
      autoSelectingAffinitySource = false
      // The URL replacement may not have completed yet; mark this project's stale query as handled.
      appliedHandoffKey = getHandoffKey()
    }
    candidateSetId.value = ''
    moleculeArtifactId.value = ''
    affinityCandidateSetId.value = ''
    affinityLigandArtifactId.value = ''
    selectedTargetId.value = ''
    candidateSets.value = []
    projectArtifacts.value = []
    artifactsLoadedAt = 0
    artifactsLoadedProjectId = ''
    targets.value = []
    if (id) {
      void loadCandidateSets()
      void loadProjectArtifacts()
      void loadTargets()
    }
  },
  { immediate: true }
)

watch(selectedTargetId, id => {
  selectedProteinId.value = ''
  selectedStructureId.value = ''
  proteins.value = []
  structures.value = []
  if (id) {
    void loadProteins(id)
  }
})

watch(selectedProteinId, id => {
  selectedStructureId.value = ''
  structures.value = []
  if (id) {
    void loadStructures(id)
  }
})

const submitting = ref(false)
const formError = ref('')
const submitGuard = useOperationGuard()

function cancelPendingSubmit(): void {
  submitGuard.invalidate()
  submitting.value = false
}

const groupOptions = computed(() =>
  PREDICT_TASK_GROUPS.map(group => ({
    label: t(`predict.submit.${PREDICT_GROUP_I18N[group]}`),
    value: group
  }))
)

const candidateSetOptions = computed(() =>
  candidateSets.value.map(item => ({ label: item.name, value: item.id }))
)

function extractSmiles(raw: string): string[] {
  return parseInlineSmiles(raw).validRows.map(row => row.smiles)
}

function hasExplicitMoleculeHandoff(): boolean {
  return Boolean(
    preuploadedFileId.value ||
    smilesFile.value ||
    inlineSmiles.value.trim() ||
    route.query.file_id ||
    route.query.candidate_set_id
  )
}

function applySmartMoleculeSourceDefault(): void {
  if (!projectId.value || sourceUserTouched.value || hasExplicitMoleculeHandoff()) return
  if (candidateSets.value.length > 0) {
    if (source.value !== 'candidate') {
      autoSelectingSource = true
      source.value = 'candidate'
      autoSelectingSource = false
    }
    return
  }
  if (moleculeTableArtifactOptions.value.length > 0 && source.value === 'upload') {
    autoSelectingSource = true
    source.value = 'artifact'
    autoSelectingSource = false
  }
}

function applySmartAffinitySourceDefault(): void {
  if (
    !projectId.value ||
    affinitySourceUserTouched.value ||
    proteinPdbFile.value ||
    ligandSdfFile.value ||
    ligandSmilesFile.value
  ) {
    return
  }
  if (targets.value.length > 0 && affinitySource.value === 'upload') {
    autoSelectingAffinitySource = true
    affinitySource.value = 'project'
    autoSelectingAffinitySource = false
  }
}

watch(source, nextSource => {
  if (applyingHandoff || autoSelectingSource) return
  sourceUserTouched.value = true
  cancelPendingSubmit()
  if (nextSource !== 'upload') {
    // 离开本地上传：清掉旧文件与预览，切回上传时不会复用旧文件。
    requestTrackers.preview.invalidate()
    smilesFile.value = null
    smilesFileName.value = ''
    filePreview.value = []
    preuploadedFileId.value = ''
    preuploadedFilename.value = ''
  }
  if (nextSource !== 'candidate') candidateSetId.value = ''
  if (nextSource !== 'artifact') moleculeArtifactId.value = ''
  if (nextSource !== 'smiles') inlineSmiles.value = ''
  const query = { ...route.query }
  delete query.file_id
  delete query.filename
  delete query.candidate_set_id
  appliedHandoffKey = `${String(query.candidate_set_id ?? '')}|${String(query.file_id ?? '')}|${String(query.filename ?? '')}|${projectId.value}`
  void router.replace({ query })
}, { flush: 'sync' })

const previewMolecules = computed(() => {
  if (source.value === 'smiles') return extractSmiles(inlineSmiles.value)
  if (source.value === 'upload') return filePreview.value
  return []
})
const previewSlice = computed(() => previewMolecules.value.slice(0, 12))
const showLivePreview = computed(() => {
  if (predictType.value !== 'admet' && predictType.value !== 'property') return false
  if (source.value === 'smiles') return true
  return source.value === 'upload' && !preuploadedFileId.value
})

watch(smilesFile, async file => {
  const seq = requestTrackers.preview.next()
  filePreview.value = []
  if (!file) return
  try {
    const text = await file.text()
    if (requestTrackers.preview.isCurrent(seq) && smilesFile.value === file) filePreview.value = extractSmiles(text)
  } catch {
    if (requestTrackers.preview.isCurrent(seq)) filePreview.value = []
  }
})

/** 加载示例：一键填入 6 个经典药物分子，方便先看到预览效果。 */
function loadExampleSmiles(): void {
  inlineSmiles.value = EXAMPLE_SMILES.join('\n')
  message.success(t('predict.submit.exampleLoaded'))
}

function copySmiles(value: string): void {
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
  if (clipboard && typeof clipboard.writeText === 'function') {
    void clipboard.writeText(value).then(
      () => message.success(t('predict.submit.copied')),
      () => undefined
    )
  }
}

function removeInlineSmilesAt(index: number): void {
  const values = extractSmiles(inlineSmiles.value)
  values.splice(index, 1)
  inlineSmiles.value = values.join('\n')
}

function buildInlineSmilesFile(): File {
  return makeInlineSmilesFile(parseInlineSmiles(inlineSmiles.value).validRows)
}

/**
 * 上游跳转带过来的上下文：
 * - `candidate_set_id`：直接切到候选集模式并选中；
 * - `file_id`（+ 可选 `filename`）：文件已落盘，上传模式展示为已选文件，提交时直接复用。
 */
let appliedHandoffKey = ''
let applyingHandoff = false
function getHandoffKey(): string {
  return `${String(route.query.candidate_set_id ?? '')}|${String(route.query.file_id ?? '')}|${String(
    route.query.filename ?? ''
  )}|${projectId.value}`
}

function applyQueryHandoff(): void {
  const candidateQuery = route.query.candidate_set_id
  const fileQuery = route.query.file_id
  const filenameQuery = route.query.filename
  const key = getHandoffKey()
  if (key === appliedHandoffKey) return
  appliedHandoffKey = key

  applyingHandoff = true
  if (typeof candidateQuery === 'string' && candidateQuery) {
    source.value = 'candidate'
    candidateSetId.value = candidateQuery
    moleculeArtifactId.value = ''
    smilesFile.value = null
    smilesFileName.value = ''
    preuploadedFileId.value = ''
    preuploadedFilename.value = ''
    queueMicrotask(() => { applyingHandoff = false })
    return
  }
  if (typeof fileQuery === 'string' && fileQuery) {
    source.value = 'upload'
    preuploadedFileId.value = fileQuery
    preuploadedFilename.value = typeof filenameQuery === 'string' ? filenameQuery : ''
    smilesFile.value = null
    smilesFileName.value = ''
    candidateSetId.value = ''
    moleculeArtifactId.value = ''
    filePreview.value = []
    queueMicrotask(() => { applyingHandoff = false })
    return
  }
  preuploadedFileId.value = ''
  preuploadedFilename.value = ''
  candidateSetId.value = ''
  if (source.value === 'candidate' && !sourceUserTouched.value && candidateSets.value.length === 0) {
    source.value = 'upload'
  }
  queueMicrotask(() => { applyingHandoff = false })
}

const canSubmit = computed(() => {
  if (submitting.value || !projectId.value) {
    return false
  }
  if (!projectAccess.allowed.value || toolStatus.value !== 'ready') {
    return false
  }
  if (predictType.value === 'affinity') {
    return affinityCanSubmit.value
  }
  const schema = predictType.value === 'property' ? propertySchema.value : admetSchema.value
  const params = predictType.value === 'property' ? propertyParams.value : admetParams.value
  if (validateParameters(schema, params).length > 0) {
    return false
  }
  if (source.value === 'upload') {
    return Boolean(smilesFile.value || preuploadedFileId.value)
  }
  if (source.value === 'smiles') {
    return previewMolecules.value.length > 0
  }
  if (source.value === 'artifact') {
    return Boolean(
      moleculeArtifactId.value &&
        moleculeTableArtifactOptions.value.some(option => option.value === moleculeArtifactId.value)
    )
  }
  return Boolean(candidateSetId.value && candidateSets.value.some(item => item.id === candidateSetId.value))
})

/** 模型介绍默认折叠，按需展开查看模型说明与参数。 */
const modelExpanded = ref(false)
const activeModelOptions = computed(() =>
  predictType.value === 'property'
    ? propertyOptions.value
    : predictType.value === 'affinity'
      ? affinityOptions.value
      : modelOptions.value
)
const activeModelSlug = computed(() =>
  predictType.value === 'property'
    ? propertySlug.value
    : predictType.value === 'affinity'
      ? affinitySlug.value
      : selectedSlug.value
)
const activeModelName = computed(() => {
  const matched = activeModelOptions.value.find(option => option.slug === activeModelSlug.value)
  return matched?.name || activeModelSlug.value || '-'
})

const activeSchema = computed(() =>
  predictType.value === 'affinity'
    ? affinitySchema.value
    : predictType.value === 'property'
      ? propertySchema.value
      : admetSchema.value
)
const activeParams = computed(() =>
  predictType.value === 'affinity'
    ? effectiveAffinityParams.value
    : predictType.value === 'property'
      ? propertyParams.value
      : admetParams.value
)
const paramsReady = computed(
  () =>
    Boolean(activeSelectedOption.value) &&
    validateParameters(activeSchema.value, activeParams.value).length === 0
)
const inputReady = computed(() => {
  if (predictType.value === 'affinity') {
    const fields = affinityInputFields.value
    if (affinitySource.value === 'project') {
      if (fields.includes('protein_pdb') && !selectedStructureFileId.value) return false
      if (!fields.includes('protein_pdb') && fields.length === 0) return false
      if (requires3dLigandSdf.value) return Boolean(affinityLigandArtifactId.value)
      if (ligandFieldsNeeded.value) return Boolean(affinityCandidateSetId.value)
      return true
    }
    if (fields.includes('protein_pdb') && !proteinPdbFile.value) return false
    if (requires3dLigandSdf.value) return Boolean(ligandSdfFile.value)
    if (ligandFieldsNeeded.value) {
      return (
        (fields.includes('ligand_sdf') && Boolean(ligandSdfFile.value)) ||
        (fields.includes('ligand_smiles') && Boolean(ligandSmilesFile.value))
      )
    }
    return true
  }
  if (source.value === 'upload') return Boolean(smilesFile.value || preuploadedFileId.value)
  if (source.value === 'smiles') return previewMolecules.value.length > 0
  if (source.value === 'artifact') {
    return Boolean(
      moleculeArtifactId.value &&
        moleculeTableArtifactOptions.value.some(option => option.value === moleculeArtifactId.value)
    )
  }
  return Boolean(candidateSetId.value && candidateSets.value.some(item => item.id === candidateSetId.value))
})
const submitChecklist = computed(() => [
  {
    key: 'project',
    label: t('predict.submit.checkProject'),
    ok: Boolean(projectId.value) && projectAccess.allowed.value
  },
  { key: 'input', label: t('predict.submit.checkInput'), ok: inputReady.value },
  { key: 'model', label: t('predict.submit.checkModel'), ok: paramsReady.value }
])

/** 缺必填项时给出准确原因（提交按钮禁用时用户仍知道差什么）。 */
const submitMissingHint = computed(() => {
  if (!projectId.value || submitBlockedReasonKey.value) return ''
  if (predictType.value === 'affinity') {
    const fields = affinityInputFields.value
    if (affinitySource.value === 'project') {
      if (fields.includes('protein_pdb') && !selectedStructureFileId.value) {
        return t('predict.submit.needStructure')
      }
      if (requires3dLigandSdf.value) {
        return affinityLigandArtifactId.value ? '' : t('predict.submit.needLigandArtifact')
      }
      if (ligandFieldsNeeded.value && !affinityCandidateSetId.value) {
        return t('predict.submit.needCandidateSet')
      }
      return ''
    }
    if (fields.includes('protein_pdb') && !proteinPdbFile.value) {
      return t('predict.submit.needProteinPdb')
    }
    if (requires3dLigandSdf.value) {
      return ligandSdfFile.value ? '' : t('predict.submit.needLigandFile')
    }
    if (ligandFieldsNeeded.value) {
      const hasLigand =
        (fields.includes('ligand_sdf') && Boolean(ligandSdfFile.value)) ||
        (fields.includes('ligand_smiles') && Boolean(ligandSmilesFile.value))
      if (!hasLigand) return t('predict.submit.needLigandFile')
    }
    return ''
  }
  if (source.value === 'upload') {
    return smilesFile.value || preuploadedFileId.value ? '' : t('predict.submit.needFile')
  }
  if (source.value === 'candidate') {
    return candidateSetId.value ? '' : t('predict.submit.needCandidateSet')
  }
  if (source.value === 'artifact') {
    return moleculeArtifactId.value ? '' : t('predict.submit.needMoleculeArtifact')
  }
  return previewMolecules.value.length ? '' : t('predict.submit.needSmiles')
})

function buildStructureLabel(structure: ProteinStructureDetail): string {
  return structureOptionLabel(structure)
}

/** 选择项目后写回 URL，刷新/分享都能回到同一上下文。 */
function handleProjectChange(value: unknown): void {
  const id = typeof value === 'string' ? value : ''
  const query = { ...route.query }
  delete query.file_id
  delete query.filename
  delete query.candidate_set_id
  if (id) {
    query.project_id = id
  } else {
    delete query.project_id
  }
  if (id !== projectId.value) {
    preuploadedFileId.value = ''
    preuploadedFilename.value = ''
    candidateSetId.value = ''
    moleculeArtifactId.value = ''
    affinityCandidateSetId.value = ''
    sourceUserTouched.value = false
    affinitySourceUserTouched.value = false
    autoSelectingSource = true
    source.value = 'upload'
    autoSelectingSource = false
    // Avoid re-applying old route data while router.replace is pending.
    appliedHandoffKey = `${String(query.candidate_set_id ?? '')}|${String(query.file_id ?? '')}|${String(
      query.filename ?? ''
    )}|${id}`
  }
  void router.replace({ query })
}

const CSV_EXAMPLE = 'smiles,name\nCCO,ethanol\nc1ccccc1,benzene\nCC(=O)O,acetic acid\n'

async function downloadCsvExample(): Promise<void> {
  await saveBlobAsFile(CSV_EXAMPLE, 'smiles-example.csv', 'text/csv;charset=utf-8')
}

function handleBeforeUpload(file: File): boolean {
  smilesFile.value = file
  smilesFileName.value = file.name
  // 本地重新选了文件，就不再复用上游落盘的 file_id
  preuploadedFileId.value = ''
  preuploadedFilename.value = ''
  return false
}

function handleProteinUpload(file: File): boolean {
  proteinPdbFile.value = file
  proteinPdbName.value = file.name
  return false
}

function handleLigandSdfUpload(file: File): boolean {
  ligandSdfFile.value = file
  ligandSdfName.value = file.name
  return false
}

function handleLigandSmilesUpload(file: File): boolean {
  ligandSmilesFile.value = file
  ligandSmilesName.value = file.name
  return false
}

async function handleAffinitySubmit(): Promise<void> {
  formError.value = ''
  if (submitBlockedReasonKey.value) {
    formError.value = t(submitBlockedReasonKey.value)
    return
  }
  const snapshot = {
    projectId: projectId.value,
    source: affinitySource.value,
    fields: [...affinityInputFields.value],
    requires3dLigandSdf: requires3dLigandSdf.value,
    structureFileId: selectedStructureFileId.value,
    candidateSetId: affinityCandidateSetId.value,
    ligandArtifactId: affinityLigandArtifactId.value,
    proteinPdbFile: proteinPdbFile.value,
    ligandSdfFile: ligandSdfFile.value,
    ligandSmilesFile: ligandSmilesFile.value,
    toolSlug: affinitySlug.value,
    schema: affinitySchema.value,
    params: { ...effectiveAffinityParams.value }
  }
  const fields = new Set(snapshot.fields)
  if (!snapshot.projectId || validateParameters(snapshot.schema, snapshot.params).length > 0) return
  if (snapshot.source === 'project') {
    if (fields.has('protein_pdb') && !snapshot.structureFileId) return
    if (snapshot.requires3dLigandSdf) {
      if (!snapshot.ligandArtifactId) return
    } else if (ligandFieldsNeeded.value && !snapshot.candidateSetId) {
      return
    }
  } else {
    if (fields.has('protein_pdb') && !snapshot.proteinPdbFile) return
    if (snapshot.requires3dLigandSdf) {
      if (!snapshot.ligandSdfFile) return
    } else if (
      (fields.has('ligand_sdf') && !snapshot.ligandSdfFile && !snapshot.ligandSmilesFile) ||
      (fields.has('ligand_smiles') && !snapshot.ligandSmilesFile && !snapshot.ligandSdfFile)
    ) {
      return
    }
  }
  const opId = submitGuard.begin()
  submitting.value = true
  try {
    const standardInputUploads: Record<string, string> = {}
    const inputBindings: Record<string, string> = {}
    if (snapshot.source === 'project') {
      if (fields.has('protein_pdb')) standardInputUploads.protein_pdb = snapshot.structureFileId
      if (snapshot.requires3dLigandSdf) {
        inputBindings.ligand_sdf = snapshot.ligandArtifactId
      } else if (fields.has('ligand_smiles')) {
        if (!submitGuard.isCurrent(opId)) return
        const exported = await exportCandidateSet(snapshot.candidateSetId)
        if (!submitGuard.isCurrent(opId)) return
        if (!exported.data.file_id) throw new Error(t('predict.submit.uploadFailed'))
        standardInputUploads.ligand_smiles = exported.data.file_id
      }
    } else {
      if (fields.has('protein_pdb') && snapshot.proteinPdbFile) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(snapshot.proteinPdbFile)
        if (!submitGuard.isCurrent(opId)) return
        standardInputUploads.protein_pdb = uploaded.data.id
      }
      if (fields.has('ligand_sdf') && snapshot.ligandSdfFile) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(snapshot.ligandSdfFile)
        if (!submitGuard.isCurrent(opId)) return
        standardInputUploads.ligand_sdf = uploaded.data.id
      }
      if (!snapshot.requires3dLigandSdf && fields.has('ligand_smiles') && snapshot.ligandSmilesFile) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(snapshot.ligandSmilesFile)
        if (!submitGuard.isCurrent(opId)) return
        standardInputUploads.ligand_smiles = uploaded.data.id
      }
    }
    const normalizedAffinity = normalizeParameters(snapshot.schema, snapshot.params)
    affinityMemory.persist(normalizedAffinity)
    if (!submitGuard.isCurrent(opId)) return
    const task = await submitToolTask({
      toolSlug: snapshot.toolSlug,
      projectId: snapshot.projectId,
      name: `亲和力预测 ${new Date().toISOString().slice(0, 10)}`,
      params: normalizedAffinity,
      ...(Object.keys(inputBindings).length ? { inputBindings } : {}),
      standardInputUploads
    })
    if (!submitGuard.isCurrent(opId)) return
    message.success(t('predict.submit.success'))
    await router.push(`/tasks/${task.id}`)
  } catch (error) {
    if (submitGuard.isCurrent(opId)) {
      formError.value = error instanceof Error ? error.message : t('predict.submit.submitFailed')
    }
  } finally {
    if (submitGuard.isCurrent(opId)) submitting.value = false
  }
}

async function loadTargets(): Promise<void> {
  const parent = projectId.value
  const seq = requestTrackers.targets.next()
  if (!parent) { targets.value = []; return }
  try {
    const response = await listTargets(parent, { page: 1, page_size: 100 })
    if (requestTrackers.targets.isCurrent(seq) && projectId.value === parent) {
      targets.value = response.data.items ?? []
      applySmartAffinitySourceDefault()
    }
  } catch {
    if (requestTrackers.targets.isCurrent(seq) && projectId.value === parent) targets.value = []
  }
}

async function loadProteins(targetId: string): Promise<void> {
  const seq = requestTrackers.proteins.next()
  if (!targetId) { proteins.value = []; return }
  try {
    const response = await getTarget(targetId)
    if (requestTrackers.proteins.isCurrent(seq) && selectedTargetId.value === targetId) proteins.value = response.data.proteins ?? []
  } catch {
    if (requestTrackers.proteins.isCurrent(seq) && selectedTargetId.value === targetId) proteins.value = []
  }
}

async function loadStructures(proteinId: string): Promise<void> {
  const seq = requestTrackers.structures.next()
  if (!proteinId) { structures.value = []; return }
  try {
    const response = await listStructures(proteinId)
    if (requestTrackers.structures.isCurrent(seq) && selectedProteinId.value === proteinId) structures.value = response.data.items ?? []
  } catch {
    if (requestTrackers.structures.isCurrent(seq) && selectedProteinId.value === proteinId) structures.value = []
  }
}

async function loadCandidateSets(): Promise<void> {
  const parent = projectId.value
  const seq = requestTrackers.candidateSets.next()
  if (!parent) { candidateSets.value = []; return }
  try {
    const response = await listCandidateSets(parent, { page: 1, page_size: 100 })
    if (requestTrackers.candidateSets.isCurrent(seq) && projectId.value === parent) {
      candidateSets.value = response.data.items ?? []
      applySmartMoleculeSourceDefault()
    }
  } catch {
    if (requestTrackers.candidateSets.isCurrent(seq) && projectId.value === parent) candidateSets.value = []
  }
}

async function loadProjectArtifacts(): Promise<void> {
  const parent = projectId.value
  const seq = requestTrackers.artifacts.next()
  if (!parent) {
    projectArtifacts.value = []
    artifactsLoadedAt = 0
    artifactsLoadedProjectId = ''
    artifactsLoading.value = false
    return
  }
  artifactsLoading.value = true
  try {
    const response = await getAllProjectArtifacts(parent)
    if (requestTrackers.artifacts.isCurrent(seq) && projectId.value === parent) {
      projectArtifacts.value = response.data.items ?? []
      artifactsLoadedAt = Date.now()
      artifactsLoadedProjectId = parent
      if (
        affinityLigandArtifactId.value &&
        !affinityLigandArtifactOptions.value.some(option => option.value === affinityLigandArtifactId.value)
      ) {
        affinityLigandArtifactId.value = ''
        message.warning(t('predict.submit.ligandArtifactRemoved'))
      }
      if (
        moleculeArtifactId.value &&
        !moleculeTableArtifactOptions.value.some(option => option.value === moleculeArtifactId.value)
      ) {
        moleculeArtifactId.value = ''
        message.warning(t('predict.submit.moleculeArtifactRemoved'))
      }
      applySmartMoleculeSourceDefault()
    }
  } catch {
    if (requestTrackers.artifacts.isCurrent(seq) && projectId.value === parent) projectArtifacts.value = []
  } finally {
    if (requestTrackers.artifacts.isCurrent(seq)) artifactsLoading.value = false
  }
}

function handleLigandArtifactDropdownOpen(open: boolean): void {
  if (!open || !projectId.value) return
  const isFresh =
    artifactsLoadedProjectId === projectId.value &&
    artifactsLoadedAt > 0 &&
    Date.now() - artifactsLoadedAt < ARTIFACT_REFRESH_TTL_MS
  if (!isFresh) {
    void loadProjectArtifacts()
  }
}

async function resolveMoleculesFileId(snapshot: {
  source: 'upload' | 'candidate' | 'smiles'
  preuploadedFileId: string
  smilesFile: File | null
  inlineRows: ReturnType<typeof parseInlineSmiles>['validRows']
  candidateSetId: string
}): Promise<string> {
  if (snapshot.source === 'upload') {
    if (snapshot.preuploadedFileId) return snapshot.preuploadedFileId
    if (!snapshot.smilesFile) throw new Error(t('predict.submit.needFile'))
    return (await uploadFile(snapshot.smilesFile)).data.id
  }
  if (snapshot.source === 'smiles') {
    if (!snapshot.inlineRows.length) throw new Error(t('predict.submit.needSmiles'))
    return (await uploadFile(makeInlineSmilesFile(snapshot.inlineRows))).data.id
  }
  if (!snapshot.candidateSetId) throw new Error(t('predict.submit.needFile'))
  const exported = await exportCandidateSet(snapshot.candidateSetId)
  const fileId = exported.data.file_id
  if (!fileId) throw new Error(t('predict.submit.uploadFailed'))
  return fileId
}

async function handleSubmit(): Promise<void> {
  if (submitBlockedReasonKey.value) {
    formError.value = t(submitBlockedReasonKey.value)
    return
  }
  if (predictType.value === 'affinity') {
    await handleAffinitySubmit()
    return
  }
  const isProperty = predictType.value === 'property'
  formError.value = ''
  const snapshot = {
    projectId: projectId.value,
    source: source.value,
    preuploadedFileId: preuploadedFileId.value,
    smilesFile: smilesFile.value,
    inlineRows: parseInlineSmiles(inlineSmiles.value).validRows,
    candidateSetId: candidateSetId.value,
    moleculeArtifactId: moleculeArtifactId.value,
    toolSlug: isProperty ? propertySlug.value : selectedSlug.value,
    schema: isProperty ? propertySchema.value : admetSchema.value,
    params: { ...(isProperty ? propertyParams.value : admetParams.value) }
  }
  if (!snapshot.projectId) {
    formError.value = t('predict.submit.needProjectSubmit')
    return
  }
  if (snapshot.source === 'upload' && !snapshot.smilesFile && !snapshot.preuploadedFileId) {
    formError.value = t('predict.submit.needFile')
    return
  }
  if (snapshot.source === 'smiles' && !snapshot.inlineRows.length) {
    formError.value = t('predict.submit.needSmiles')
    return
  }
  if (snapshot.source === 'candidate' && !snapshot.candidateSetId) {
    formError.value = t('predict.submit.needFile')
    return
  }
  if (snapshot.source === 'artifact' && !snapshot.moleculeArtifactId) {
    formError.value = t('predict.submit.needMoleculeArtifact')
    return
  }
  if (validateParameters(snapshot.schema, snapshot.params).length > 0) return

  const opId = submitGuard.begin()
  submitting.value = true
  try {
    if (!submitGuard.isCurrent(opId)) return
    const slotName = isProperty ? 'molecules' : 'smiles_csv'
    const inputBindings: Record<string, string> = {}
    const standardInputUploads: Record<string, string> = {}
    if (snapshot.source === 'artifact') {
      inputBindings[slotName] = snapshot.moleculeArtifactId
    } else {
      const fileId = await resolveMoleculesFileId({
        source: snapshot.source,
        preuploadedFileId: snapshot.preuploadedFileId,
        smilesFile: snapshot.smilesFile,
        inlineRows: snapshot.inlineRows,
        candidateSetId: snapshot.candidateSetId
      })
      if (!submitGuard.isCurrent(opId)) return
      standardInputUploads[slotName] = fileId
    }
    const normalizedParams = normalizeParameters(snapshot.schema, snapshot.params)
    if (isProperty) {
      propertyMemory.persist(normalizedParams)
    } else {
      admetMemory.persist(normalizedParams)
    }
    if (!submitGuard.isCurrent(opId)) return
    const task = await submitToolTask({
      toolSlug: snapshot.toolSlug,
      projectId: snapshot.projectId,
      name: isProperty
        ? `RDKit 分子描述符 ${new Date().toISOString().slice(0, 10)}`
        : `ADMET 性质预测 ${new Date().toISOString().slice(0, 10)}`,
      params: normalizedParams,
      ...(Object.keys(inputBindings).length ? { inputBindings } : {}),
      standardInputUploads
    })
    if (!submitGuard.isCurrent(opId)) return
    message.success(t('predict.submit.success'))
    await router.push(`/tasks/${task.id}/predictions`)
  } catch (error) {
    if (submitGuard.isCurrent(opId)) {
      formError.value = error instanceof Error ? error.message : t('predict.submit.submitFailed')
    }
  } finally {
    if (submitGuard.isCurrent(opId)) submitting.value = false
  }
}

watch(() => route.query, applyQueryHandoff)
onMounted(() => {
  applyQueryHandoff()
  void loadModels()
  void loadAffinityModels()
  void loadPropertyModels()
  void loadCandidateSets()
})
</script>

<template>
  <main class="predict-submit" data-testid="predict-submit-page">
    <ProjectWorkspaceNav v-if="projectId && !projectIdOverride" :project-id="projectId" />
    <!-- 被设计流程内嵌时（传了 projectIdOverride）不渲染页面头：
         外层已有步骤标题，这里的「性质预测 / 勾选指标组后提交 ADMET 任务」反而与
         当前正在做的亲和力预测对不上。 -->
    <AppPageHeader
      v-if="!projectIdOverride"
      :title="t('predict.submit.title')"
      :subtitle="t('predict.submit.subtitle')"
      show-back
    />

    <a-card
      v-if="!projectIdOverride"
      class="predict-submit__card"
      :title="t('predict.submit.project')"
    >
      <a-select
        :value="projectId || undefined"
        style="width: 100%; max-width: 320px"
        show-search
        option-filter-prop="label"
        :options="projectOptions"
        :loading="projectAccessLoading"
        :placeholder="t('predict.submit.projectPlaceholder')"
        data-testid="predict-submit-project"
        @change="handleProjectChange"
      />
      <p v-if="!projectId" class="predict-submit__hint">{{ t('predict.submit.projectHint') }}</p>
      <p v-else-if="projectName" class="predict-submit__selected">
        {{ t('predict.submit.projectCurrent') }}: {{ projectName }}
      </p>
    </a-card>

    <a-card class="predict-submit__card" :title="t('predict.submit.type')">
      <a-radio-group v-model:value="predictType" button-style="solid">
        <a-radio-button value="admet" data-testid="predict-type-admet">
          {{ t('predict.submit.typeAdmet') }}
        </a-radio-button>
        <a-radio-button value="property" data-testid="predict-type-property">
          {{ t('predict.submit.typeProperty') }}
        </a-radio-button>
        <a-radio-button value="affinity" data-testid="predict-type-affinity">
          {{ t('predict.submit.typeAffinity') }}
        </a-radio-button>
      </a-radio-group>
    </a-card>

    <a-card v-if="predictType === 'admet' || predictType === 'property'" class="predict-submit__card" data-testid="predict-submit-source-card" :title="t('predict.submit.source')">
      <ToolInputSourceSelector
        v-model="source"
        :options="moleculeSourceOptions"
        test-id="predict-submit-source"
        root-test-id="predict-submit-source-selector"
        :disabled="submitting"
      >
        <template #upload>
      <div class="predict-submit__block">
        <a-upload
          :before-upload="handleBeforeUpload"
          :max-count="1"
          accept=".csv"
          :file-list="[]"
        >
          <a-button>{{ t('predict.submit.chooseFile') }}</a-button>
        </a-upload>
        <p class="predict-submit__hint">{{ t('predict.submit.uploadHint') }}</p>
        <div class="predict-submit__csv-guide" data-testid="predict-submit-csv-guide">
          <div class="predict-submit__csv-guide-head">
            <strong>{{ t('predict.submit.csvGuideTitle') }}</strong>
            <a-button
              type="link"
              size="small"
              data-testid="predict-submit-download-example"
              @click="downloadCsvExample"
            >
              {{ t('predict.submit.downloadCsvExample') }}
            </a-button>
          </div>
          <ul class="predict-submit__csv-guide-list">
            <li>{{ t('predict.submit.csvGuideEncoding') }}</li>
            <li>{{ t('predict.submit.csvGuideRequired') }}</li>
            <li>{{ t('predict.submit.csvGuideOptional') }}</li>
            <li v-if="predictType === 'property'">{{ t('predict.submit.csvGuideProperty') }}</li>
          </ul>
          <pre class="predict-submit__csv-example">{{ CSV_EXAMPLE }}</pre>
        </div>
        <p v-if="smilesFileName" class="predict-submit__selected">
          {{ t('predict.submit.selectedFile') }}: {{ smilesFileName }}
        </p>
        <template v-if="preuploadedFileId">
          <p class="predict-submit__selected" data-testid="predict-submit-preuploaded">
            {{ t('predict.submit.preuploadedFile') }}:
            {{ preuploadedFilename || preuploadedFileId }}
          </p>
          <p class="predict-submit__hint">{{ t('predict.submit.preuploadedHint') }}</p>
        </template>
      </div>
        </template>

        <template #candidate>
      <div class="predict-submit__block" data-testid="predict-submit-candidate-block">
        <a-select
          v-model:value="candidateSetId"
          style="width: 100%; max-width: 320px"
          :options="candidateSetOptions"
          :placeholder="t('predict.submit.candidateSetPlaceholder')"
          :not-found-content="t('predict.submit.noCandidateSets')"
        />
        <p v-if="!projectId" class="predict-submit__hint">{{ t('predict.submit.needProject') }}</p>
        <p
          v-else-if="candidateSets.length === 0"
          class="predict-submit__hint"
          data-testid="predict-submit-empty-project-hint"
        >
          {{ t('predict.submit.emptyProjectHint') }}
        </p>
      </div>
        </template>

        <template #artifact>
      <div class="predict-submit__block" data-testid="predict-submit-artifact-block">
        <a-select
          v-model:value="moleculeArtifactId"
          style="width: 100%; max-width: 420px"
          :options="moleculeTableArtifactOptions"
          :loading="artifactsLoading"
          :placeholder="t('predict.submit.moleculeArtifactPlaceholder')"
          :not-found-content="t('predict.submit.noMoleculeArtifacts')"
          data-testid="predict-submit-molecule-artifact"
          @dropdown-visible-change="handleLigandArtifactDropdownOpen"
        />
        <p v-if="!projectId" class="predict-submit__hint">{{ t('predict.submit.needProject') }}</p>
        <p v-else-if="!artifactsLoading && moleculeTableArtifactOptions.length === 0" class="predict-submit__hint">
          {{ t('predict.submit.noMoleculeArtifacts') }}
        </p>
        <p v-else class="predict-submit__hint">{{ t('predict.submit.moleculeArtifactHint') }}</p>
      </div>
        </template>

        <template #smiles>
      <div class="predict-submit__block">
        <a-textarea
          v-model:value="inlineSmiles"
          class="predict-submit__smiles-input"
          :rows="6"
          :placeholder="t('predict.submit.smilesPlaceholder')"
          data-testid="predict-submit-smiles-input"
        />
        <div class="predict-submit__actions">
          <a-button data-testid="predict-submit-load-example" @click="loadExampleSmiles">
            {{ t('predict.submit.loadExample') }}
          </a-button>
          <a-button v-if="inlineSmiles" @click="inlineSmiles = ''">
            {{ t('predict.submit.clearSmiles') }}
          </a-button>
        </div>
        <p class="predict-submit__hint">{{ t('predict.submit.smilesHint') }}</p>
      </div>
        </template>
      </ToolInputSourceSelector>

      <div v-if="showLivePreview" class="predict-submit__preview" data-testid="predict-submit-preview">
        <div class="predict-submit__preview-head">
          <strong>{{ t('predict.submit.previewTitle') }}</strong>
          <span data-testid="predict-submit-preview-count">
            {{ t('predict.submit.previewCount', { count: previewMolecules.length }) }}
          </span>
        </div>
        <p v-if="!previewMolecules.length" class="predict-submit__hint">
          {{ t('predict.submit.previewEmpty') }}
        </p>
        <div v-else class="predict-submit__preview-grid">
          <div
            v-for="(smiles, index) in previewSlice"
            :key="`${smiles}-${index}`"
            class="predict-submit__preview-item"
            data-testid="predict-submit-preview-item"
          >
            <Smiles2DCell :smiles="smiles" :width="120" :height="76" />
            <code class="predict-submit__smiles-text" :title="smiles">{{ smiles }}</code>
            <div class="predict-submit__preview-actions">
              <a-button type="link" size="small" @click="copySmiles(smiles)">
                {{ t('predict.submit.copySmiles') }}
              </a-button>
              <a-button
                v-if="source === 'smiles'"
                type="link"
                size="small"
                data-testid="predict-submit-preview-remove"
                @click="removeInlineSmilesAt(index)"
              >
                {{ t('predict.submit.removeSmiles') }}
              </a-button>
            </div>
          </div>
        </div>
        <p v-if="previewMolecules.length > 12" class="predict-submit__hint">
          {{ t('predict.submit.previewMore', { shown: 12 }) }}
        </p>
      </div>
    </a-card>

    <a-card v-if="predictType === 'admet'" class="predict-submit__card" :title="t('predict.submit.groups')">
      <p class="predict-submit__hint">{{ t('predict.submit.groupsHint') }}</p>
      <a-checkbox-group
        :value="groupOptions.map(option => option.value)"
        disabled
        :options="groupOptions"
        data-testid="predict-submit-groups"
      />
    </a-card>

    <a-card v-if="predictType === 'affinity'" class="predict-submit__card" data-testid="predict-submit-affinity-inputs" :title="t('predict.submit.affinityInputs')">
      <a-alert
        v-if="requires3dLigandSdf"
        class="predict-submit__notice"
        type="info"
        show-icon
        :message="t('predict.submit.msign3dNotice')"
        data-testid="predict-affinity-msign-notice"
      />
      <ToolInputSourceSelector
        v-model="affinitySource"
        :options="affinitySourceOptions"
        test-id="predict-affinity-source"
        root-test-id="predict-affinity-source-selector"
        :disabled="submitting"
        @change="handleAffinitySourceChange"
      >
        <template #upload>
        <div v-if="affinityInputFields.includes('protein_pdb')" class="predict-submit__block">
          <p class="predict-submit__hint">{{ t('predict.submit.proteinPdb') }}</p>
          <a-upload :before-upload="handleProteinUpload" :max-count="1" accept=".pdb,.cif,.ent" :file-list="[]">
            <a-button>{{ t('predict.submit.chooseInputFile') }}</a-button>
          </a-upload>
          <p v-if="proteinPdbName" class="predict-submit__selected">{{ proteinPdbName }}</p>
        </div>
        <div v-if="affinityInputFields.includes('ligand_sdf')" class="predict-submit__block">
          <p class="predict-submit__hint">{{ t('predict.submit.ligandSdf') }}</p>
          <a-upload :before-upload="handleLigandSdfUpload" :max-count="1" accept=".sdf" :file-list="[]">
            <a-button>{{ t('predict.submit.chooseInputFile') }}</a-button>
          </a-upload>
          <p v-if="requires3dLigandSdf" class="predict-submit__hint" data-testid="predict-affinity-sdf-upload-hint">
            {{ t('predict.submit.msign3dUploadHint') }}
          </p>
          <p v-if="ligandSdfName" class="predict-submit__selected">{{ ligandSdfName }}</p>
        </div>
        <div v-if="affinityInputFields.includes('ligand_smiles') && !requires3dLigandSdf" class="predict-submit__block">
          <p class="predict-submit__hint">{{ t('predict.submit.ligandSmiles') }}</p>
          <a-upload :before-upload="handleLigandSmilesUpload" :max-count="1" accept=".csv" :file-list="[]">
            <a-button>{{ t('predict.submit.chooseInputFile') }}</a-button>
          </a-upload>
          <p v-if="ligandSmilesName" class="predict-submit__selected">{{ ligandSmilesName }}</p>
        </div>
        </template>

        <template #project>
        <p v-if="!projectId" class="predict-submit__hint">{{ t('predict.submit.needProject') }}</p>
        <template v-if="affinityInputFields.includes('protein_pdb') || usesProjectSequence">
          <div class="predict-submit__block">
            <p class="predict-submit__hint">{{ t('predict.submit.target') }}</p>
            <a-select
              v-model:value="selectedTargetId"
              style="width: 100%; max-width: 320px"
              :options="targetOptions"
              :placeholder="t('predict.submit.targetPlaceholder')"
              :not-found-content="t('predict.submit.noTargets')"
              data-testid="predict-affinity-target"
            />
          </div>
          <div v-if="selectedTargetId" class="predict-submit__block">
            <p class="predict-submit__hint">{{ t('predict.submit.protein') }}</p>
            <a-select
              v-model:value="selectedProteinId"
              style="width: 100%; max-width: 320px"
              :options="proteinOptions"
              :placeholder="t('predict.submit.proteinPlaceholder')"
              :not-found-content="t('predict.submit.noProteins')"
              data-testid="predict-affinity-protein"
            />
          </div>
          <p v-if="usesProjectSequence && selectedProteinId" class="predict-submit__hint">
            {{ projectSequence ? t('predict.submit.projectProteinSequence', { count: projectSequence.length }) : t('predict.submit.projectProteinSequenceMissing') }}
          </p>
          <div v-if="selectedProteinId && affinityInputFields.includes('protein_pdb')" class="predict-submit__block">
            <p class="predict-submit__hint">{{ t('predict.submit.structure') }}</p>
            <a-select
              v-model:value="selectedStructureId"
              style="width: 100%; max-width: 420px"
              :options="structureOptions"
              :placeholder="t('predict.submit.structurePlaceholder')"
              :not-found-content="t('predict.submit.noStructures')"
              data-testid="predict-affinity-structure"
            />
            <p v-if="selectedStructureFileId" class="predict-submit__selected">
              {{ t('predict.submit.structureSelected') }}: {{ selectedStructureFileId }}
            </p>
          </div>
        </template>
        <div v-if="requires3dLigandSdf" class="predict-submit__block">
          <p class="predict-submit__hint">{{ t('predict.submit.ligandArtifact') }}</p>
          <a-select
            v-model:value="affinityLigandArtifactId"
            style="width: 100%; max-width: 420px"
            :options="affinityLigandArtifactOptions"
            :loading="artifactsLoading"
            :placeholder="t('predict.submit.ligandArtifactPlaceholder')"
            :not-found-content="t('predict.submit.noLigandArtifacts')"
            data-testid="predict-affinity-ligand-artifact"
            @dropdown-visible-change="handleLigandArtifactDropdownOpen"
          />
          <p class="predict-submit__hint">{{ t('predict.submit.ligandArtifactHint') }}</p>
        </div>
        <div v-else-if="ligandFieldsNeeded && affinityInputFields.includes('ligand_smiles')" class="predict-submit__block">
          <p class="predict-submit__hint">{{ t('predict.submit.candidateSet') }}</p>
          <a-select
            v-model:value="affinityCandidateSetId"
            style="width: 100%; max-width: 320px"
            :options="candidateSetOptions"
            :placeholder="t('predict.submit.candidateSetPlaceholder')"
            :not-found-content="t('predict.submit.noCandidateSets')"
            data-testid="predict-affinity-candidateset"
          />
          <p class="predict-submit__hint">{{ t('predict.submit.candidateSetExportHint') }}</p>
        </div>
        </template>
      </ToolInputSourceSelector>

      <p class="predict-submit__hint">{{ t('predict.submit.affinityHint') }}</p>
    </a-card>

    <a-card class="predict-submit__card predict-submit__model-card" data-testid="predict-submit-model-card">
      <div class="predict-submit__model-head">
        <div class="predict-submit__model-title">
          <span>{{ t('design.modelSelect.label') }}</span>
          <span class="predict-submit__model-current" data-testid="predict-submit-model-current">
            {{ activeModelName }}
          </span>
        </div>
        <a-button
          size="small"
          data-testid="predict-submit-model-toggle"
          @click="modelExpanded = !modelExpanded"
        >
          {{ modelExpanded ? t('predict.submit.modelCollapse') : t('predict.submit.modelExpand') }}
        </a-button>
      </div>
      <div
        v-show="modelExpanded"
        class="predict-submit__model-panel"
        data-testid="predict-submit-model-panel"
      >
        <template v-if="predictType === 'admet'">
          <ModelSelect v-model="selectedSlug" :options="modelOptions" :loading="modelLoading" />
          <ModelParameterForm
            v-if="admetSchema"
            v-model="admetParams"
            :schema="admetSchema"
            :disabled="submitting"
          />
        </template>
        <template v-else-if="predictType === 'property'">
          <ModelSelect v-model="propertySlug" :options="propertyOptions" :loading="propertyLoading" />
          <ModelParameterForm
            v-if="propertySchema"
            v-model="propertyParams"
            :schema="propertySchema"
            :disabled="submitting"
          />
          <p class="predict-submit__hint">{{ t('predict.submit.propertyHint') }}</p>
        </template>
        <template v-else>
          <ModelSelect v-model="affinitySlug" :options="affinityOptions" :loading="affinityLoading" />
          <ModelParameterForm
            v-if="affinitySchema"
            v-model="affinityParams"
            :schema="affinitySchema"
            :overrides="usesProjectSequence && projectSequence ? { sequence: { hidden: true } } : undefined"
            :disabled="submitting"
          />
        </template>
      </div>
    </a-card>

    <div class="predict-submit__footer">
      <ToolAccessNotice
        v-if="submitBlockedReasonKey"
        :reason-key="submitBlockedReasonKey"
        :retryable="submitAccessRetryable"
        :retrying="projectAccessLoading || modelLoadings"
        test-id="predict-submit-access"
        retry-test-id="predict-submit-access-retry"
        @retry="retrySubmitAccess"
      />
      <ul class="predict-submit__checklist" data-testid="predict-submit-checklist">
        <li
          v-for="item in submitChecklist"
          :key="item.key"
          class="predict-submit__check"
          :class="item.ok ? 'is-ready' : 'is-missing'"
          :data-testid="`predict-submit-check-${item.key}`"
        >
          <span class="predict-submit__check-state">
            {{ item.ok ? t('predict.submit.checkReady') : t('predict.submit.checkMissing') }}
          </span>
          <span class="predict-submit__check-label">{{ item.label }}</span>
        </li>
      </ul>
      <p v-if="submitMissingHint" class="predict-submit__hint" data-testid="predict-submit-missing-hint">
        {{ submitMissingHint }}
      </p>
      <a-alert v-if="formError" type="error" show-icon :message="formError" data-testid="predict-submit-error" />
      <a-button
        type="primary"
        size="large"
        :loading="submitting"
        :disabled="!canSubmit"
        data-testid="predict-submit-button"
        @click="handleSubmit"
      >
        {{ submitting ? t('predict.submit.submitting') : t('predict.submit.submit') }}
      </a-button>
    </div>
  </main>
</template>

<style scoped lang="less">
.predict-submit {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
}

.predict-submit__notice {
  margin-bottom: 0;
}

.predict-submit__block {
  margin-top: 16px;
}

.predict-submit__hint {
  margin: 8px 0 0;
  color: var(--ant-color-text-secondary, var(--theme-text-secondary));
}

.predict-submit__csv-guide {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--ant-color-border, var(--theme-border));
  border-radius: 8px;
  background: var(--ant-color-fill-quaternary, transparent);
}

.predict-submit__csv-guide-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.predict-submit__csv-guide-list {
  margin: 8px 0 0;
  padding-left: 20px;
  color: var(--ant-color-text-secondary, var(--theme-text-secondary));
}

.predict-submit__csv-guide-list li + li {
  margin-top: 4px;
}

.predict-submit__csv-example {
  margin: 10px 0 0;
  padding: 8px 10px;
  overflow-x: auto;
  border-radius: 6px;
  background: var(--ant-color-fill-secondary, rgba(0, 0, 0, 0.04));
  font-family: var(--ant-font-family-code, monospace);
  font-size: 12px;
  line-height: 1.6;
}

.predict-submit__selected {
  margin: 8px 0 0;
  font-weight: 600;
}

.predict-submit__smiles-input {
  font-family: var(--ant-font-family-code, monospace);
}

.predict-submit__actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.predict-submit__preview {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px dashed var(--ant-color-border, var(--theme-border));
}

.predict-submit__preview-head {
  display: flex;
  gap: 12px;
  align-items: baseline;
  margin-bottom: 8px;
}

.predict-submit__preview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: 12px;
}

.predict-submit__preview-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: center;
  padding: 8px;
  border: 1px solid var(--ant-color-border, var(--theme-border));
  border-radius: 8px;
}

.predict-submit__smiles-text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  width: 100%;
  min-height: 34px;
  overflow: hidden;
  text-overflow: ellipsis;
  word-break: break-all;
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
}

.predict-submit__preview-actions {
  display: flex;
  gap: 4px;
}

.predict-submit__footer {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: flex-start;
}

.predict-submit__model-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.predict-submit__model-title {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-weight: 600;
}

.predict-submit__model-current {
  color: var(--ant-color-text-secondary, var(--theme-text-secondary));
  font-weight: 400;
}

.predict-submit__model-panel {
  margin-top: 12px;
}

.predict-submit__checklist {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.predict-submit__check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.predict-submit__check.is-ready {
  color: var(--ant-color-success, #389e0d);
}

.predict-submit__check.is-missing {
  color: var(--ant-color-warning-text, #ad6800);
}

.predict-submit__check-state {
  font-weight: 600;
}
</style>
