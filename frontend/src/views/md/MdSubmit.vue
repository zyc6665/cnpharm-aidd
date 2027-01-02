<template>
  <div class="md-submit" data-testid="md-submit-page">
    <ProjectWorkspaceNav v-if="form.projectId && !route.path?.startsWith('/design')" :project-id="form.projectId" />
    <app-page-header :title="t('md.submit.title')" :subtitle="t('md.submit.subtitle')" show-back />

    <a-card :bordered="false" class="md-submit__card">
      <div class="md-submit__model">
        <div class="md-submit__model-label">{{ t('design.modelSelect.label') }}</div>
        <ModelSelect v-model="selectedSlug" :options="modelOptions" :loading="modelLoading" />
      </div>
    </a-card>

    <a-card :bordered="false" class="md-submit__card">
      <a-spin :spinning="loadingProjects">
        <a-empty v-if="!loadingProjects && projects.length === 0" :description="t('md.submit.emptyProject')" />

        <a-form v-else layout="vertical" class="md-submit__form">
          <a-row :gutter="16">
            <a-col :xs="24" :md="12">
              <a-form-item :label="t('md.submit.project')" required>
                <a-select
                  :value="form.projectId"
                  @update:value="handleProjectSelect"
                  @change="handleProjectSelect"
                  :placeholder="t('md.submit.projectPlaceholder')"
                  show-search
                  option-filter-prop="label"
                  :options="projectOptions"
                  :loading="projectAccessLoading"
                  data-testid="md-project-select"
                />
              </a-form-item>
            </a-col>
          </a-row>

          <a-form-item :label="t('md.submit.proteinSourceLabel')">
            <ToolInputSourceSelector
              v-model="proteinSource"
              :options="proteinSourceOptions"
              test-id="md-protein-source"
              root-test-id="md-protein-source-selector"
              :disabled="submitting"
              @change="handleProteinSourceChange"
            >
              <template #project>
            <a-row :gutter="16">
              <a-col :xs="24" :md="8">
                <a-form-item :label="t('md.submit.target')">
                  <a-select
                    v-model:value="form.targetId"
                    @change="handleTargetChange"
                    :placeholder="t('md.submit.targetPlaceholder')"
                    :disabled="!form.projectId"
                    :loading="loadingTargets"
                    :options="targetOptions"
                    not-found-content="—"
                    data-testid="md-target-select"
                  />
                </a-form-item>
              </a-col>
              <a-col :xs="24" :md="8">
                <a-form-item :label="t('md.submit.protein')">
                  <a-select
                    v-model:value="form.proteinId"
                    @change="handleProteinChange"
                    :placeholder="t('md.submit.proteinPlaceholder')"
                    :disabled="!form.targetId"
                    :loading="loadingProteins"
                    :options="proteinOptions"
                    not-found-content="—"
                    data-testid="md-protein-select"
                  />
                </a-form-item>
              </a-col>
              <a-col :xs="24" :md="8">
                <a-form-item :label="t('md.submit.structure')" required>
                  <a-select
                    v-model:value="form.structureId"
                    :placeholder="t('md.submit.structurePlaceholder')"
                    :disabled="!form.proteinId"
                    :loading="loadingStructures"
                    :options="structureOptions"
                    not-found-content="—"
                    data-testid="md-structure-select"
                  />
                </a-form-item>
              </a-col>
            </a-row>

            <div v-if="selectedStructure" class="md-submit__structure">
              <a-tag :color="selectedStructure.prepared_file_id ? 'green' : 'default'">
                {{ selectedStructure.prepared_file_id ? t('md.submit.prepared') : t('md.submit.raw') }}
              </a-tag>
              <span class="md-submit__structure-id">ID: {{ selectedStructure.id }}</span>
              <span v-if="selectedStructure.source_type" class="md-submit__structure-src">
                {{ structureSourceLabel(selectedStructure.source_type) }}
              </span>
            </div>
            <p class="md-submit__hint">{{ t('md.submit.selectHint') }}</p>
            <div
              v-if="form.projectId && !loadingTargets && targets.length === 0"
              class="md-submit__empty-project"
              data-testid="md-empty-project-hint"
            >
              <span>{{ t('md.submit.emptyProjectLocalInput') }}</span>
              <a-button
                size="small"
                data-testid="md-switch-local-upload"
                @click="proteinSource = 'upload'"
              >
                {{ t('md.submit.switchToLocalUpload') }}
              </a-button>
            </div>
            </template>
              <template #upload>
            <a-form-item :label="t('md.submit.proteinUploadLabel')" required>
            <ToolAccessNotice
              v-if="uploadWriteBlockedReasonKey"
              :reason-key="uploadWriteBlockedReasonKey"
              :retryable="uploadWriteRetryable"
              :retrying="projectAccessLoading"
              test-id="md-upload-write-notice"
              retry-test-id="md-upload-write-retry"
              @retry="retryUploadWriteAccess"
            />
            <div class="md-submit__ligand-row">
              <a-upload
                :before-upload="handleProteinBeforeUpload"
                :show-upload-list="false"
                :accept="PROTEIN_ACCEPT"
                :disabled="submitting || uploadingProtein || projectFileUploadBlocked"
              >
                <a-button
                  :loading="uploadingProtein"
                  :disabled="submitting || projectFileUploadBlocked"
                  data-testid="md-protein-upload-btn"
                >
                  {{ t('md.submit.proteinUploadButton') }}
                </a-button>
              </a-upload>
              <a-tag v-if="uploadedProteinFileId" color="blue" data-testid="md-protein-tag">
                {{ t('md.submit.proteinUploadedTag', { name: proteinFilename }) }}
              </a-tag>
              <a-button
                v-if="uploadedProteinFileId"
                type="link"
                size="small"
                :disabled="submitting"
                @click="clearProteinUpload"
                data-testid="md-protein-clear-btn"
              >
                {{ t('md.submit.ligandClear') }}
              </a-button>
            </div>
            <a-alert
              v-if="proteinInspectionIssues.length > 0"
              type="warning"
              show-icon
              class="md-submit__protein-alert"
              :message="t('md.submit.proteinInspectionWarningTitle')"
              :description="proteinInspectionWarningDescription"
              data-testid="md-protein-inspection-warning"
            />
            <a-alert
              type="info"
              show-icon
              class="md-submit__protein-alert"
              :message="t('md.submit.proteinUploadAlert')"
              data-testid="md-protein-upload-alert"
            />
            </a-form-item>
            </template>
            </ToolInputSourceSelector>
          </a-form-item>

          <a-form-item :label="t('md.submit.ligandUploadLabel')">
            <ToolInputSourceSelector
              v-model="ligandSource"
              :options="ligandSourceOptions"
              test-id="md-ligand-source"
              root-test-id="md-ligand-source-selector"
              :disabled="submitting"
              @change="handleLigandSourceChange"
            >
              <template #upload>
            <div class="md-submit__ligand-row">
              <a-upload
                :before-upload="handleLigandBeforeUpload"
                :show-upload-list="false"
                :accept="LIGAND_ACCEPT"
                :disabled="submitting || uploadingLigand"
              >
                <a-button :loading="uploadingLigand" :disabled="submitting" data-testid="md-ligand-upload-btn">
                  {{ t('md.submit.ligandUploadButton') }}
                </a-button>
              </a-upload>
              <a-tag v-if="ligandFileId" color="blue" data-testid="md-ligand-tag">
                {{ t('md.submit.ligandUploadedTag', { name: ligandFilename }) }}
              </a-tag>
              <a-button
                v-if="ligandFileId"
                type="link"
                size="small"
                :disabled="submitting"
                @click="clearLigand"
                data-testid="md-ligand-clear-btn"
              >
                {{ t('md.submit.ligandClear') }}
              </a-button>
            </div>

            <p class="md-submit__hint md-submit__ligand-hint">
              {{ t('md.submit.ligandUploadHint') }}
            </p>
            </template>
              <template #artifact>
            <a-select
              v-model:value="ligandArtifactId"
              class="md-submit__artifact-select"
              :options="ligandArtifactOptions"
              :loading="artifactsLoading"
              :placeholder="t('md.submit.ligandArtifactPlaceholder')"
              :not-found-content="t('md.submit.noLigandArtifacts')"
              :disabled="!form.projectId"
              allow-clear
              data-testid="md-ligand-artifact-select"
              @dropdown-visible-change="handleLigandArtifactDropdownOpen"
            />
            <p class="md-submit__hint">{{ t('md.submit.ligandArtifactHint') }}</p>
            </template>
            </ToolInputSourceSelector>
          </a-form-item>

          <a-divider orientation="left">{{ t('md.submit.paramsTitle') }}</a-divider>

          <div v-if="hasNstepsParam" class="md-submit__duration-bar">
            <span class="md-submit__duration-label">{{ t('md.submit.durationPresetLabel') }}</span>
            <a-radio-group
              :value="activeDurationPreset"
              size="small"
              button-style="solid"
              :disabled="submitting"
              data-testid="md-duration-presets"
              @change="(e: { target?: { value?: DurationPresetKey } }) => e?.target?.value && applyDurationPreset(e.target.value)"
            >
              <a-radio-button value="quick" data-testid="md-duration-preset-quick">
                {{ t('md.submit.durationPresetQuick') }}
              </a-radio-button>
              <a-radio-button value="short" data-testid="md-duration-preset-short">
                {{ t('md.submit.durationPresetShort') }}
              </a-radio-button>
              <a-radio-button value="standard" data-testid="md-duration-preset-standard">
                {{ t('md.submit.durationPresetStandard') }}
              </a-radio-button>
              <a-radio-button value="custom" data-testid="md-duration-preset-custom">
                {{ t('md.submit.durationPresetCustom') }}
              </a-radio-button>
            </a-radio-group>
            <a-tag color="blue" class="md-submit__duration-badge" data-testid="md-duration-badge">
              {{ t('md.submit.currentDuration', { duration: formattedDuration }) }}
            </a-tag>
          </div>

          <ModelParameterForm
            v-if="coreParameterSchema"
            v-model="formParams"
            :schema="coreParameterSchema"
            :disabled="submitting"
          />

          <a-collapse
            v-model:activeKey="advancedParamsOpen"
            class="md-submit__advanced-collapse"
            data-testid="md-advanced-params-collapse"
          >
            <a-collapse-panel key="advanced">
              <template #header>
                <div class="md-submit__advanced-header">
                  <span class="md-submit__advanced-title">{{ t('md.submit.advancedParamsTitle') }}</span>
                  <span
                    v-if="advancedSummaryText"
                    class="md-submit__advanced-summary"
                    data-testid="md-advanced-params-summary"
                  >
                    {{ advancedSummaryText }}
                  </span>
                </div>
              </template>

              <ModelParameterForm
                v-if="advancedParameterSchema"
                v-model="formParams"
                :schema="advancedParameterSchema"
                :disabled="submitting"
              />

              <a-form-item
                v-if="outputIntervalKey"
                :label="t('md.submit.targetFramesLabel')"
                class="md-submit__target-frames"
                data-testid="md-target-frames-item"
              >
                <div class="md-submit__target-frames-row">
                  <a-input-number
                    :value="targetFrames"
                    :min="TARGET_FRAMES_MIN"
                    :max="TARGET_FRAMES_MAX"
                    :precision="0"
                    :step="10"
                    :disabled="submitting"
                    class="md-submit__target-frames-input"
                    data-testid="md-target-frames-input"
                    @update:value="handleTargetFramesChange"
                  />
                  <span class="md-submit__target-frames-hint" data-testid="md-target-frames-hint">
                    {{
                      t('md.submit.targetFramesHint', {
                        interval: effectiveOutputInterval,
                        frames: estimatedSavedFrames
                      })
                    }}
                  </span>
                </div>
              </a-form-item>

              <div class="md-submit__ion-options">
                <a-form-item class="md-submit__ion-item">
                  <div class="md-submit__ion-row">
                    <a-switch
                      v-model:checked="form.keepStructuralIons"
                      :disabled="submitting"
                      data-testid="md-keep-structural-ions-switch"
                    />
                    <span class="md-submit__ion-label">{{ t('md.submit.keepStructuralIonsLabel') }}</span>
                  </div>
                  <p class="md-submit__hint md-submit__ion-help">{{ t('md.submit.keepStructuralIonsHelp') }}</p>
                </a-form-item>

                <a-form-item v-if="form.keepStructuralIons" class="md-submit__ion-item md-submit__ion-suboption">
                  <div class="md-submit__ion-row">
                    <a-switch
                      v-model:checked="form.protonateZnCys"
                      :disabled="submitting"
                      data-testid="md-protonate-zn-cys-switch"
                    />
                    <span class="md-submit__ion-label">{{ t('md.submit.protonateZnCysLabel') }}</span>
                  </div>
                  <a-alert
                    type="warning"
                    show-icon
                    class="md-submit__ion-warning"
                    :message="t('md.submit.protonateZnCysHelp')"
                    data-testid="md-protonate-zn-cys-help"
                  />
                </a-form-item>
              </div>
            </a-collapse-panel>
          </a-collapse>

          <a-alert
            type="info"
            show-icon
            class="md-submit__estimate"
            :message="t('md.submit.estimateTitle')"
          >
            <template #description>
              <div data-testid="md-estimate">
                {{ estimateText }}
              </div>
              <div class="md-submit__estimate-range" data-testid="md-estimate-range">
                {{ estimateRangeText }}
              </div>
              <div class="md-submit__estimate-queue" data-testid="md-estimate-queue">
                {{ t('md.submit.estimateQueueHint') }}
              </div>
              <div class="md-submit__estimate-note">{{ t('md.submit.estimateDisclaimer') }}</div>
            </template>
          </a-alert>

          <ToolAccessNotice
            v-if="submitBlockedReasonKey"
            :reason-key="submitBlockedReasonKey"
            :retryable="submitAccessRetryable"
            :retrying="projectAccessLoading || modelLoading"
            test-id="md-access-notice"
            retry-test-id="md-access-retry"
            @retry="retryAccess"
          />
          <p v-if="submitMissingHint" class="md-submit__hint" data-testid="md-submit-missing-hint">
            {{ submitMissingHint }}
          </p>

          <div class="md-submit__actions">
            <a-button type="primary" :loading="submitting" :disabled="!canSubmit" @click="handleSubmit" data-testid="md-submit-btn">
              {{ submitting ? t('md.submit.submitting') : t('md.submit.submit') }}
            </a-button>
            <a-button :disabled="submitting" @click="resetForm">{{ t('md.submit.reset') }}</a-button>
          </div>
        </a-form>
      </a-spin>
    </a-card>
  </div>
</template>

<script setup lang="ts">
  import { computed, onMounted, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import { listProjects } from '@/api/projects'
  import { uploadFile } from '@/api/files'
  import { getAllProjectArtifacts } from '@/api/artifacts'
  import { getProtein, getStructure, getTarget, listStructures, listTargets } from '@/api/targets'
  import { structureOptionLabel, structureSourceLabel } from '@/domain/targets/structure-option'
  import { findToolBySlug, MD_TOOL_SLUG, resolveToolVersionId, submitMdTask } from '@/api/md'
  import ModelSelect from '@/components/design/ModelSelect.vue'
  import ModelParameterForm from '@/components/design/ModelParameterForm.vue'
  import ToolInputSourceSelector from '@/components/tools/ToolInputSourceSelector.vue'
  import ToolAccessNotice from '@/components/tools/ToolAccessNotice.vue'
  import { useModelOptions } from '@/composables/useModelOptions'
  import { useOperationGuard } from '@/composables/useOperationGuard'
  import { useParameterMemory } from '@/composables/useParameterMemory'
  import { useProjectAccess } from '@/composables/useProjectAccess'
  import { buildToolInputSourceOptions, toolSourceOption } from '@/domain/tools/input-sources'
  import {
    buildDefaultValues,
    normalizeParameters,
    validateParameters,
    type ParameterValue,
    type ParameterValues
  } from '@/domain/tools/parameterSchema'
  import { estimateMdRuntimeHours } from './analysis'
  import type { TypedArtifact } from '@/types/artifacts'
  import type { ResearchProject } from '@/types/projects'
  import type { ProteinDetail, ProteinStructureDetail, TargetSummary } from '@/types/targets'
  import type { MdSubmitParams } from '@/types/md'
  import type { SchemaProperty, ToolSchema } from '@/types/models'

  const CORE_PARAM_ORDER = ['nsteps', 'temperature', 'force_field'] as const
  const CORE_PARAM_KEYS = new Set<string>(CORE_PARAM_ORDER)
  const OUTPUT_INTERVAL_KEYS = new Set<string>(['output_interval', 'trajectory_stride'])
  const TARGET_FRAMES_MIN = 1
  const TARGET_FRAMES_MAX = 5000
  const DEFAULT_TARGET_FRAMES = 5

  type DurationPresetKey = 'quick' | 'short' | 'standard' | 'custom'
  interface DurationPreset {
    key: Exclude<DurationPresetKey, 'custom'>
    durationPs: number
    targetFrames: number
  }
  const DURATION_PRESETS: DurationPreset[] = [
    { key: 'quick', durationPs: 5, targetFrames: 5 },
    { key: 'short', durationPs: 1000, targetFrames: 100 },
    { key: 'standard', durationPs: 10000, targetFrames: 100 }
  ]
  const DURATION_MATCH_TOLERANCE_RATIO = 0.005

  const { t } = useI18n()
  const router = useRouter()
  const route = useRoute()
  const PROTEIN_ACCEPT = '.pdb'
  const PDB_WATER_RESIDUES = new Set(['HOH', 'WAT', 'DOD', 'SOL'])
  type PdbInspectionIssue = 'hetatm' | 'altloc' | 'modres'
  const LIGAND_ACCEPT = '.sdf,.mol,.mol2'
  const LIGAND_EXTENSIONS = new Set(['sdf', 'mol', 'mol2'])
  /** 项目 3D 配体产物：只接受可被 MD 拓扑参数化的结构文件。 */
  const LIGAND_ARTIFACT_EXTENSION_PATTERN = /\.(sdf|sd|mol|mol2)$/i
  const ARTIFACT_REFRESH_TTL_MS = 30_000
  const targetsSequence = useRequestSequence()
  const proteinsSequence = useRequestSequence()
  const structuresSequence = useRequestSequence()
  const artifactsSequence = useRequestSequence()
  const prefillSequence = useRequestSequence()
  let applyingPrefillProject = false
  let artifactsLoadedAt = 0
  let artifactsLoadedProjectId = ''
  const queryValue = (key: string): string | undefined => {
    const value = route.query[key]
    return typeof value === 'string' && value.trim() ? value : undefined
  }

  const targets = ref<TargetSummary[]>([])
  const proteins = ref<ProteinDetail[]>([])
  const structures = ref<ProteinStructureDetail[]>([])

  const loadingTargets = ref(false)
  const loadingProteins = ref(false)
  const loadingStructures = ref(false)
  const submitting = ref(false)
  /** 蛋白输入：项目内结构级联 / 本地上传 PDB。 */
  const proteinSource = ref<'project' | 'upload'>('project')
  const uploadingProtein = ref(false)
  const uploadedProteinFileId = ref<string | null>(null)
  const proteinFilename = ref('')
  const proteinInspectionIssues = ref<PdbInspectionIssue[]>([])

  /** 配体输入：本地上传 / 项目 3D 配体产物；两者都不选时为纯蛋白 MD。 */
  const ligandSource = ref<'upload' | 'artifact'>('upload')
  const ligandSourceUserTouched = ref(false)
  let autoSelectingLigandSource = false
  const uploadingLigand = ref(false)
  const ligandFileId = ref<string | null>(null)
  const ligandFilename = ref('')
  const ligandArtifactId = ref<string | undefined>(undefined)
  const projectArtifacts = ref<TypedArtifact[]>([])
  const artifactsLoading = ref(false)

  // 同类 MD 模型可自由选择；默认 gromacs；参数 schema 随模型切换。
  const {
    options: modelOptions,
    selectedSlug,
    selectedOption,
    loading: modelLoading,
    load: loadModels
  } = useModelOptions('molecular_dynamics', {
    defaultSlug: MD_TOOL_SLUG,
    initialSlug: typeof route.query.tool === 'string' ? route.query.tool : undefined,
    toolFilter: tool => tool.slug === MD_TOOL_SLUG
  })

  const submitGuard = useOperationGuard()
  let proteinUploadEpoch = 0
  let ligandUploadEpoch = 0

  function cancelPendingOperations(): void {
    submitGuard.invalidate()
    proteinUploadEpoch += 1
    ligandUploadEpoch += 1
    submitting.value = false
    uploadingProtein.value = false
    uploadingLigand.value = false
  }

  const form = reactive<{
    projectId: string | undefined
    targetId: string | undefined
    proteinId: string | undefined
    structureId: string | undefined
    keepStructuralIons: boolean
    protonateZnCys: boolean
  }>({
    projectId: undefined,
    targetId: undefined,
    proteinId: undefined,
    structureId: undefined,
    keepStructuralIons: false,
    protonateZnCys: false
  })
  const params = ref<ParameterValues>({})

  const projectIdForAccess = computed(() => form.projectId ?? '')
  const projectAccess = useProjectAccess({
    projectId: projectIdForAccess,
    action: 'run',
    loader: async () => (await listProjects()).data.items ?? []
  })
  const projects = projectAccess.projects
  const projectAccessLoading = projectAccess.loading
  /** 带 project_id 上传项目文件需要 write（editor/owner）；仅 run 的角色就地提示并阻断上传。 */
  const uploadWriteBlockedReasonKey = computed(() =>
    form.projectId ? projectAccess.uploadWriteBlockedReasonKey.value : ''
  )
  const projectFileUploadBlocked = computed(() => Boolean(uploadWriteBlockedReasonKey.value))
  const uploadWriteRetryable = projectAccess.uploadWriteRetryable
  async function retryUploadWriteAccess(): Promise<void> {
    await projectAccess.retry()
  }
  const proteinSourceOptions = computed(() =>
    buildToolInputSourceOptions([
      toolSourceOption('project', 'project', { labelKey: 'tools.inputSource.targetStructure' }),
      'upload'
    ])
  )
  const ligandSourceOptions = computed(() =>
    buildToolInputSourceOptions([
      toolSourceOption('upload', 'upload', { testId: 'md-ligand-source-upload' }),
      toolSourceOption('history', 'artifact', {
        labelKey: 'tools.inputSource.projectArtifact',
        testId: 'md-ligand-source-artifact'
      })
    ])
  )
  const parameterSchema = computed(() => {
    const schema = selectedOption.value?.parameterSchema ?? null
    if (!schema) return null

    const properties = { ...schema.properties }
    let changed = false

    const forceField = properties.force_field
    if (forceField) {
      // GAFF2 ligand parameters require an AMBER protein force field.
      const amberOptions = (forceField.enum ?? []).filter(
        (option): option is string => typeof option === 'string' && /^amber/i.test(option)
      )
      properties.force_field = {
        ...forceField,
        enum: amberOptions,
        default: amberOptions[0],
        hidden: forceField.hidden || amberOptions.length === 0
      }
      changed = true
    }

    // Rendered with dedicated coupled controls and guidance below ModelParameterForm.
    if (properties.keep_structural_ions && !properties.keep_structural_ions.hidden) {
      properties.keep_structural_ions = { ...properties.keep_structural_ions, hidden: true }
      changed = true
    }
    if (properties.protonate_zn_cys && !properties.protonate_zn_cys.hidden) {
      properties.protonate_zn_cys = { ...properties.protonate_zn_cys, hidden: true }
      changed = true
    }

    return changed ? { ...schema, properties } : schema
  })
  const coreParameterSchema = computed<ToolSchema | null>(() => {
    const schema = parameterSchema.value
    if (!schema) return null
    const properties: Record<string, SchemaProperty> = {}
    for (const key of CORE_PARAM_ORDER) {
      const prop = schema.properties[key]
      if (prop && !prop.hidden) {
        properties[key] = prop
      }
    }
    if (Object.keys(properties).length === 0) return null
    return {
      ...schema,
      properties,
      required: schema.required?.filter(key => key in properties)
    }
  })
  const outputIntervalKey = computed<'output_interval' | 'trajectory_stride' | null>(() =>
    resolveOutputIntervalKey(parameterSchema.value)
  )
  const advancedParameterSchema = computed<ToolSchema | null>(() => {
    const schema = parameterSchema.value
    if (!schema) return null
    const properties: Record<string, SchemaProperty> = {}
    let hasVisible = false
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (CORE_PARAM_KEYS.has(key)) continue
      const effectiveProp = OUTPUT_INTERVAL_KEYS.has(key) ? { ...prop, hidden: true } : prop
      properties[key] = effectiveProp
      if (!effectiveProp.hidden) hasVisible = true
    }
    if (!hasVisible) return null
    return {
      ...schema,
      properties,
      required: schema.required?.filter(key => key in properties)
    }
  })
  const parameterMemory = useParameterMemory({ scope: 'md', slug: selectedSlug, schema: parameterSchema })
  const formParams = computed({
    get: () => {
      const value = params.value.force_field
      if (typeof value !== 'string' || !/charmm/i.test(value)) return params.value
      const fallback = parameterSchema.value?.properties.force_field?.default
      return { ...params.value, force_field: typeof fallback === 'string' ? fallback : undefined }
    },
    set: (values: ParameterValues) => { params.value = values }
  })
  const advancedParamsOpen = ref<string[]>([])
  const targetFrames = ref<number>(DEFAULT_TARGET_FRAMES)
  let lastSyncedNsteps: ParameterValue = undefined

  function resolveOutputIntervalKey(schema: ToolSchema | null): 'output_interval' | 'trajectory_stride' | null {
    const props = schema?.properties
    if (props?.output_interval && !props.output_interval.hidden) return 'output_interval'
    if (props?.trajectory_stride && !props.trajectory_stride.hidden) return 'trajectory_stride'
    return null
  }

  function computeOutputInterval(nsteps: number, frames: number, prop?: SchemaProperty): number {
    const safeSteps = Number.isFinite(nsteps) && nsteps > 0 ? nsteps : 1
    const safeFrames = Number.isFinite(frames) && frames > 0 ? frames : 1
    let interval = Math.max(1, Math.round(safeSteps / safeFrames))
    if (typeof prop?.minimum === 'number' && Number.isFinite(prop.minimum)) {
      interval = Math.max(prop.minimum, interval)
    }
    if (typeof prop?.maximum === 'number' && Number.isFinite(prop.maximum)) {
      interval = Math.min(prop.maximum, interval)
    }
    return interval
  }

  function deriveTargetFrames(values: ParameterValues, schema: ToolSchema | null): number {
    const key = resolveOutputIntervalKey(schema)
    if (!key) return DEFAULT_TARGET_FRAMES
    const nsteps = Number(values.nsteps ?? schema?.properties.nsteps?.default)
    const interval = Number(values[key] ?? schema?.properties[key]?.default)
    if (!Number.isFinite(nsteps) || nsteps <= 0 || !Number.isFinite(interval) || interval <= 0) {
      return DEFAULT_TARGET_FRAMES
    }
    return Math.max(TARGET_FRAMES_MIN, Math.min(TARGET_FRAMES_MAX, Math.round(nsteps / interval)))
  }

  const hasNstepsParam = computed(() => {
    const prop = parameterSchema.value?.properties.nsteps
    return Boolean(prop && !prop.hidden)
  })

  const effectiveNsteps = computed(() => {
    const raw = formParams.value.nsteps ?? parameterSchema.value?.properties.nsteps?.default ?? 0
    const num = Number(raw)
    return Number.isFinite(num) && num > 0 ? num : 0
  })

  const effectiveDtPs = computed(() => {
    const raw = formParams.value.dt ?? parameterSchema.value?.properties.dt?.default ?? 0.002
    const num = Number(raw)
    return Number.isFinite(num) && num > 0 ? num : 0.002
  })

  const effectiveOutputInterval = computed(() => {
    const key = outputIntervalKey.value
    if (!key) return 1
    const prop = parameterSchema.value?.properties[key]
    const raw = formParams.value[key] ?? prop?.default
    const num = Number(raw)
    if (Number.isFinite(num) && num >= 1) return Math.round(num)
    return computeOutputInterval(effectiveNsteps.value, targetFrames.value, prop)
  })

  const estimatedSavedFrames = computed(() => {
    const steps = effectiveNsteps.value
    const interval = effectiveOutputInterval.value
    if (steps <= 0 || interval <= 0) return targetFrames.value
    return Math.max(1, Math.round(steps / interval))
  })

  const durationPs = computed(() => {
    const steps = Number(formParams.value.nsteps ?? 0)
    if (!Number.isFinite(steps) || steps <= 0) return 0
    return steps * effectiveDtPs.value
  })

  const formatDurationNumber = (value: number): string => {
    const rounded = Number(value.toFixed(2))
    return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded)
  }

  const formattedDuration = computed(() => {
    const ps = durationPs.value
    if (ps >= 1000) {
      return `${formatDurationNumber(ps / 1000)} ns`
    }
    return `${formatDurationNumber(ps)} ps`
  })

  const activeDurationPreset = computed<DurationPresetKey>(() => {
    const currentPs = durationPs.value
    if (currentPs <= 0) return 'custom'
    const matched = DURATION_PRESETS.find(
      preset => Math.abs(currentPs - preset.durationPs) <= preset.durationPs * DURATION_MATCH_TOLERANCE_RATIO
    )
    return matched ? matched.key : 'custom'
  })

  function applyDurationPreset(presetKey: DurationPresetKey): void {
    if (submitting.value || presetKey === 'custom') return
    const preset = DURATION_PRESETS.find(item => item.key === presetKey)
    if (!preset) return
    const nsteps = Math.max(1, Math.round(preset.durationPs / effectiveDtPs.value))
    const next: ParameterValues = {
      ...formParams.value,
      nsteps
    }
    const key = outputIntervalKey.value
    if (key) {
      const prop = parameterSchema.value?.properties[key]
      next[key] = computeOutputInterval(nsteps, preset.targetFrames, prop)
      targetFrames.value = preset.targetFrames
    }
    lastSyncedNsteps = nsteps
    formParams.value = next
  }

  function handleTargetFramesChange(value: number | string | null | undefined): void {
    if (value === null || value === '' || value === undefined) return
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const clamped = Math.max(TARGET_FRAMES_MIN, Math.min(TARGET_FRAMES_MAX, Math.round(parsed)))
    targetFrames.value = clamped
    const key = outputIntervalKey.value
    if (!key) return
    const nsteps = effectiveNsteps.value
    if (nsteps <= 0) return
    const prop = parameterSchema.value?.properties[key]
    const nextInterval = computeOutputInterval(nsteps, clamped, prop)
    if (formParams.value[key] !== nextInterval) {
      formParams.value = {
        ...formParams.value,
        [key]: nextInterval
      }
    }
  }

  watch(
    () => formParams.value.nsteps,
    newVal => {
      if (newVal === lastSyncedNsteps) return
      lastSyncedNsteps = newVal
      const key = outputIntervalKey.value
      if (!key) return
      const nsteps = Number(newVal)
      if (!Number.isFinite(nsteps) || nsteps <= 0) return
      const prop = parameterSchema.value?.properties[key]
      const nextInterval = computeOutputInterval(nsteps, targetFrames.value, prop)
      if (formParams.value[key] !== nextInterval) {
        formParams.value = {
          ...formParams.value,
          [key]: nextInterval
        }
      }
    }
  )

  const advancedSummaryText = computed(() => {
    const parts: string[] = []
    const props = parameterSchema.value?.properties
    const values = formParams.value
    const dt = values.dt ?? props?.dt?.default
    if (dt !== undefined && dt !== null && dt !== '') {
      parts.push(`dt ${dt} ps`)
    }
    const waterModel = values.water_model ?? props?.water_model?.default
    if (waterModel !== undefined && waterModel !== null && waterModel !== '') {
      parts.push(String(waterModel))
    }
    const boxDistance = values.box_distance ?? props?.box_distance?.default
    if (boxDistance !== undefined && boxDistance !== null && boxDistance !== '') {
      parts.push(`box ${boxDistance} nm`)
    }
    const device = values.device ?? props?.device?.default
    if (device !== undefined && device !== null && device !== '') {
      parts.push(String(device))
    }
    if (outputIntervalKey.value) {
      parts.push(t('md.submit.targetFramesSummary', { frames: estimatedSavedFrames.value }))
    }
    if (form.keepStructuralIons) {
      parts.push('CA/MG/ZN')
    }
    return parts.join(' · ')
  })

  const projectOptions = computed(() => projects.value.map((project) => ({ value: project.id, label: project.name })))
  const targetOptions = computed(() => targets.value.map((target) => ({ value: target.id, label: target.name })))
  const proteinOptions = computed(() => proteins.value.map((protein) => ({ value: protein.id, label: protein.name })))
  const structureOptions = computed(() =>
    structures.value.map((structure) => ({
      value: structure.id,
      label: structureOptionLabel(structure)
    }))
  )
  const selectedStructure = computed(
    () => structures.value.find((structure) => structure.id === form.structureId) ?? null
  )

  const selectedStructureFileId = computed(() => {
    const structure = selectedStructure.value
    if (!structure) return null
    return structure.prepared_file_id ?? structure.structure_file_id ?? null
  })

  /** 提交时真正使用的蛋白文件：上传模式只认本地上传结果，避免项目级旧选择混入。 */
  const complexFileId = computed(() =>
    proteinSource.value === 'upload' ? uploadedProteinFileId.value : selectedStructureFileId.value
  )

  const proteinInspectionWarningDescription = computed(() => {
    const labels = proteinInspectionIssues.value.map(issue => {
      if (issue === 'hetatm') return t('md.submit.proteinIssueHetatm')
      if (issue === 'altloc') return t('md.submit.proteinIssueAltloc')
      return t('md.submit.proteinIssueModres')
    })
    return t('md.submit.proteinInspectionWarningDesc', { issues: labels.join(' / ') })
  })

  function artifactCandidateFilenames(artifact: TypedArtifact): string[] {
    const version = artifact.latest_version
    const names = version
      ? [version.filename, ...(version.files ?? []).map(file => file.filename)]
      : [artifact.name]
    return names.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
  }

  function is3dLigandArtifact(artifact: TypedArtifact): boolean {
    const filenames = artifactCandidateFilenames(artifact)
    const hasLigandFilename = filenames.some(name => LIGAND_ARTIFACT_EXTENSION_PATTERN.test(name.trim()))
    const explicitTypes = [artifact.artifact_type, artifact.semantic_type, artifact.standard_type]
      .filter((value): value is string => typeof value === 'string' && Boolean(value))
    if (explicitTypes.length > 0) {
      const isLigand = explicitTypes.some(
        value => value === 'ligand_structure' || value.startsWith('ligand_structure@')
      )
      return isLigand && hasLigandFilename
    }
    return hasLigandFilename
  }

  const ligandArtifactOptions = computed(() =>
    projectArtifacts.value
      .filter(is3dLigandArtifact)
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

  const durationNs = computed(
    () => (Number(params.value.nsteps ?? 0) * Number(params.value.dt ?? 0)) / 1000
  )

  const toolStatus = computed<'ready' | 'pending' | 'unavailable'>(() => {
    if (selectedOption.value) return 'ready'
    return modelLoading.value ? 'pending' : 'unavailable'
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
  async function retryAccess(): Promise<void> {
    if (!projectAccess.allowed.value) await projectAccess.retry()
    if (toolStatus.value !== 'ready') await loadModels()
  }

  const submitMissingHint = computed(() => {
    if (submitBlockedReasonKey.value) return ''
    if (!form.projectId) return t('md.submit.projectRequired')
    if (proteinSource.value === 'upload' && projectFileUploadBlocked.value) {
      return t(uploadWriteBlockedReasonKey.value)
    }
    if (!complexFileId.value) {
      return t(
        proteinSource.value === 'upload'
          ? 'md.submit.proteinUploadRequired'
          : 'md.submit.structureRequired'
      )
    }
    if (validateParameters(parameterSchema.value, formParams.value).length > 0) {
      return t('md.submit.paramsInvalid')
    }
    return ''
  })

  const canSubmit = computed(
    () =>
      Boolean(form.projectId && complexFileId.value) &&
      projectAccess.allowed.value &&
      toolStatus.value === 'ready' &&
      !(proteinSource.value === 'upload' && projectFileUploadBlocked.value) &&
      validateParameters(parameterSchema.value, formParams.value).length === 0
  )

  const estimateHours = computed(() =>
    estimateMdRuntimeHours({ durationNs: Number(durationNs.value) || 0, gpuCount: 1 })
  )
  const estimateMinutes = computed(() => {
    if (!Number.isFinite(estimateHours.value)) return null
    return Math.max(1, Math.round(estimateHours.value * 60))
  })
  const estimateText = computed(() => {
    if (!Number.isFinite(estimateHours.value)) return '-'
    if (estimateHours.value < 1) {
      return t('md.submit.estimateValueMinutes', { minutes: estimateMinutes.value })
    }
    return t('md.submit.estimateValueHours', { hours: estimateHours.value })
  })
  const estimateRangeText = computed(() => {
    if (!Number.isFinite(estimateHours.value)) return ''
    if (estimateHours.value < 1) {
      const minutes = estimateMinutes.value ?? 1
      const low = Math.max(1, Math.round(minutes * 0.7))
      const high = Math.max(low + 1, Math.round(minutes * 1.5))
      return t('md.submit.estimateRangeMinutes', { min: low, max: high })
    }
    const low = Math.round(estimateHours.value * 0.7 * 10) / 10
    const high = Math.round(estimateHours.value * 1.5 * 10) / 10
    return t('md.submit.estimateRangeHours', { min: low, max: high })
  })

  function errorMessage(error: unknown, fallback: string): string {
    if (error instanceof Error && error.message) return error.message
    return fallback
  }

  const loadingProjects = projectAccessLoading

  function syncProjectQuery(id: string | undefined): void {
    const query: Record<string, unknown> = { ...route.query }
    for (const key of ['target_id', 'protein_id', 'structure_id', 'ligand_file_id', 'ligand_name']) {
      delete query[key]
    }
    if (id) query.project_id = id
    else delete query.project_id
    const replace = router.replace
    if (typeof replace !== 'function') return
    try {
      void Promise.resolve(replace.call(router, { query } as never)).catch(() => undefined)
    } catch {
      // 网址同步失败时保持页内选择，仍可继续操作。
    }
  }

  /** 清除旧项目的结构选择、本地上传与配体产物/文件。 */
  function clearProjectScopedInputs(): void {
    cancelPendingOperations()
    clearProjectDescendants()
    clearProteinUpload()
    resetLigandArtifacts()
    clearLigand()
  }

  function handleProjectSelect(value: unknown): void {
    if (typeof value === 'string') form.projectId = value || undefined
    handleProjectChange()
  }

  async function loadTargets(projectId: string): Promise<void> {
    const seq = targetsSequence.next()
    loadingTargets.value = true
    targets.value = []
    try {
      const items = (await listTargets(projectId)).data.items
      if (targetsSequence.isCurrent(seq) && form.projectId === projectId) targets.value = items
    } catch (error) {
      if (targetsSequence.isCurrent(seq) && form.projectId === projectId) message.error(errorMessage(error, t('md.common.loadFailed')))
    } finally {
      if (targetsSequence.isCurrent(seq) && form.projectId === projectId) loadingTargets.value = false
    }
  }

  async function loadProteins(targetId: string): Promise<void> {
    const seq = proteinsSequence.next()
    loadingProteins.value = true
    proteins.value = []
    try {
      const target = (await getTarget(targetId)).data
      if (proteinsSequence.isCurrent(seq) && form.targetId === targetId) proteins.value = target.proteins ?? []
    } catch (error) {
      if (proteinsSequence.isCurrent(seq) && form.targetId === targetId) message.error(errorMessage(error, t('md.common.loadFailed')))
    } finally {
      if (proteinsSequence.isCurrent(seq) && form.targetId === targetId) loadingProteins.value = false
    }
  }

  async function loadStructures(proteinId: string): Promise<void> {
    const seq = structuresSequence.next()
    loadingStructures.value = true
    structures.value = []
    try {
      const items = (await listStructures(proteinId)).data.items
      if (structuresSequence.isCurrent(seq) && form.proteinId === proteinId) structures.value = items
    } catch (error) {
      if (structuresSequence.isCurrent(seq) && form.proteinId === proteinId) message.error(errorMessage(error, t('md.common.loadFailed')))
    } finally {
      if (structuresSequence.isCurrent(seq) && form.proteinId === proteinId) loadingStructures.value = false
    }
  }

  function handleProjectChange(): void {
    prefillSequence.invalidate()
    ligandSourceUserTouched.value = false
    clearProjectScopedInputs()
    if (form.projectId) {
      void loadTargets(form.projectId)
      void loadProjectArtifacts({ silent: ligandSource.value !== 'artifact' })
    }
    syncProjectQuery(form.projectId)
  }

  function clearProjectDescendants(): void {
    targetsSequence.invalidate()
    proteinsSequence.invalidate()
    structuresSequence.invalidate()
    form.targetId = undefined
    form.proteinId = undefined
    form.structureId = undefined
    targets.value = []
    proteins.value = []
    structures.value = []
    loadingTargets.value = false
    loadingProteins.value = false
    loadingStructures.value = false
  }

  function handleTargetChange(): void {
    proteinsSequence.invalidate()
    structuresSequence.invalidate()
    form.proteinId = undefined
    form.structureId = undefined
    proteins.value = []
    structures.value = []
    loadingProteins.value = false
    loadingStructures.value = false
    if (form.targetId) void loadProteins(form.targetId)
  }

  function handleProteinChange(): void {
    structuresSequence.invalidate()
    form.structureId = undefined
    structures.value = []
    loadingStructures.value = false
    if (form.proteinId) void loadStructures(form.proteinId)
  }

  async function applyQueryPrefill(): Promise<void> {
    const seq = prefillSequence.next()
    const query = { project: queryValue('project_id'), target: queryValue('target_id'), protein: queryValue('protein_id'), structure: queryValue('structure_id') }
    if (!query.project) {
      // 网址不再带项目（后退/侧栏清除）：同步清空页内项目与旧项目输入。
      if (form.projectId) {
        clearProjectScopedInputs()
        form.projectId = undefined
      }
      return
    }
    const current = () => prefillSequence.isCurrent(seq) && route.query.project_id === query.project
    const warn = () => message.warning(t('md.submit.prefillMismatch'))
    if (!projects.value.some(item => item.id === query.project)) { warn(); return }
    if (form.projectId && form.projectId !== query.project) {
      ligandSourceUserTouched.value = false
      clearProjectScopedInputs()
    }
    if (query.structure && !uploadedProteinFileId.value) proteinSource.value = 'project'
    applyingPrefillProject = true
    form.projectId = query.project
    applyingPrefillProject = false
    applyLigandPrefill()
    if (!queryValue('ligand_file_id') && !ligandFileId.value) {
      void loadProjectArtifacts({ silent: ligandSource.value !== 'artifact' })
    }
    await loadTargets(query.project)
    if (!current()) return
    let targetId = query.target
    let proteinId = query.protein
    const structureId = query.structure
    if (structureId) {
      try {
        const structure = (await getStructure(structureId)).data
        if (!current()) return
        if (proteinId && proteinId !== structure.protein_id) { warn(); return }
        proteinId = structure.protein_id
        const protein = (await getProtein(proteinId)).data
        if (!current()) return
        if (targetId && targetId !== protein.target_id) { warn(); return }
        targetId = protein.target_id
        const target = (await getTarget(targetId)).data
        if (!current()) return
        if (target.project_id !== query.project) { warn(); return }
        if (!targets.value.some(item => item.id === targetId)) { warn(); return }
        form.targetId = targetId
        await loadProteins(targetId)
        if (!current()) return
        if (!proteins.value.some(item => item.id === proteinId)) { warn(); return }
        form.proteinId = proteinId
        await loadStructures(proteinId)
        if (!current()) return
        if (!structures.value.some(item => item.id === structureId)) { warn(); return }
        form.structureId = structureId
        return
      } catch { if (current()) warn(); return }
    }
    if (targetId && targets.value.some(item => item.id === targetId)) {
      form.targetId = targetId
      await loadProteins(targetId)
      if (!current()) return
      if (proteinId && proteins.value.some(item => item.id === proteinId)) {
        form.proteinId = proteinId
        await loadStructures(proteinId)
        if (!current()) return
        if (query.structure && structures.value.some(item => item.id === query.structure)) form.structureId = query.structure
        else if (query.structure) warn()
      } else if (proteinId) warn()
    } else if (targetId) warn()
  }

  watch(
    () => [route.query.project_id, route.query.target_id, route.query.protein_id, route.query.structure_id, route.query.ligand_file_id],
    () => void applyQueryPrefill()
  )

  watch(proteinSource, source => {
    cancelPendingOperations()
    // 切换来源后旧选择不再参与提交，清掉避免"看着是 A、提交的是 B"。
    if (source === 'upload') {
      structuresSequence.invalidate()
      form.structureId = undefined
      loadingStructures.value = false
    } else {
      clearProteinUpload()
    }
  }, { flush: 'sync' })

  function handleProteinSourceChange(next: string, previous: string): void {
    if (next === previous) return
    if (next === 'upload') {
      structuresSequence.invalidate()
      form.structureId = undefined
      loadingStructures.value = false
    } else {
      clearProteinUpload()
    }
  }

  watch(
    () => form.keepStructuralIons,
    enabled => {
      if (!enabled) form.protonateZnCys = false
    }
  )

  watch(ligandSource, source => {
    if (autoSelectingLigandSource) return
    cancelPendingOperations()
    if (source === 'upload') {
      resetLigandArtifacts()
    } else {
      clearLigand()
      if (form.projectId) void loadProjectArtifacts()
    }
  }, { flush: 'sync' })

  function handleLigandSourceChange(next: string, previous: string): void {
    if (next === previous) return
    ligandSourceUserTouched.value = true
    if (next === 'upload') {
      resetLigandArtifacts()
    } else {
      clearLigand()
      if (form.projectId) void loadProjectArtifacts()
    }
  }

  function clearLigand(): void {
    ligandFileId.value = null
    ligandFilename.value = ''
  }

  function clearProteinUpload(): void {
    uploadedProteinFileId.value = null
    proteinFilename.value = ''
    proteinInspectionIssues.value = []
  }

  function resetLigandArtifacts(): void {
    artifactsSequence.invalidate()
    ligandArtifactId.value = undefined
    projectArtifacts.value = []
    artifactsLoadedAt = 0
    artifactsLoadedProjectId = ''
    artifactsLoading.value = false
  }

  async function loadProjectArtifacts(options: { silent?: boolean } = {}): Promise<void> {
    const parent = form.projectId
    const seq = artifactsSequence.next()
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
      if (artifactsSequence.isCurrent(seq) && form.projectId === parent) {
        projectArtifacts.value = response.data.items ?? []
        artifactsLoadedAt = Date.now()
        artifactsLoadedProjectId = parent
        if (
          ligandArtifactId.value &&
          !ligandArtifactOptions.value.some(option => option.value === ligandArtifactId.value)
        ) {
          ligandArtifactId.value = undefined
          message.warning(t('md.submit.ligandArtifactRemoved'))
        }
        if (
          !ligandSourceUserTouched.value &&
          !queryValue('ligand_file_id') &&
          !ligandFileId.value &&
          ligandSource.value === 'upload' &&
          ligandArtifactOptions.value.length > 0
        ) {
          autoSelectingLigandSource = true
          ligandSource.value = 'artifact'
          autoSelectingLigandSource = false
        }
      }
    } catch (error) {
      if (artifactsSequence.isCurrent(seq) && form.projectId === parent) {
        projectArtifacts.value = []
        if (!options.silent) message.error(errorMessage(error, t('md.common.loadFailed')))
      }
    } finally {
      if (artifactsSequence.isCurrent(seq)) artifactsLoading.value = false
    }
  }

  function handleLigandArtifactDropdownOpen(open: boolean): void {
    if (!open || !form.projectId) return
    const isFresh =
      artifactsLoadedProjectId === form.projectId &&
      artifactsLoadedAt > 0 &&
      Date.now() - artifactsLoadedAt < ARTIFACT_REFRESH_TTL_MS
    if (!isFresh) void loadProjectArtifacts()
  }

  function applyLigandPrefill(): void {
    const fileId = queryValue('ligand_file_id')
    if (!fileId || ligandFileId.value === fileId) return
    ligandSourceUserTouched.value = true
    ligandSource.value = 'upload'
    ligandFileId.value = fileId
    ligandFilename.value = queryValue('ligand_name') ?? t('md.submit.ligandFromDocking')
  }

  function inspectPdbContent(content: string): PdbInspectionIssue[] {
    let hasHetatm = false
    let hasAltLoc = false
    let hasModres = false
    const altLocs = new Set<string>()

    for (const rawLine of content.split(/\r?\n/)) {
      const isAtom = rawLine.startsWith('ATOM  ') || rawLine.startsWith('ATOM\t') || rawLine === 'ATOM'
      const isHetatm = rawLine.startsWith('HETATM')
      if (isHetatm) {
        const resName = rawLine.slice(17, 20).trim().toUpperCase()
        if (!PDB_WATER_RESIDUES.has(resName)) {
          hasHetatm = true
        }
      }
      if ((isAtom || isHetatm) && rawLine.length > 16) {
        const altLoc = rawLine[16]
        if (altLoc && altLoc !== ' ') {
          altLocs.add(altLoc)
          if (altLoc !== 'A' || altLocs.size > 1) {
            hasAltLoc = true
          }
        }
      }
      if (rawLine.startsWith('MODRES')) {
        hasModres = true
      }
      if (hasHetatm && hasAltLoc && hasModres) break
    }

    const issues: PdbInspectionIssue[] = []
    if (hasHetatm) issues.push('hetatm')
    if (hasAltLoc) issues.push('altloc')
    if (hasModres) issues.push('modres')
    return issues
  }

  async function readLocalPdbText(file: File): Promise<string | null> {
    try {
      if (typeof file.text === 'function') {
        return await file.text()
      }
      if (typeof FileReader !== 'undefined') {
        return await new Promise<string | null>((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
          reader.onerror = () => resolve(null)
          reader.readAsText(file)
        })
      }
    } catch {
      return null
    }
    return null
  }

  async function handleProteinBeforeUpload(file: File): Promise<boolean> {
    if (projectFileUploadBlocked.value) {
      message.warning(t(uploadWriteBlockedReasonKey.value))
      return false
    }
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (extension !== 'pdb') {
      message.error(t('md.submit.proteinFormatUnsupported'))
      return false
    }
    // 上传期间切项目/切来源/卸载：旧回执不得写回文件状态或提示成功。
    const epoch = ++proteinUploadEpoch
    const projectSnapshot = form.projectId
    uploadingProtein.value = true
    try {
      const response = await uploadFile(file, { project_id: projectSnapshot || undefined })
      const pdbText = await readLocalPdbText(file)
      if (epoch !== proteinUploadEpoch || form.projectId !== projectSnapshot) return false
      uploadedProteinFileId.value = response.data.id
      proteinFilename.value = file.name
      proteinInspectionIssues.value = pdbText ? inspectPdbContent(pdbText) : []
      message.success(t('md.submit.proteinUploadSuccess'))
    } catch (error) {
      if (epoch === proteinUploadEpoch && form.projectId === projectSnapshot) {
        message.error(errorMessage(error, t('md.submit.proteinUploadFailed')))
      }
    } finally {
      if (epoch === proteinUploadEpoch) uploadingProtein.value = false
    }
    return false
  }

  async function handleLigandBeforeUpload(file: File): Promise<boolean> {
    ligandSourceUserTouched.value = true
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!LIGAND_EXTENSIONS.has(extension)) {
      message.error(t('md.submit.ligandFormatUnsupported'))
      return false
    }
    const epoch = ++ligandUploadEpoch
    const projectSnapshot = form.projectId
    uploadingLigand.value = true
    try {
      const response = await uploadFile(file)
      if (epoch !== ligandUploadEpoch || form.projectId !== projectSnapshot) return false
      ligandFileId.value = response.data.id
      ligandFilename.value = file.name
      message.success(t('md.submit.ligandUploadSuccess'))
    } catch (error) {
      if (epoch === ligandUploadEpoch && form.projectId === projectSnapshot) {
        message.error(errorMessage(error, t('md.submit.ligandUploadFailed')))
      }
    } finally {
      if (epoch === ligandUploadEpoch) uploadingLigand.value = false
    }
    return false
  }

  function resetForm(): void {
    cancelPendingOperations()
    prefillSequence.invalidate()
    form.targetId = undefined
    form.proteinId = undefined
    form.structureId = undefined
    form.keepStructuralIons = false
    form.protonateZnCys = false
    advancedParamsOpen.value = []
    proteinSource.value = 'project'
    clearProteinUpload()
    ligandSourceUserTouched.value = false
    ligandSource.value = 'upload'
    resetLigandArtifacts()
    clearLigand()
    params.value = buildDefaultValues(parameterSchema.value)
    targetFrames.value = deriveTargetFrames(params.value, parameterSchema.value)
    lastSyncedNsteps = params.value.nsteps
    targets.value = []
    proteins.value = []
    structures.value = []
    if (form.projectId) void loadTargets(form.projectId)
  }

  async function handleSubmit(): Promise<void> {
    if (submitting.value) return
    if (submitBlockedReasonKey.value) {
      message.warning(t(submitBlockedReasonKey.value))
      return
    }
    if (proteinSource.value === 'upload' && projectFileUploadBlocked.value) {
      message.warning(t(uploadWriteBlockedReasonKey.value))
      return
    }
    if (!form.projectId) {
      message.warning(t('md.submit.projectRequired'))
      return
    }
    const fileId = complexFileId.value
    if (!fileId) {
      message.warning(
        proteinSource.value === 'upload' ? t('md.submit.proteinUploadRequired') : t('md.submit.structureRequired')
      )
      return
    }
    const ligandFile = ligandSource.value === 'upload' ? ligandFileId.value : null
    const ligandArtifact = ligandSource.value === 'artifact' ? ligandArtifactId.value || null : null
    const schema = parameterSchema.value
    const values = formParams.value
    const validationErrors = validateParameters(schema, values)
    if (validationErrors.length > 0) {
      const advancedKeys = new Set(Object.keys(advancedParameterSchema.value?.properties ?? {}))
      if (outputIntervalKey.value) advancedKeys.add(outputIntervalKey.value)
      const hasAdvancedError = validationErrors.some(err => {
        const separator = err.lastIndexOf(':')
        const key = separator >= 0 ? err.slice(0, separator) : err
        return advancedKeys.has(key)
      })
      if (hasAdvancedError && !advancedParamsOpen.value.includes('advanced')) {
        advancedParamsOpen.value = ['advanced']
      }
      return
    }
    const params2 = normalizeParameters(schema, values) as unknown as MdSubmitParams
    if (form.keepStructuralIons) {
      params2.keep_structural_ions = true
      if (form.protonateZnCys) {
        params2.protonate_zn_cys = true
      }
    }
    const snapshot = {
      projectId: form.projectId,
      toolSlug: selectedSlug.value,
      params: params2,
      complexFileId: fileId,
      ligandFileId: ligandFile,
      ligandArtifactId: ligandArtifact,
      name: `MD ${durationNs.value.toFixed(2)}ns`
    }
    const opId = submitGuard.begin()
    submitting.value = true
    try {
      if (!submitGuard.isCurrent(opId)) return
      const resolved = await findToolBySlug(snapshot.toolSlug)
      if (!submitGuard.isCurrent(opId)) return
      if (!resolved) {
        message.error(t('md.submit.toolMissing', { slug: snapshot.toolSlug }))
        return
      }
      if (!submitGuard.isCurrent(opId)) return
      const toolVersionId = await resolveToolVersionId(resolved)
      if (!submitGuard.isCurrent(opId)) return
      const taskId = await submitMdTask({
        projectId: snapshot.projectId,
        toolId: resolved.id,
        toolVersionId,
        params: snapshot.params,
        complexFileId: snapshot.complexFileId,
        ligandFileId: snapshot.ligandFileId,
        ligandArtifactId: snapshot.ligandArtifactId,
        name: snapshot.name
      })
      if (!submitGuard.isCurrent(opId)) return
      message.success(t('md.submit.submitSuccess'))
      await router.push(`/tasks/${taskId}/md`)
    } catch (error) {
      if (submitGuard.isCurrent(opId)) {
        message.error(errorMessage(error, t('md.submit.submitFailed')))
      }
    } finally {
      if (submitGuard.isCurrent(opId)) submitting.value = false
    }
  }

  watch(
    parameterSchema,
    schema => {
      const restored = schema ? parameterMemory.restore(schema).values : {}
      params.value = restored
      targetFrames.value = deriveTargetFrames(restored, schema)
      lastSyncedNsteps = restored.nsteps
    },
    { immediate: true }
  )

  watch(
    () => projectAccess.loaded.value,
    loaded => {
      if (loaded) void applyQueryPrefill()
    },
    { immediate: true }
  )

  onMounted(() => {
    void loadModels()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .md-submit {
    max-width: @page-max-width;
    margin: 0 auto;
  }

  .md-submit__card {
    border-radius: @border-radius-lg;
  }

  .md-submit__number {
    width: 100%;
  }

  .md-submit__structure {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    margin-bottom: @spacing-xs;
  }

  .md-submit__structure-id {
    color: @text-color-light-secondary;
    font-family: @font-family-mono;
    font-size: @font-size-sm;
  }

  .md-submit__structure-src {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .md-submit__hint {
    margin: 0 0 @spacing-md;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .md-submit__ligand-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: @spacing-sm;
  }

  .md-submit__ligand-hint {
    margin: @spacing-xs 0 0;
  }

  .md-submit__protein-alert {
    margin-top: @spacing-sm;
  }

  .md-submit__artifact-select {
    width: 100%;
    max-width: 420px;
    margin-top: @spacing-sm;
  }

  .md-submit__estimate {
    margin: @spacing-md 0;
  }

  .md-submit__duration-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: @spacing-sm;
    margin-bottom: @spacing-md;
  }

  .md-submit__duration-label {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .md-submit__duration-badge {
    margin-inline-end: 0;
  }

  .md-submit__advanced-collapse {
    margin-top: @spacing-sm;
  }

  .md-submit__advanced-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: @spacing-sm;
  }

  .md-submit__advanced-title {
    font-weight: 500;
  }

  .md-submit__advanced-summary {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
    font-weight: 400;
  }

  .md-submit__target-frames {
    margin-top: @spacing-xs;
    margin-bottom: @spacing-sm;
  }

  .md-submit__target-frames-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: @spacing-sm;
  }

  .md-submit__target-frames-input {
    width: 140px;
  }

  .md-submit__target-frames-hint {
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .md-submit__ion-options {
    margin-top: @spacing-sm;
  }

  .md-submit__ion-item {
    margin-bottom: @spacing-sm;
  }

  .md-submit__ion-row {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
  }

  .md-submit__ion-label {
    font-weight: 500;
  }

  .md-submit__ion-help {
    margin: @spacing-xs 0 0;
  }

  .md-submit__ion-suboption {
    padding-left: @spacing-lg;
  }

  .md-submit__ion-warning {
    margin-top: @spacing-xs;
  }

  .md-submit__empty-project {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-top: @spacing-xs;
    padding: @spacing-sm @spacing-md;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @surface-sunken;
    color: @text-color-light-secondary;
    font-size: @font-size-sm;
  }

  .md-submit__estimate-range,
  .md-submit__estimate-queue {
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
  }

  .md-submit__estimate-note {
    color: @text-color-light-secondary;
    font-size: @font-size-xs;
  }

  .md-submit__actions {
    display: flex;
    gap: @spacing-sm;
    margin-top: @spacing-lg;
  }
</style>
