<template>
  <main class="design-page" data-testid="peptide-design-page">
    <ProjectWorkspaceNav v-if="projectId && !props.initialProjectId" :project-id="projectId" />
    <AppPageHeader :title="pageTitle" :subtitle="pageSubtitle" show-back />

    <a-spin :spinning="resolving">
      <a-alert
        v-if="toolError"
        type="error"
        show-icon
        :message="t('design.peptide.toolMissing')"
        data-testid="peptide-tool-error"
      />

      <section class="design-section" data-testid="peptide-section-model">
        <h3 class="design-section__title">{{ t('design.modelSelect.label') }}</h3>
        <ModelSelect
          v-model="selectedSlug"
          :options="modelOptions"
          :loading="modelLoading"
          :disabled="submitting"
        />
      </section>

      <!-- 纯序列模式（如 TheraPainter）：保持既有项目选择与参数交互 -->
      <section v-if="!isStructuralMode" class="design-section" data-testid="peptide-section-project">
        <h3 class="design-section__title">{{ t('design.peptide.project') }}</h3>
        <a-select
          :value="projectId || undefined"
          :options="projectOptions"
          :loading="projectAccessLoading"
          :placeholder="t('design.peptide.projectPlaceholder')"
          show-search
          option-filter-prop="label"
          :disabled="submitting"
          data-testid="peptide-project"
          @update:value="handleProjectSelect"
          @change="handleProjectSelect"
        />
      </section>

      <!-- 靶点口袋条件多肽设计模式（如 PocketXMol）：受体蛋白 + 口袋 + 多肽模式 + 参考肽链 -->
      <template v-else>
        <section class="design-section" data-testid="peptide-section-input">
          <h3 class="design-section__title">{{ t('design.peptide.structuralInputs') }}</h3>
          <div class="input-stack">
            <div class="source-field">
              <span class="source-label">{{ t('design.peptide.project') }}</span>
              <a-select
                :value="projectId || undefined"
                class="source-control"
                show-search
                option-filter-prop="label"
                :options="projectOptions"
                :loading="projectAccessLoading"
                :placeholder="t('design.peptide.projectPlaceholder')"
                :disabled="submitting"
                data-testid="peptide-project"
                @update:value="handleProjectSelect"
                @change="handleProjectSelect"
              />
            </div>

            <div class="input-block">
              <ToolInputSourceSelector
                v-model="sourceMode"
                :options="proteinSourceOptions"
                :label="t('design.molecule.receptorSource')"
                test-id="peptide-source-mode"
                root-test-id="peptide-protein-source"
                :disabled="submitting"
                @change="handleProteinSourceChange"
              >
                <template #project>
                  <div class="source-body">
                    <PocketPicker
                      v-model="pocketSelection"
                      :default-project-id="defaultProjectId"
                      :project-id="projectId"
                      :initial-target-id="initialTargetId"
                      :initial-protein-id="initialProteinId"
                      :initial-structure-id="initialStructureId"
                      :initial-pocket-id="initialPocketId"
                      hide-project-select
                      :hide-pocket-select="activePocketMode !== 'project'"
                      @structure-change="handleProjectStructureChange"
                    />
                  </div>
                </template>
                <template #upload>
                  <div class="source-body" data-testid="peptide-upload-source">
                    <div class="source-upload">
                      <a-upload
                        :show-upload-list="false"
                        :before-upload="handleStructureFile"
                        :disabled="submitting"
                        accept=".pdb,.cif,.ent"
                        data-testid="peptide-upload-structure"
                      >
                        <a-button size="small" :disabled="submitting">{{ t('design.molecule.chooseFile') }}</a-button>
                      </a-upload>
                      <span v-if="structureFile" class="source-file" data-testid="peptide-upload-structure-name">
                        {{ structureFile.name }}
                      </span>
                      <span v-else class="source-hint">{{ t('design.peptide.structureFileHint') }}</span>
                    </div>
                  </div>
                </template>
              </ToolInputSourceSelector>
            </div>

            <div class="input-block">
              <PocketCoordinatePanel
                ref="pocketPanelRef"
                v-model="pocketDefineMode"
                :allow-project-mode="sourceMode === 'project'"
                :disabled="submitting"
                @change="handlePocketStateChange"
              />
            </div>
          </div>
        </section>

        <a-alert
          v-if="hasSelection && !structureReady"
          type="warning"
          show-icon
          :message="t('design.peptide.structureMissing')"
          class="pocket-alert"
          data-testid="peptide-structure-missing"
        />
        <a-alert
          v-else-if="hasSelection && !hasPocketReference"
          type="warning"
          show-icon
          :message="pocketReferenceMissingMessage"
          class="pocket-alert"
          data-testid="peptide-center-missing"
        />

        <section v-if="peptideModes.length" class="design-section" data-testid="peptide-mode-section">
          <h3 class="design-section__title">{{ t('design.peptide.peptideMode') }}</h3>
          <a-radio-group
            v-model:value="peptideMode"
            class="mode-cards"
            :aria-label="t('design.peptide.peptideMode')"
            :disabled="submitting"
          >
            <a-radio-button
              v-for="mode in peptideModes"
              :key="mode"
              :value="mode"
              class="mode-card"
              :data-testid="`peptide-mode-${mode}`"
            >
              <span class="mode-card__body">
                <strong class="mode-card__title">{{ peptideModeTitle(mode) }}</strong>
                <span class="mode-card__desc">{{ peptideModeDescription(mode) }}</span>
              </span>
            </a-radio-button>
          </a-radio-group>
        </section>

        <section
          v-if="supportsInputSlot('peptide_pdb') && peptidePdbModeActive"
          class="design-section"
          data-testid="peptide-pdb-section"
        >
          <h3 class="design-section__title">{{ t('design.peptide.peptidePdbTitle') }}</h3>
          <p class="field-hint" data-testid="peptide-pdb-hint">{{ peptidePdbHint }}</p>
          <div class="source-upload">
            <a-upload
              :show-upload-list="false"
              :before-upload="handlePeptidePdbFile"
              :disabled="submitting"
              accept=".pdb"
              data-testid="peptide-upload-peptide-pdb"
            >
              <a-button size="small" :disabled="submitting">{{ t('design.molecule.chooseFile') }}</a-button>
            </a-upload>
            <span v-if="peptidePdbUpload" class="source-file" data-testid="peptide-upload-peptide-pdb-name">
              {{ peptidePdbUpload.name }}
            </span>
            <span v-else class="source-hint">
              {{ peptidePdbRequired ? t('design.peptide.peptidePdbRequired') : t('design.peptide.peptidePdbOptional') }}
            </span>
            <a-button
              v-if="peptidePdbUpload"
              size="small"
              :disabled="submitting"
              data-testid="peptide-pdb-clear"
              @click="clearPeptidePdb"
            >
              {{ t('design.peptide.clear') }}
            </a-button>
          </div>
          <a-alert
            v-if="peptidePdbIssue"
            class="field-alert"
            type="error"
            show-icon
            :message="t(peptidePdbIssue)"
            data-testid="peptide-pdb-alert"
          />
        </section>
      </template>

      <section class="design-section" data-testid="peptide-section-params">
        <h3 class="design-section__title">{{ t('design.section.parameters') }}</h3>
        <p
          v-if="!isStructuralMode && sequenceLength === 0"
          class="field-hint"
          data-testid="peptide-sequence-guidance"
        >
          {{ t('design.peptide.sequenceGuidance') }}
        </p>
        <ModelParameterForm
          v-if="selectedOption?.parameterSchema"
          v-model="form.params"
          :schema="selectedOption.parameterSchema"
          :overrides="hiddenParams"
          :primary-keys="primaryParamKeys"
          :validate-on-blur="true"
          :force-validate="submitAttempted"
          :disabled="submitting"
        />
        <a-alert
          v-if="sequenceLengthIssue"
          class="field-alert"
          type="error"
          :message="t(sequenceLengthIssue)"
          data-testid="peptide-sequence-length-alert"
        />
      </section>

      <ToolAccessNotice
        v-if="accessBlockedReasonKey"
        :reason-key="accessBlockedReasonKey"
        :retryable="accessRetryable"
        :retrying="resolving || projectAccessLoading"
        test-id="peptide-access-notice"
        retry-test-id="peptide-access-retry"
        @retry="retryAccess"
      />

      <div class="design-actions">
        <a-button
          type="primary"
          :loading="submitting"
          :disabled="!canSubmit"
          data-testid="peptide-submit"
          @click="handleSubmit"
        >
          {{ t(isStructuralMode ? 'design.peptide.submitStructural' : 'design.peptide.submit') }}
        </a-button>
      </div>
    </a-spin>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { message } from 'ant-design-vue'
  import { useI18n } from 'vue-i18n'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import ModelSelect from '@/components/design/ModelSelect.vue'
  import ModelParameterForm, {
    type ParameterFieldOverride
  } from '@/components/design/ModelParameterForm.vue'
  import PocketPicker from './components/PocketPicker.vue'
  import PocketCoordinatePanel, {
    type PocketCoordinateState,
    type PocketDefineMode
  } from '@/components/design/PocketCoordinatePanel.vue'
  import ToolInputSourceSelector from '@/components/tools/ToolInputSourceSelector.vue'
  import ToolAccessNotice from '@/components/tools/ToolAccessNotice.vue'
  import { useModelOptions } from '@/composables/useModelOptions'
  import { useParameterMemory } from '@/composables/useParameterMemory'
  import { useOperationGuard } from '@/composables/useOperationGuard'
  import { useProjectAccess } from '@/composables/useProjectAccess'
  import { useRequestSequence } from '@/composables/useRequestSequence'
  import { buildToolInputSourceOptions, toolSourceOption } from '@/domain/tools/input-sources'
  import {
    listDesignProjects,
    resolvePocketInputBinding,
    resolveToolBySlug,
    submitDesignTask
  } from '@/api/design'
  import { uploadProjectArtifact } from '@/api/artifacts'
  import { uploadFile } from '@/api/files'
  import {
    normalizeParameters,
    validateParameters,
    describeParameterError,
    type ParameterValue,
    type ParameterValues
  } from '@/domain/tools/parameterSchema'
  import type {
    DesignPocketSelection,
    DesignStructureSelection,
    ResolvedDesignTool
  } from '@/types/design'
  import { PEPTIDE_DESIGN_TOOL_SLUG } from '@/types/design'

  const router = useRouter()
  const route = useRoute()
  const { t, te } = useI18n()

  const props = withDefaults(defineProps<{ initialProjectId?: string }>(), {
    initialProjectId: ''
  })

  const queryString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

  const resolving = ref(false)
  const submitting = ref(false)
  const toolError = ref(false)
  const resolvedTool = ref<ResolvedDesignTool | null>(null)
  const projectId = ref(props.initialProjectId || queryString(route.query.project_id))

  const defaultProjectId = computed(() => props.initialProjectId || queryString(route.query.project_id))

  /** 项目角色/状态以真实项目列表为准，不依赖阶段摘要。 */
  const projectAccess = useProjectAccess({
    projectId,
    action: 'run',
    loader: listDesignProjects
  })
  const projectAccessLoading = projectAccess.loading
  const proteinSourceOptions = computed(() =>
    buildToolInputSourceOptions([
      toolSourceOption('project', 'project', { labelKey: 'tools.inputSource.targetStructure' }),
      'upload'
    ])
  )
  const submitGuard = useOperationGuard()

  function cancelPendingSubmit(): void {
    submitGuard.invalidate()
    submitting.value = false
  }
  const initialTargetId = computed(() => queryString(route.query.target_id))
  const initialProteinId = computed(() => queryString(route.query.protein_id))
  const initialStructureId = computed(() => queryString(route.query.structure_id))
  const initialPocketId = computed(() => queryString(route.query.pocket_id))

  const {
    options: modelOptions,
    selectedSlug,
    selectedOption,
    loading: modelLoading,
    load: loadModels
  } = useModelOptions('peptide_design', {
    defaultSlug: PEPTIDE_DESIGN_TOOL_SLUG,
    initialSlug: typeof route.query.tool === 'string' ? route.query.tool : undefined
  })

  const form = reactive<{ params: ParameterValues }>({ params: {} })
  const peptideSchema = computed(() => selectedOption.value?.parameterSchema ?? null)
  const schemaProperties = computed(() => peptideSchema.value?.properties ?? {})

  interface InputSlotInfo {
    name: string
    type?: string
  }

  /** 汇总工具契约里声明的全部输入槽（兼容 artifacts.inputs / capability.inputs / 旧契约形状）。 */
  const supportedInputSlots = computed<InputSlotInfo[]>(() => {
    const slots: InputSlotInfo[] = []
    const seen = new Set<string>()
    const add = (name: unknown, type?: unknown): void => {
      const normalizedName = typeof name === 'string' ? name.trim() : ''
      if (!normalizedName || seen.has(normalizedName)) return
      seen.add(normalizedName)
      slots.push({ name: normalizedName, type: typeof type === 'string' ? type : undefined })
    }

    for (const slot of selectedOption.value?.inputSlotDetails ?? []) add(slot.name, slot.type)
    for (const name of selectedOption.value?.inputSlots ?? []) add(name)

    const contract = resolvedTool.value?.tool.contract
    for (const slot of contract?.artifacts?.inputs ?? []) {
      add((slot as { name?: string }).name, (slot as { type?: string }).type)
    }
    for (const input of contract?.capability?.inputs ?? []) add(input.field, input.semantic_type)

    const legacyContract = contract as unknown as { inputs?: unknown; inputContracts?: unknown } | null
    for (const list of [legacyContract?.inputs, legacyContract?.inputContracts]) {
      if (!Array.isArray(list)) continue
      for (const item of list) {
        if (typeof item === 'string') {
          add(item)
        } else if (item && typeof item === 'object') {
          const record = item as { name?: unknown; field?: unknown; type?: unknown; semantic_type?: unknown }
          add(record.name ?? record.field, record.type ?? record.semantic_type)
        }
      }
    }
    return slots
  })

  const inputSlotNames = computed(() => new Set(supportedInputSlots.value.map(slot => slot.name)))
  const inputSlotTypes = computed(
    () => new Set(supportedInputSlots.value.map(slot => slot.type).filter((type): type is string => Boolean(type)))
  )
  const inputFieldNames = computed(
    () => new Set([
      ...(selectedOption.value?.inputFields ?? []),
      ...supportedInputSlots.value.map(slot => slot.name)
    ])
  )

  const hasProteinInput = computed(() =>
    inputSlotNames.value.has('protein_pdb') ||
      inputSlotTypes.value.has('protein_structure@1') ||
      inputSlotTypes.value.has('protein_pdb') ||
      inputSlotTypes.value.has('protein_structure') ||
      inputFieldNames.value.has('protein_pdb') ||
      inputFieldNames.value.has('receptor_pdb') ||
      Boolean(schemaProperties.value.protein_pdb)
  )
  const hasPeptideModeParam = computed(() => Boolean(schemaProperties.value.peptide_mode))
  /** 契约驱动探测：含受体输入或 peptide_mode 参数即走靶点口袋条件多肽设计工作台。 */
  const isStructuralMode = computed(() => hasProteinInput.value || hasPeptideModeParam.value)

  const pageTitle = computed(() =>
    isStructuralMode.value ? t('design.peptide.structuralTitle') : t('design.peptide.title')
  )
  const pageSubtitle = computed(() =>
    isStructuralMode.value ? t('design.peptide.structuralSubtitle') : t('design.peptide.subtitle')
  )

  // 受体蛋白 / 口袋输入状态（与 MoleculeGeneration.vue 保持同一套交互链路）
  const sourceMode = ref<'project' | 'upload'>('project')
  const pocketSelection = ref<DesignPocketSelection | null>(null)
  const projectStructure = ref<DesignStructureSelection | null>(null)
  const structureFile = ref<File | null>(null)
  const peptidePdbUpload = ref<File | null>(null)
  const pocketPanelRef = ref<InstanceType<typeof PocketCoordinatePanel> | null>(null)
  const pocketDefineMode = ref<PocketDefineMode>('project')
  const pocketPanelState = ref<PocketCoordinateState>({
    mode: 'project',
    center: null,
    boxSize: null,
    label: '-',
    parsing: false,
    hasAnyInput: false,
    refLigandFile: null,
    refLigandUpload: null,
    pocketFile: null
  })

  const activePocketMode = computed<PocketDefineMode>(() =>
    sourceMode.value === 'upload' && pocketDefineMode.value === 'project'
      ? 'ref_ligand'
      : pocketDefineMode.value
  )

  const activeProjectStructure = computed<DesignStructureSelection | null>(() => {
    if (projectStructure.value) return projectStructure.value
    if (!pocketSelection.value) return null
    return {
      projectId: pocketSelection.value.projectId,
      targetId: pocketSelection.value.targetId,
      proteinId: pocketSelection.value.proteinId,
      structureId: pocketSelection.value.structureId,
      structureFileId: pocketSelection.value.structureFileId,
      structureUrn: pocketSelection.value.structureUrn
    }
  })

  const pocketParsing = computed(() => pocketPanelState.value.parsing)
  const refLigandUpload = computed(() => pocketPanelState.value.refLigandUpload)

  function handlePocketStateChange(state: PocketCoordinateState): void {
    pocketPanelState.value = state
  }

  function handleProjectStructureChange(value: DesignStructureSelection | null): void {
    projectStructure.value = value
  }

  watch(
    sourceMode,
    (mode, prevMode) => {
      if (mode !== prevMode) cancelPendingSubmit()
      if (mode === 'upload' && pocketDefineMode.value === 'project') {
        pocketDefineMode.value = 'ref_ligand'
      } else if (mode === 'project' && prevMode === 'upload') {
        pocketPanelRef.value?.clearCoordinates()
        if (pocketSelection.value) {
          pocketDefineMode.value = 'project'
        }
      }
    },
    { flush: 'sync' }
  )

  watch(
    pocketSelection,
    selection => {
      if (!selection) return
      if (selection.projectId && !projectId.value) projectId.value = selection.projectId
      pocketDefineMode.value = 'project'
    },
    { flush: 'sync' }
  )

  const structureReady = computed(() =>
    sourceMode.value === 'project'
      ? Boolean(activeProjectStructure.value?.structureFileId)
      : Boolean(structureFile.value)
  )

  const activeCenter = computed(() =>
    activePocketMode.value === 'project'
      ? pocketSelection.value?.center ?? null
      : pocketPanelState.value.center
  )

  const hasCenter = computed(() => {
    const center = activeCenter.value
    return Boolean(
      center &&
        center.x !== null &&
        center.y !== null &&
        center.z !== null &&
        Number.isFinite(center.x) &&
        Number.isFinite(center.y) &&
        Number.isFinite(center.z)
    )
  })

  /**
   * 口袋定位依据必须与 handleSubmit 的实际提交条件完全对齐：只有当前生效的口袋模式
   * 对应的来源（且工具契约声明了对应输入槽）才算数，避免失活的旧文件造成空口袋提交。
   */
  const hasPocketReference = computed(() =>
    Boolean(
      hasCenter.value ||
        (activePocketMode.value === 'project' &&
          pocketSelection.value?.pocketId &&
          supportsInputSlot('pocket')) ||
        (activePocketMode.value === 'ref_ligand' &&
          refLigandUpload.value &&
          supportsInputSlot('ref_ligand')) ||
        (activePocketMode.value === 'pocket_file' &&
          pocketPanelState.value.pocketFile &&
          supportsInputSlot('pocket')) ||
        (peptidePdbModeActive.value && peptidePdbUpload.value)
    )
  )

  const pocketLabelText = computed(() =>
    activePocketMode.value === 'project'
      ? pocketSelection.value?.pocketLabel || '-'
      : pocketPanelState.value.label
  )

  const pocketReferenceMissingMessage = computed(() =>
    t('design.peptide.pocketReferenceMissing')
  )

  const structureMissingMessage = computed(() =>
    t(
      activeProjectStructure.value?.structureId
        ? 'design.molecule.pocketMissingFile'
        : 'design.molecule.selectProteinStructure'
    )
  )

  const hasSelection = computed(() =>
    Boolean(
      pocketSelection.value ||
        activeProjectStructure.value?.structureFileId ||
        structureFile.value ||
        pocketPanelState.value.hasAnyInput
    )
  )

  // 多肽模式（由 schema.properties.peptide_mode.enum 动态驱动）
  const PEPTIDE_PDB_REQUIRED_MODES: readonly string[] = [
    'pep_invfold',
    'pep_invfold_bbflex',
    'pep_sc_pack',
    'pep_opt',
    'pep_constrained'
  ]

  const peptideModes = computed<string[]>(() => {
    const field = peptideSchema.value?.properties?.peptide_mode
    if (!field || !Array.isArray(field.enum)) return []
    return field.enum
      .map(value => (typeof value === 'string' ? value.trim() : ''))
      .filter(Boolean)
  })

  const peptideMode = ref('')

  const activePeptideMode = computed(() => {
    const modes = peptideModes.value
    if (modes.includes(peptideMode.value)) return peptideMode.value
    const fallback = peptideSchema.value?.properties?.peptide_mode?.default
    if (typeof fallback === 'string' && modes.includes(fallback)) return fallback
    return modes[0] ?? ''
  })

  const peptidePdbRequired = computed(() =>
    isStructuralMode.value && PEPTIDE_PDB_REQUIRED_MODES.includes(activePeptideMode.value)
  )
  /** 仅 pep_denovo / pep_cyclic_denovo 不使用参考多肽 PDB；其余模式（含 pep_dock）使用。 */
  const PEPTIDE_PDB_INACTIVE_MODES: readonly string[] = ['pep_denovo', 'pep_cyclic_denovo']
  const peptidePdbModeActive = computed(() => {
    if (!isStructuralMode.value) return false
    if (!peptideModes.value.length) return true
    return !PEPTIDE_PDB_INACTIVE_MODES.includes(activePeptideMode.value)
  })
  const peptideSequenceValue = computed(() => String(form.params.peptide_sequence ?? '').trim())

  const peptidePdbIssue = computed(() => {
    if (!isStructuralMode.value) return ''
    if (peptidePdbRequired.value && !peptidePdbUpload.value) {
      return 'design.peptide.peptidePdbRequired'
    }
    if (activePeptideMode.value === 'pep_dock' && !peptidePdbUpload.value && !peptideSequenceValue.value) {
      return 'design.peptide.peptideDockInputRequired'
    }
    return ''
  })

  const peptidePdbHint = computed(() => {
    if (!isStructuralMode.value) return ''
    if (peptidePdbRequired.value) return t('design.peptide.peptidePdbHintRequired')
    if (activePeptideMode.value === 'pep_dock') return t('design.peptide.peptidePdbHintDock')
    return t('design.peptide.peptidePdbHintOptional')
  })

  function peptideModeTitle(mode: string): string {
    const key = `design.peptide.modeTitles.${mode}`
    return te(key) ? t(key) : mode
  }

  function peptideModeDescription(mode: string): string {
    const key = `design.peptide.modeDescriptions.${mode}`
    return te(key) ? t(key) : ''
  }

  /** 各多肽模式对齐上游 configs/sample/examples/*.yml 的官方默认参数。 */
  const PEPTIDE_MODE_DEFAULT_KEYS = [
    'num_steps',
    'init_step',
    'bb_level_min',
    'sc_level_min'
  ] as const
  const DEFAULT_PEPTIDE_MODE_DEFAULTS: Record<string, number> = {
    num_steps: 100,
    init_step: 1.0,
    bb_level_min: 0.0,
    sc_level_min: 0.0
  }
  const PEPTIDE_MODE_DEFAULTS: Record<string, Record<string, number>> = {
    pep_opt: {
      num_steps: 30,
      init_step: 0.3,
      bb_level_min: 0.8,
      sc_level_min: 0.2
    },
    pep_invfold_bbflex: {
      num_steps: 100,
      init_step: 1.0,
      bb_level_min: 0.95,
      sc_level_min: 0.0
    }
  }

  function peptideModeDefaultsFor(mode: string): Record<string, number> {
    return PEPTIDE_MODE_DEFAULTS[mode] ?? DEFAULT_PEPTIDE_MODE_DEFAULTS
  }

  function isUnchangedFromDefault(value: ParameterValue, expected: number): boolean {
    if (value === undefined || value === null || value === '') return true
    const numeric = Number(value)
    return Number.isFinite(numeric) && numeric === expected
  }

  function applyPeptideModeDefaults(mode: string, previousDefaults: Record<string, number>): void {
    if (!isStructuralMode.value || !mode) return
    const properties = schemaProperties.value
    if (properties.peptide_mode) form.params.peptide_mode = mode
    const nextDefaults = peptideModeDefaultsFor(mode)
    for (const field of PEPTIDE_MODE_DEFAULT_KEYS) {
      if (!properties[field]) continue
      const previousDefault = previousDefaults[field] ?? DEFAULT_PEPTIDE_MODE_DEFAULTS[field] ?? 0
      if (isUnchangedFromDefault(form.params[field], previousDefault)) {
        form.params[field] = nextDefaults[field]
      }
    }
  }

  watch(
    peptideMode,
    (mode, previousMode) => {
      if (!isStructuralMode.value || !mode || mode === previousMode) return
      applyPeptideModeDefaults(mode, peptideModeDefaultsFor(previousMode || ''))
    },
    { flush: 'sync' }
  )

  function syncPeptideMode(restoredValue?: unknown): void {
    const modes = peptideModes.value
    if (!modes.length) {
      peptideMode.value = ''
      return
    }
    const defaultValue = peptideSchema.value?.properties?.peptide_mode?.default
    const candidates = [
      typeof restoredValue === 'string' ? restoredValue : '',
      typeof form.params.peptide_mode === 'string' ? form.params.peptide_mode : '',
      typeof defaultValue === 'string' ? defaultValue : ''
    ]
    peptideMode.value = candidates.find(value => value && modes.includes(value)) ?? modes[0] ?? ''
  }

  const parameterOmitKeys = computed(() =>
    isStructuralMode.value ? ['center_x', 'center_y', 'center_z'] : ['sequence']
  )
  const parameterMemory = useParameterMemory({
    scope: 'peptide',
    slug: selectedSlug,
    schema: peptideSchema,
    omitKeys: parameterOmitKeys
  })

  const projectOptions = computed(() =>
    projectAccess.projects.value.map(project => ({ value: project.id, label: project.name }))
  )

  function clearProjectScopedInputs(): void {
    cancelPendingSubmit()
    structureFile.value = null
    pocketSelection.value = null
    projectStructure.value = null
    peptidePdbUpload.value = null
    pocketPanelRef.value?.reset()
    pocketDefineMode.value = 'project'
    sourceMode.value = 'project'
  }

  function syncProjectQuery(id: string): void {
    const query: Record<string, unknown> = { ...route.query, project_id: id }
    for (const key of ['target_id', 'protein_id', 'structure_id', 'pocket_id', 'center_x', 'center_y', 'center_z']) {
      delete query[key]
    }
    const replace = router.replace
    if (typeof replace !== 'function') return
    try {
      void Promise.resolve(replace.call(router, { query } as never)).catch(() => undefined)
    } catch {
      // 网址同步失败时保持页内选择，仍可继续操作。
    }
  }

  function applyProjectSelection(nextId: string, options: { updateRoute: boolean }): void {
    const id = nextId.trim()
    if (!id) return
    if (id === projectId.value) return
    clearProjectScopedInputs()
    projectId.value = id
    if (options.updateRoute) syncProjectQuery(id)
  }

  function handleProjectSelect(value: unknown): void {
    const id = typeof value === 'string' ? value.trim() : ''
    if (!id) return
    applyProjectSelection(id, { updateRoute: true })
  }

  function handleProteinSourceChange(next: string, previous: string): void {
    if (next === previous) return
    cancelPendingSubmit()
    // 回到项目来源时清掉旧的本地上传文件，避免切回上传时复用旧文件。
    if (next === 'project') structureFile.value = null
  }

  // 项目列表首次到达且尚未选择项目时，沿用既有行为默认选第一个项目，并把选择写回网址。
  watch(
    () => projectAccess.projects.value,
    items => {
      if (projectId.value || props.initialProjectId) return
      const first = items[0]?.id
      if (!first) return
      projectId.value = first
      syncProjectQuery(first)
    },
    { immediate: true }
  )

  // 侧栏切换 / 浏览器后退修改了网址：同步页内选择并清理旧项目输入。
  watch(
    () => route.query.project_id,
    raw => {
      if (props.initialProjectId) return
      const nextId = queryString(raw)
      if (nextId === projectId.value) return
      if (!nextId) {
        const fallback = projectAccess.projects.value[0]?.id ?? ''
        clearProjectScopedInputs()
        projectId.value = fallback
        if (fallback) syncProjectQuery(fallback)
        return
      }
      clearProjectScopedInputs()
      projectId.value = nextId
    }
  )

  const sequenceLength = computed(() =>
    isStructuralMode.value ? 0 : String(form.params.sequence ?? '').replace(/\s/g, '').length
  )
  /** 首次进入不显示校验红字；用户失焦字段或尝试提交后才展示错误。 */
  const submitAttempted = ref(false)
  const sequenceLengthIssue = computed(() => {
    if (isStructuralMode.value || !sequenceLength.value) return ''
    if (sequenceLength.value < 4) return 'design.peptide.sequenceTooShort'
    if (sequenceLength.value > 200) return 'design.peptide.sequenceTooLong'
    return ''
  })

  const effectiveParams = computed<ParameterValues>(() => {
    const next: ParameterValues = { ...form.params }
    if (isStructuralMode.value) {
      if (activePeptideMode.value) next.peptide_mode = activePeptideMode.value
      // 未设置有效中心坐标时绝不提交 0/0/0，交给后端按参考结构解析口袋。
      delete next.center_x
      delete next.center_y
      delete next.center_z
      const center = activeCenter.value
      if (hasCenter.value && center) {
        next.center_x = center.x
        next.center_y = center.y
        next.center_z = center.z
      }
    }
    return next
  })

  const parameterErrors = computed(() => validateParameters(peptideSchema.value, effectiveParams.value))
  const firstParameterError = computed(() => {
    const [error] = parameterErrors.value
    return error ? describeParameterError(peptideSchema.value, error, t) : ''
  })

  /** 隐藏由模式卡片 / 口袋组件接管的参数，剩余原生 schema 参数完整保留。 */
  const hiddenParams = computed<Record<string, ParameterFieldOverride>>(() => {
    if (!isStructuralMode.value) return {}
    return {
      center_x: { hidden: true },
      center_y: { hidden: true },
      center_z: { hidden: true },
      ...(hasPeptideModeParam.value ? { peptide_mode: { hidden: true } } : {})
    }
  })

  /** 高频主参数直接展示，其余原生参数全部收进「高级参数」折叠区。 */
  const primaryParamKeys = computed<string[]>(() => {
    if (!isStructuralMode.value) return []
    const properties = schemaProperties.value
    const keys: string[] = []
    const add = (...names: string[]): void => {
      for (const name of names) {
        if (properties[name] && !keys.includes(name)) keys.push(name)
      }
    }
    add('n_samples', 'batch_size', 'num_steps', 'init_step', 'model_variant', 'seed')
    if (activePeptideMode.value === 'pep_denovo' || activePeptideMode.value === 'pep_cyclic_denovo') {
      add('peptide_length')
    }
    if (activePeptideMode.value === 'pep_dock') add('peptide_sequence')
    if (!keys.length) {
      add('n_samples', 'batch_size', 'num_steps', 'model_variant', 'peptide_length', 'peptide_sequence')
    }
    return keys
  })

  const toolStatus = computed<'ready' | 'pending' | 'unavailable'>(() => {
    if (resolvedTool.value) return 'ready'
    if (resolving.value) return 'pending'
    if (toolError.value) return 'unavailable'
    return 'pending'
  })

  const accessBlockedReasonKey = computed(() => {
    const accessStatus = projectAccess.status.value
    if (accessStatus === 'forbidden' || accessStatus === 'unknown' || accessStatus === 'pending') {
      return projectAccess.blockedReasonKey.value
    }
    if (accessStatus === 'missing') return projectAccess.blockedReasonKey.value
    if (toolStatus.value === 'unavailable') return 'tools.access.toolUnavailable'
    if (toolStatus.value === 'pending' && !resolvedTool.value) return 'tools.access.toolUnknown'
    return ''
  })
  const accessRetryable = computed(
    () =>
      projectAccess.retryable.value ||
      toolStatus.value !== 'ready' ||
      projectAccess.status.value === 'missing'
  )

  async function retryAccess(): Promise<void> {
    if (!projectAccess.allowed.value) await projectAccess.retry()
    if (toolStatus.value !== 'ready') await loadTool()
  }

  const canSubmit = computed(() => {
    if (!resolvedTool.value || toolStatus.value !== 'ready' || !projectId.value) return false
    if (!projectAccess.allowed.value) return false
    if (!isStructuralMode.value) {
      return (
        sequenceLength.value >= 4 &&
        sequenceLength.value <= 200 &&
        parameterErrors.value.length === 0
      )
    }
    return Boolean(
      !resolving.value &&
        !pocketParsing.value &&
        structureReady.value &&
        hasPocketReference.value &&
        !peptidePdbIssue.value &&
        parameterErrors.value.length === 0
    )
  })

  const loadSequence = useRequestSequence()

  async function loadTool(): Promise<void> {
    const seq = loadSequence.next()
    const slug = selectedSlug.value
    resolvedTool.value = null
    resolving.value = true
    toolError.value = false
    try {
      const tool = await resolveToolBySlug(slug)
      if (loadSequence.isCurrent(seq) && selectedSlug.value === slug) {
        resolvedTool.value = tool
        toolError.value = !tool
      }
    } catch {
      if (loadSequence.isCurrent(seq) && selectedSlug.value === slug) {
        resolvedTool.value = null
        toolError.value = true
      }
    } finally {
      if (loadSequence.isCurrent(seq) && selectedSlug.value === slug) resolving.value = false
    }
  }

  async function handleStructureFile(file: File): Promise<false> {
    structureFile.value = file
    return false
  }

  async function handlePeptidePdbFile(file: File): Promise<false> {
    const lower = file.name.toLowerCase()
    if (!lower.endsWith('.pdb') && !lower.endsWith('.ent')) {
      message.warning(t('design.peptide.peptidePdbInvalid'))
      return false
    }
    peptidePdbUpload.value = file
    return false
  }

  function clearPeptidePdb(): void {
    peptidePdbUpload.value = null
  }

  function supportsInputSlot(name: string): boolean {
    return inputSlotNames.value.has(name)
  }

  function validate(): string | null {
    if (!projectId.value) return t('design.peptide.projectRequired')
    if (!isStructuralMode.value) {
      if (sequenceLength.value < 4) return t('design.peptide.sequenceTooShort')
      if (sequenceLength.value > 200) return t('design.peptide.sequenceTooLong')
      const errors = validateParameters(peptideSchema.value, form.params)
      if (errors[0]) return describeParameterError(peptideSchema.value, errors[0], t)
      return null
    }
    if (!structureReady.value) return structureMissingMessage.value
    if (!hasPocketReference.value) return pocketReferenceMissingMessage.value
    if (peptidePdbIssue.value) return t(peptidePdbIssue.value)
    if (parameterErrors.value.length > 0) return firstParameterError.value
    return null
  }

  async function handleSubmit(): Promise<void> {
    if (submitting.value) return
    submitAttempted.value = true
    if (toolStatus.value !== 'ready' || !resolvedTool.value) {
      message.warning(
        t(toolStatus.value === 'unavailable' ? 'tools.access.toolUnavailable' : 'tools.access.toolUnknown')
      )
      return
    }
    if (!projectAccess.allowed.value) {
      message.warning(t(projectAccess.blockedReasonKey.value || 'tools.access.projectUnknown'))
      return
    }
    const invalid = validate()
    if (invalid) {
      message.warning(invalid)
      return
    }

    // 提交前快照：项目、工具版本、来源、文件与参数都固化在本次操作里；
    // 上传/提交期间切项目或切来源会作废旧令牌，旧回执不再发请求、写状态或跳转。
    const opId = submitGuard.begin()
    const projectSnapshot = projectId.value
    const toolIdSnapshot = resolvedTool.value.tool.id
    const toolVersionIdSnapshot = resolvedTool.value.version.id
    const structuralModeSnapshot = isStructuralMode.value
    submitting.value = true
    try {
      if (!structuralModeSnapshot) {
        const normalized = normalizeParameters(peptideSchema.value, form.params)
        parameterMemory.persist(normalized)
        if (!submitGuard.isCurrent(opId)) return
        const response = await submitDesignTask({
          name: t('design.peptide.taskName'),
          projectId: projectSnapshot,
          toolId: toolIdSnapshot,
          toolVersionId: toolVersionIdSnapshot,
          params: normalized
        })
        if (!submitGuard.isCurrent(opId)) return
        message.success(t('design.peptide.submitted'))
        await router.push({ name: 'GenerationResults', params: { id: response.data.id } })
        return
      }

      const center = activeCenter.value
      const normalized = normalizeParameters(peptideSchema.value, effectiveParams.value)
      const params: Record<string, string | number | boolean> = { ...normalized }
      if (hasCenter.value && center) {
        const cx = Number(center.x)
        const cy = Number(center.y)
        const cz = Number(center.z)
        if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz)) {
          params.center_x = cx
          params.center_y = cy
          params.center_z = cz
        }
      }

      const sourceModeSnapshot = sourceMode.value
      const structureFileSnapshot = structureFile.value
      const pocketStructureFileId =
        pocketSelection.value?.structureFileId ??
        activeProjectStructure.value?.structureFileId ??
        ''
      const pocketModeSnapshot = activePocketMode.value
      const pocketIdSnapshot =
        pocketModeSnapshot === 'project' ? pocketSelection.value?.pocketId ?? '' : ''
      const peptidePdbSnapshot = peptidePdbModeActive.value ? peptidePdbUpload.value : null
      const pocketFileSnapshot =
        pocketModeSnapshot === 'pocket_file' ? pocketPanelState.value.pocketFile : null
      const refLigandSnapshot =
        pocketModeSnapshot === 'ref_ligand' ? refLigandUpload.value : null
      const supportsPocketSnapshot = supportsInputSlot('pocket')
      const supportsRefLigandSnapshot = supportsInputSlot('ref_ligand')

      parameterMemory.persist(normalized)
      if (!submitGuard.isCurrent(opId)) return

      let proteinPdbFileId = pocketStructureFileId
      if (sourceModeSnapshot === 'upload' && structureFileSnapshot) {
        const uploaded = await uploadFile(structureFileSnapshot)
        if (!submitGuard.isCurrent(opId)) return
        proteinPdbFileId = uploaded.data.id
        if (projectSnapshot) {
          void Promise.resolve(
            uploadProjectArtifact(projectSnapshot, {
              file: structureFileSnapshot,
              artifact_type: 'protein_structure',
              semantic_type: 'protein_structure',
              standard_type: 'protein_structure',
              standard_version: 1
            })
          ).catch(() => {
            if (submitGuard.isCurrent(opId)) message.warning(t('design.molecule.archiveStructureFailed'))
          })
        }
      }

      let peptidePdbFileId = ''
      if (peptidePdbSnapshot) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(peptidePdbSnapshot)
        if (!submitGuard.isCurrent(opId)) return
        peptidePdbFileId = uploaded.data.id
      }

      let pocketFileId = ''
      if (pocketFileSnapshot && supportsPocketSnapshot) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(pocketFileSnapshot)
        if (!submitGuard.isCurrent(opId)) return
        pocketFileId = uploaded.data.id
      }

      let refLigandFileId = ''
      if (refLigandSnapshot && supportsRefLigandSnapshot) {
        if (!submitGuard.isCurrent(opId)) return
        const uploaded = await uploadFile(refLigandSnapshot)
        if (!submitGuard.isCurrent(opId)) return
        refLigandFileId = uploaded.data.id
      }

      const standardInputUploads: Record<string, string> = {}
      if (proteinPdbFileId) standardInputUploads.protein_pdb = proteinPdbFileId
      if (pocketFileId && supportsPocketSnapshot) standardInputUploads.pocket = pocketFileId
      if (refLigandFileId && supportsRefLigandSnapshot) {
        standardInputUploads.ref_ligand = refLigandFileId
      }
      if (peptidePdbFileId) standardInputUploads.peptide_pdb = peptidePdbFileId

      const inputBindings: Record<string, string> = {}
      if (pocketModeSnapshot === 'project' && pocketIdSnapshot && supportsPocketSnapshot) {
        if (!submitGuard.isCurrent(opId)) return
        const binding = await resolvePocketInputBinding(projectSnapshot, pocketIdSnapshot)
        if (!submitGuard.isCurrent(opId)) return
        if (binding.pocket) inputBindings.pocket = binding.pocket
      }

      if (!submitGuard.isCurrent(opId)) return
      const response = await submitDesignTask({
        name: t('design.peptide.structuralTaskName'),
        projectId: projectSnapshot,
        toolId: toolIdSnapshot,
        toolVersionId: toolVersionIdSnapshot,
        params,
        standardInputUploads,
        ...(Object.keys(inputBindings).length ? { inputBindings } : {})
      })
      if (!submitGuard.isCurrent(opId)) return
      message.success(t('design.peptide.submittedStructural'))
      await router.push({ name: 'GenerationResults', params: { id: response.data.id } })
    } catch {
      if (submitGuard.isCurrent(opId)) message.error(t('design.peptide.failed'))
    } finally {
      if (submitGuard.isCurrent(opId)) submitting.value = false
    }
  }

  watch(
    selectedOption,
    option => {
      form.params = parameterMemory.restore(option?.parameterSchema ?? null).values
      syncPeptideMode()
      if (isStructuralMode.value) {
        applyPeptideModeDefaults(activePeptideMode.value, DEFAULT_PEPTIDE_MODE_DEFAULTS)
      }
    },
    { immediate: true }
  )

  onMounted(() => {
    void loadModels().then(() => loadTool())
  })

  watch(selectedSlug, () => {
    cancelPendingSubmit()
    void loadTool()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .field-hint {
    margin: 0 0 12px;
    color: var(--color-text-secondary, #8c8c8c);
    font-size: 12px;
  }

  .field-alert {
    margin-top: 12px;
  }

  .design-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: 32px 24px 48px;
  }

  .design-section {
    margin-bottom: 24px;
    padding: 20px;
    border: 1px solid @border-color;
    border-radius: 8px;
    background: @bg-surface;
  }

  .design-section__title {
    margin: 0 0 16px;
    font-size: 16px;
    font-weight: 600;
  }

  .number-input {
    width: 100%;
  }

  .input-stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .input-block {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
    border-top: 1px solid @border-color;
  }

  .input-block__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
  }

  .source-body {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .source-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .source-label {
    color: @text-secondary;
    font-size: @font-size-sm;
  }

  .source-control {
    width: 100%;
  }

  .source-upload {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .source-file {
    color: @text-primary;
    font-size: @font-size-sm;
    word-break: break-all;
  }

  .source-hint {
    color: @text-tertiary;
    font-size: @font-size-sm;
    line-height: 1.5;
  }

  .mode-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: 12px;
    width: 100%;

    :deep(.ant-radio-button-wrapper) {
      height: auto;
      padding: 12px 14px;
      white-space: normal;
      text-align: left;
      background: @bg-elevated;
      border: 1px solid @border-color;
      border-radius: @border-radius-md;
      transition: all @transition-fast;

      &::before {
        display: none;
      }

      &:hover {
        border-color: @border-color-hover;
      }

      &.ant-radio-button-wrapper-checked {
        border-color: @accent-color;
        background: @accent-color-light;
        box-shadow: 0 0 0 1px @accent-color-border;

        .mode-card__title {
          color: @accent-color;
        }
      }
    }
  }

  .mode-card__body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }

  .mode-card__title {
    display: block;
    color: @text-primary;
    font-size: @font-size-sm;
    font-weight: @font-weight-semibold;
    line-height: 1.4;
  }

  .mode-card__desc {
    display: block;
    color: @text-secondary;
    font-size: @font-size-xs;
    font-weight: @font-weight-regular;
    line-height: 1.5;
  }

  .pocket-alert {
    margin-bottom: 24px;
  }

  .design-actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
