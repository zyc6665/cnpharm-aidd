<template>
  <main class="structure-workbench" :class="{ 'is-panel-collapsed': panelCollapsed }">
    <aside v-if="!panelCollapsed" class="workbench-panel" data-testid="viewer-object-panel">
      <div class="workbench-panel__header">
        <div>
          <span class="panel-kicker">{{ t('viewer.kicker') }}</span>
          <h1>{{ t('viewer.title') }}</h1>
        </div>
        <a-button
          size="small"
          type="text"
          :title="t('viewer.collapsePanel')"
          :aria-label="t('viewer.collapsePanel')"
          @click="panelCollapsed = true"
        >
          <MenuFoldOutlined />
        </a-button>
      </div>

      <div class="workbench-import-actions">
        <a-button
          type="primary"
          block
          data-testid="viewer-import-project-btn"
          @click="importModalOpen = true"
        >
          <FolderOpenOutlined />
          {{ t('viewer.importFromProject') }}
        </a-button>
        <a-button
          block
          data-testid="viewer-upload-local-btn"
          @click="triggerLocalFilePicker"
        >
          <UploadOutlined />
          {{ t('viewer.openLocalFile') }}
        </a-button>
        <input
          ref="localFileInputRef"
          type="file"
          accept=".pdb,.ent,.cif,.mmcif,.sdf,.sd,.mol2"
          multiple
          class="hidden-file-input"
          @change="handleLocalFilesSelected"
        />
      </div>

      <section class="workbench-card" data-testid="viewer-align-panel">
        <div class="workbench-card__head">
          <span class="section-label">{{ t('viewer.align.title') }}</span>
          <a-tag v-if="lastAlignment" color="success">
            RMSD {{ lastAlignment.rmsd.toFixed(2) }} Å ({{ lastAlignment.alignedAtoms }}/{{ lastAlignment.totalAtoms }} Cα)
          </a-tag>
        </div>
        <div class="align-controls">
          <a-select
            v-model:value="referenceId"
            size="small"
            :options="objectSelectOptions"
            :placeholder="t('viewer.align.referencePlaceholder')"
            data-testid="viewer-align-ref"
          />
          <a-select
            v-model:value="mobileId"
            size="small"
            :options="objectSelectOptions"
            :placeholder="t('viewer.align.mobilePlaceholder')"
            data-testid="viewer-align-mobile"
          />
          <div class="align-actions">
            <a-button
              type="primary"
              size="small"
              :disabled="!canAlign"
              :loading="busy"
              data-testid="viewer-align-run-btn"
              @click="handleAlign"
            >
              {{ t('viewer.align.run') }}
            </a-button>
            <a-button
              size="small"
              :disabled="!mobileId || !selectedMobileHasAlignment"
              @click="mobileId && handleResetAlignment(mobileId)"
            >
              {{ t('viewer.align.reset') }}
            </a-button>
          </div>
          <p v-if="objects.length < 2" class="align-hint">{{ t('viewer.align.hint') }}</p>
        </div>
      </section>

      <section class="workbench-objects">
        <div class="workbench-card__head">
          <span class="section-label">
            {{ t('viewer.objects.title', { count: objects.length }) }}
          </span>
          <a-button
            v-if="objects.length > 0"
            type="link"
            size="small"
            danger
            @click="clearAll"
          >
            {{ t('viewer.objects.clearAll') }}
          </a-button>
        </div>

        <a-empty
          v-if="objects.length === 0"
          class="objects-empty"
          :description="t('viewer.objects.empty')"
        />

        <div v-else class="object-list">
          <article
            v-for="item in objects"
            :key="item.id"
            class="object-card"
            :class="{ 'is-hidden': !item.visible }"
            :data-testid="`viewer-object-${item.id}`"
          >
            <div class="object-card__head">
              <div class="object-card__title">
                <input
                  type="color"
                  class="color-swatch-input"
                  :value="item.color"
                  :aria-label="t('viewer.objects.pickColor')"
                  @input="onCustomColorInput(item.id, $event)"
                />
                <div class="object-card__meta">
                  <strong :title="item.name">{{ item.name }}</strong>
                  <span>{{ item.sourceLabel }} · {{ item.format.toUpperCase() }}</span>
                </div>
              </div>
              <div class="object-card__actions">
                <a-button
                  size="small"
                  type="text"
                  :title="item.visible ? t('viewer.objects.hide') : t('viewer.objects.show')"
                  @click="setObjectVisibility(item.id, !item.visible)"
                >
                  <EyeOutlined v-if="item.visible" />
                  <EyeInvisibleOutlined v-else />
                </a-button>
                <a-button
                  size="small"
                  type="text"
                  :title="t('viewer.objects.focus')"
                  @click="focusObject(item.id)"
                >
                  <AimOutlined />
                </a-button>
                <a-button
                  size="small"
                  type="text"
                  danger
                  :title="t('common.delete')"
                  @click="removeObject(item.id)"
                >
                  <DeleteOutlined />
                </a-button>
              </div>
            </div>

            <div class="object-card__swatches">
              <button
                v-for="preset in PYMOL_COLOR_PRESETS"
                :key="preset.name"
                type="button"
                class="preset-dot"
                :class="{ 'is-active': item.colorMode === 'uniform' && item.color.toLowerCase() === preset.hex.toLowerCase() }"
                :style="{ backgroundColor: preset.hex }"
                :title="preset.name"
                @click="setObjectColor(item.id, preset.hex)"
              />
            </div>

            <div class="object-card__controls">
              <a-select
                size="small"
                :value="item.representation"
                :options="representationOptions"
                @change="(val: unknown) => setObjectRepresentation(item.id, String(val) as ComparisonRepresentation)"
              />
              <a-select
                size="small"
                :value="item.colorMode"
                :options="colorModeOptions"
                @change="(val: unknown) => setObjectColorMode(item.id, String(val) as ComparisonColorMode)"
              />
            </div>

            <div class="object-card__opacity">
              <span>{{ t('viewer.objects.opacity') }}</span>
              <a-slider
                :value="item.opacity"
                :min="0.15"
                :max="1"
                :step="0.05"
                @change="(val: number) => setObjectOpacity(item.id, val)"
              />
            </div>

            <div v-if="item.rmsd !== null" class="object-card__aligned">
              <a-tag color="green">
                {{ t('viewer.objects.alignedTag', { rmsd: item.rmsd.toFixed(2), aligned: item.alignedAtoms ?? '-', total: item.totalAtoms ?? '-' }) }}
              </a-tag>
              <a-button type="link" size="small" @click="handleResetAlignment(item.id)">
                {{ t('viewer.align.reset') }}
              </a-button>
            </div>

            <div v-if="item.ligands.length > 0" class="object-card__ligands">
              <span class="ligands-label">{{ t('viewer.objects.ligandsLabel') }}</span>
              <button
                v-for="lig in item.ligands"
                :key="lig.key"
                type="button"
                class="ligand-chip"
                :class="{
                  'is-buffer': lig.isBuffer,
                  'is-active': selectedPart?.objectId === item.id && selectedPart?.key === lig.key,
                }"
                :data-testid="`viewer-ligand-chip-${lig.resName}`"
                @click="selectPartByResidue(item.id, lig)"
              >
                {{ lig.resName }}
                <small>{{ lig.chainId }}:{{ lig.resSeq }}</small>
              </button>
            </div>

            <div v-if="item.pocketLigand" class="object-card__pocket" data-testid="viewer-pocket-panel">
              <div class="pocket-head">
                <span class="ligands-label">
                  {{ t('viewer.objects.pocketTitle', { radius: item.pocketRadius, count: item.pocketResidues.length }) }}
                </span>
                <div class="pocket-actions">
                  <button
                    v-for="r in [4, 5, 6]"
                    :key="r"
                    type="button"
                    class="pocket-mini-btn"
                    :class="{ 'is-active': item.pocketRadius === r }"
                    @click="setPocketRadius(item.id, r)"
                  >
                    {{ r }}Å
                  </button>
                  <button
                    type="button"
                    class="pocket-mini-btn"
                    :class="{ 'is-active': item.pocketLabelsVisible }"
                    @click="togglePocketLabels(item.id)"
                  >
                    {{ t('viewer.objects.pocketLabels') }}
                  </button>
                  <button
                    type="button"
                    class="pocket-mini-btn is-danger"
                    @click="clearPocket(item.id)"
                  >
                    {{ t('viewer.objects.pocketClear') }}
                  </button>
                </div>
              </div>
              <div class="pocket-chips">
                <button
                  v-for="res in item.pocketResidues"
                  :key="res.key"
                  type="button"
                  class="residue-chip"
                  :class="{ 'is-active': selectedPart?.objectId === item.id && selectedPart?.key === res.key }"
                  @click="selectResidue(item.id, res)"
                >
                  {{ res.resName }}{{ res.resSeq }}
                  <small>{{ res.minDist.toFixed(1) }}Å</small>
                </button>
              </div>
            </div>

            <div v-if="item.pinnedResidues.length > 0" class="object-card__pocket">
              <span class="ligands-label">{{ t('viewer.objects.pinnedLabel') }}</span>
              <div class="pocket-chips">
                <button
                  v-for="res in item.pinnedResidues"
                  :key="res.key"
                  type="button"
                  class="residue-chip is-pinned"
                  @click="selectResidue(item.id, res)"
                >
                  {{ res.resName }}{{ res.resSeq }}
                  <span class="chip-close" @click.stop="togglePinnedResidue(item.id, res)">×</span>
                </button>
              </div>
            </div>

            <div class="object-card__exports">
              <a-button
                size="small"
                @click="handleExport(item.id, 'pdb')"
              >
                <DownloadOutlined />
                {{ item.format === 'sdf' ? 'SDF' : 'PDB' }}
              </a-button>
              <a-button
                size="small"
                @click="handleExport(item.id, 'cif')"
              >
                <DownloadOutlined />
                mmCIF
              </a-button>
              <a-button
                v-if="item.ligands.length > 0 && (item.format === 'pdb' || item.format === 'mmcif')"
                size="small"
                @click="handleExportProteinOnly(item)"
              >
                {{ t('viewer.objects.proteinOnly') }}
              </a-button>
              <a-button
                v-if="saveTargetProjectId"
                size="small"
                :loading="savingObjectId === item.id"
                @click="handleSaveToProject(item)"
              >
                {{ t('viewer.objects.saveToProject') }}
              </a-button>
            </div>
          </article>
        </div>
      </section>
    </aside>

    <section class="workbench-stage" :class="`is-bg-${background}`">
      <div class="stage-toolbar">
        <a-button
          v-if="panelCollapsed"
          size="small"
          @click="panelCollapsed = false"
        >
          <MenuUnfoldOutlined />
          {{ t('viewer.expandPanel') }}
        </a-button>
        <a-button size="small" :disabled="objects.length === 0" @click="resetCamera">
          <ReloadOutlined />
          {{ t('viewer.resetCamera') }}
        </a-button>
        <a-button
          size="small"
          :type="spinEnabled ? 'primary' : 'default'"
          @click="toggleSpin"
        >
          {{ t('viewer.spin') }}
        </a-button>
        <a-button size="small" @click="toggleBackground">
          {{ background === 'dark' ? t('viewer.lightBg') : t('viewer.darkBg') }}
        </a-button>
      </div>

      <div ref="canvasHostRef" class="stage-canvas" data-testid="viewer-canvas-host" />

      <div v-if="initializing || busy" class="stage-busy">
        <a-spin />
      </div>

      <a-alert
        v-if="error"
        class="stage-error"
        type="error"
        show-icon
        closable
        :message="error"
        @close="error = null"
      />

      <div v-if="selectedPart" class="stage-selection-bar" data-testid="viewer-selection-bar">
        <div class="stage-selection-bar__info">
          <a-tag :color="selectedPart.isLigand ? 'gold' : 'blue'">
            {{ selectedPart.isLigand ? t('viewer.selection.ligandTag') : t('viewer.selection.residueTag') }}
          </a-tag>
          <strong>{{ selectedPart.objectName }}</strong>
          <span class="sel-meta">
            {{ selectedPart.resName }} ({{ selectedPart.chainId }}:{{ selectedPart.resSeq }} · {{ t('viewer.selection.atomCount', { count: selectedPart.atomCount }) }})
          </span>
          <a-tag v-if="selectedPart.aligned" color="success">
            {{ t('viewer.selection.alignedCoords') }}
          </a-tag>
        </div>
        <div class="stage-selection-bar__actions">
          <a-button size="small" @click="focusSelectedPart">
            <AimOutlined />
            {{ t('viewer.objects.focus') }}
          </a-button>
          <a-button
            v-if="selectedPart.isLigand"
            size="small"
            :type="selectedLigandHasPocket ? 'primary' : 'default'"
            data-testid="viewer-toggle-pocket-btn"
            @click="handleTogglePocketForSelection"
          >
            {{ selectedLigandHasPocket ? t('viewer.selection.hidePocket') : t('viewer.selection.showPocket', { radius: 5 }) }}
          </a-button>
          <a-button
            v-else
            size="small"
            :type="selectedResidueIsPinned ? 'primary' : 'default'"
            data-testid="viewer-toggle-pin-residue-btn"
            @click="handleTogglePinSelectedResidue"
          >
            {{ selectedResidueIsPinned ? t('viewer.selection.unpinResidue') : t('viewer.selection.pinResidue') }}
          </a-button>
          <a-button
            v-if="selectedPart.objectFormat === 'pdb'"
            type="primary"
            size="small"
            data-testid="viewer-export-ligand-pdb-btn"
            @click="handleExportSelectedPart('pdb')"
          >
            <DownloadOutlined />
            {{ selectedPart.isLigand ? t('viewer.selection.exportLigandPdb') : t('viewer.selection.exportResiduePdb') }}
          </a-button>
          <a-button
            size="small"
            data-testid="viewer-export-ligand-cif-btn"
            @click="handleExportSelectedPart('cif')"
          >
            <DownloadOutlined />
            {{ selectedPart.isLigand ? t('viewer.selection.exportLigandCif') : t('viewer.selection.exportResidueCif') }}
          </a-button>
          <a-button
            v-if="saveTargetProjectId && selectedPart.isLigand"
            size="small"
            :loading="savingSelectedLigand"
            @click="handleSaveSelectedLigandToProject"
          >
            {{ t('viewer.selection.saveLigand') }}
          </a-button>
          <a-button size="small" type="text" @click="clearSelection">
            {{ t('viewer.selection.clear') }}
          </a-button>
        </div>
      </div>

      <div v-else-if="hasAnyLigand" class="stage-selection-hint">
        {{ t('viewer.selection.clickHint') }}
      </div>

      <div v-if="!initializing && objects.length === 0" class="stage-empty">
        <h2>{{ t('viewer.empty.title') }}</h2>
        <p>{{ t('viewer.empty.description') }}</p>
        <a-space>
          <a-button type="primary" @click="importModalOpen = true">
            <FolderOpenOutlined />
            {{ t('viewer.importFromProject') }}
          </a-button>
          <a-button @click="triggerLocalFilePicker">
            <UploadOutlined />
            {{ t('viewer.openLocalFile') }}
          </a-button>
        </a-space>
      </div>
    </section>

    <ProjectArtifactImportModal
      v-model:open="importModalOpen"
      :default-project-id="activeProjectId || undefined"
      @import="handleImportedFromProject"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import {
    AimOutlined,
    DeleteOutlined,
    DownloadOutlined,
    EyeInvisibleOutlined,
    EyeOutlined,
    FolderOpenOutlined,
    MenuFoldOutlined,
    MenuUnfoldOutlined,
    ReloadOutlined,
    UploadOutlined,
  } from '@ant-design/icons-vue'
  import {
    buildArtifactVersionDownloadUrl,
    getArtifact,
    uploadProjectArtifact,
  } from '@/api/artifacts'
  import { fetchProtectedFileText } from '@/utils/protected-file-access'
  import { useActiveProject } from '@/composables/useActiveProject'
  import {
    useStructureComparisonViewer,
    type ComparisonStructureObject,
  } from '@/composables/useStructureComparisonViewer'
  import {
    detectStructureFormat,
    isIdentityMatrix,
    PYMOL_COLOR_PRESETS,
    type ComparisonColorMode,
    type ComparisonRepresentation,
  } from '@/domain/viewer/structure-export'
  import ProjectArtifactImportModal, {
    type ImportedProjectStructure,
  } from '@/components/viewer/ProjectArtifactImportModal.vue'

  const { t } = useI18n()
  const route = useRoute()
  const { activeProjectId } = useActiveProject()
  const canvasHostRef = ref<HTMLElement | null>(null)
  const localFileInputRef = ref<HTMLInputElement | null>(null)
  const panelCollapsed = ref(false)
  const importModalOpen = ref(false)
  const canvasInitialized = ref(false)
  const loadedRouteArtifactKey = ref('')
  const referenceId = ref<string | undefined>(undefined)
  const mobileId = ref<string | undefined>(undefined)
  const savingObjectId = ref<string | null>(null)
  const savingSelectedLigand = ref(false)

  const {
    objects,
    initializing,
    busy,
    error,
    spinEnabled,
    background,
    lastAlignment,
    selectedPart,
    init,
    dispose,
    addStructure,
    setObjectVisibility,
    setObjectColor,
    setObjectColorMode,
    setObjectRepresentation,
    setObjectOpacity,
    focusObject,
    removeObject,
    clearAll,
    alignObjects,
    resetObjectAlignment,
    selectPartByResidue,
    selectResidue,
    clearSelection,
    focusSelectedPart,
    showPocketAroundLigand,
    clearPocket,
    setPocketRadius,
    togglePocketLabels,
    togglePinnedResidue,
    exportObject,
    exportObjectAsFile,
    exportSelectedPart,
    exportSelectedPartAsFile,
    exportProteinOnly,
    resetCamera,
    toggleSpin,
    toggleBackground,
  } = useStructureComparisonViewer()

  const hasAnyLigand = computed(() => objects.value.some(item => item.ligands.length > 0))

  const selectedLigandHasPocket = computed(() => {
    const sel = selectedPart.value
    if (!sel || !sel.isLigand) return false
    const item = objects.value.find(o => o.id === sel.objectId)
    return item?.pocketLigand?.key === sel.key
  })

  const selectedResidueIsPinned = computed(() => {
    const sel = selectedPart.value
    if (!sel || sel.isLigand) return false
    const item = objects.value.find(o => o.id === sel.objectId)
    return Boolean(item?.pinnedResidues.some(r => r.key === sel.key))
  })

  const objectSelectOptions = computed(() =>
    objects.value.map(item => ({ value: item.id, label: item.name }))
  )

  const representationOptions = computed(() => [
    { value: 'cartoon', label: t('viewer.representations.cartoon') },
    { value: 'ball-and-stick', label: t('viewer.representations.stick') },
    { value: 'molecular-surface', label: t('viewer.representations.surface') },
  ])

  const colorModeOptions = computed(() => [
    { value: 'uniform', label: t('viewer.colorModes.uniform') },
    { value: 'chain-id', label: t('viewer.colorModes.chain') },
    { value: 'element-symbol', label: t('viewer.colorModes.element') },
  ])

  const canAlign = computed(
    () => Boolean(referenceId.value && mobileId.value && referenceId.value !== mobileId.value)
  )

  const selectedMobileHasAlignment = computed(() => {
    const mobile = objects.value.find(item => item.id === mobileId.value)
    return Boolean(
      mobile &&
        (mobile.rmsd !== null ||
          (mobile.transformMatrix && !isIdentityMatrix(mobile.transformMatrix)))
    )
  })

  const saveTargetProjectId = computed(() => activeProjectId.value || '')

  watch(objects, (list) => {
    const ids = new Set(list.map(item => item.id))
    if (referenceId.value && !ids.has(referenceId.value)) {
      referenceId.value = list[0]?.id
    } else if (!referenceId.value && list[0]) {
      referenceId.value = list[0].id
    }
    if (mobileId.value && !ids.has(mobileId.value)) {
      mobileId.value = list.find(item => item.id !== referenceId.value)?.id
    } else if (!mobileId.value && list.length >= 2) {
      mobileId.value = list.find(item => item.id !== referenceId.value)?.id
    }
  })

  function triggerLocalFilePicker(): void {
    localFileInputRef.value?.click()
  }

  async function handleLocalFilesSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ''
    for (const file of files) {
      const format = detectStructureFormat(file.name)
      if (format === 'other') {
        message.warning(t('viewer.unsupportedFormat', { name: file.name }))
        continue
      }
      try {
        const rawText = await file.text()
        await addStructure({
          name: file.name.replace(/\.(pdb|ent|cif|mmcif|sdf|sd|mol2)$/i, ''),
          filename: file.name,
          rawText,
          format,
          sourceLabel: t('viewer.localSource'),
        })
      } catch (cause) {
        message.error(cause instanceof Error ? cause.message : String(cause))
      }
    }
  }

  async function handleImportedFromProject(items: ImportedProjectStructure[]): Promise<void> {
    for (const item of items) {
      try {
        await addStructure(item)
      } catch (cause) {
        message.error(cause instanceof Error ? cause.message : String(cause))
      }
    }
    if (items.length > 0) {
      message.success(t('viewer.importedCount', { count: items.length }))
    }
  }

  function onCustomColorInput(id: string, event: Event): void {
    const value = (event.target as HTMLInputElement)?.value
    if (value) void setObjectColor(id, value)
  }

  async function handleAlign(): Promise<void> {
    if (!referenceId.value || !mobileId.value) return
    try {
      const result = await alignObjects(referenceId.value, mobileId.value)
      message.success(t('viewer.align.success', {
        rmsd: result.rmsd.toFixed(2),
        aligned: result.alignedAtoms,
        total: result.totalAtoms,
      }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function handleResetAlignment(id: string): Promise<void> {
    await resetObjectAlignment(id)
    message.info(t('viewer.align.resetDone'))
  }

  async function handleExport(id: string, format: 'pdb' | 'cif'): Promise<void> {
    try {
      const filename = await exportObject(id, format)
      message.success(t('viewer.objects.exported', { filename }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function handleExportSelectedPart(format: 'pdb' | 'cif'): Promise<void> {
    try {
      const filename = await exportSelectedPart(format)
      message.success(t('viewer.objects.exported', { filename }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function handleTogglePocketForSelection(): Promise<void> {
    const sel = selectedPart.value
    if (!sel || !sel.isLigand) return
    const item = objects.value.find(o => o.id === sel.objectId)
    if (!item) return
    if (item.pocketLigand?.key === sel.key) {
      await clearPocket(item.id)
      return
    }
    const ligand = item.ligands.find(l => l.key === sel.key) ?? {
      key: sel.key,
      resName: sel.resName,
      chainId: sel.chainId,
      resSeq: sel.resSeq,
      insCode: sel.insCode,
      atomCount: sel.atomCount,
      isBuffer: sel.isBuffer,
    }
    await showPocketAroundLigand(item.id, ligand, 5)
  }

  async function handleTogglePinSelectedResidue(): Promise<void> {
    const sel = selectedPart.value
    if (!sel || sel.isLigand) return
    await togglePinnedResidue(sel.objectId, {
      key: sel.key,
      resName: sel.resName,
      chainId: sel.chainId,
      resSeq: sel.resSeq,
      insCode: sel.insCode,
    })
  }

  async function handleExportProteinOnly(item: ComparisonStructureObject): Promise<void> {
    try {
      const format: 'pdb' | 'cif' = item.format === 'mmcif' ? 'cif' : 'pdb'
      const filename = await exportProteinOnly(item.id, format)
      message.success(t('viewer.objects.exported', { filename }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function handleSaveSelectedLigandToProject(): Promise<void> {
    const sel = selectedPart.value
    if (!sel) return
    const item = objects.value.find(o => o.id === sel.objectId)
    const projectId = item?.projectId || saveTargetProjectId.value
    if (!projectId) return
    savingSelectedLigand.value = true
    try {
      const preferredFormat: 'pdb' | 'cif' = sel.objectFormat === 'mmcif' ? 'cif' : 'pdb'
      const file = exportSelectedPartAsFile(preferredFormat)
      await uploadProjectArtifact(projectId, {
        file,
        artifact_type: 'ligand_structure',
        semantic_type: 'ligand_structure',
        standard_type: 'ligand_structure',
        standard_version: 1,
        description: `从 ${sel.objectName} 提取配体 ${sel.resName} (${sel.chainId}:${sel.resSeq})${sel.aligned ? ' · 已叠合坐标' : ''}`,
        standardize: false,
      })
      message.success(t('viewer.objects.savedToProject', { filename: file.name }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      savingSelectedLigand.value = false
    }
  }

  async function handleSaveToProject(item: ComparisonStructureObject): Promise<void> {
    const projectId = item.projectId || saveTargetProjectId.value
    if (!projectId) return
    savingObjectId.value = item.id
    try {
      const preferredFormat: 'pdb' | 'cif' = item.format === 'mmcif' ? 'cif' : 'pdb'
      const file = exportObjectAsFile(item.id, preferredFormat)
      const artifactType = item.format === 'sdf' || item.format === 'mol2' ? 'ligand_structure' : 'protein_structure'
      await uploadProjectArtifact(projectId, {
        file,
        artifact_type: artifactType,
        semantic_type: artifactType,
        standard_type: artifactType,
        standard_version: 1,
        description: item.rmsd !== null ? `三维结构叠合导出 (RMSD ${item.rmsd.toFixed(2)} Å)` : '三维结构分析导出',
        standardize: false,
      })
      message.success(t('viewer.objects.savedToProject', { filename: file.name }))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      savingObjectId.value = null
    }
  }

  function readSingleQuery(value: unknown): string {
    if (Array.isArray(value)) {
      return typeof value[0] === 'string' ? value[0].trim() : ''
    }
    return typeof value === 'string' ? value.trim() : ''
  }

  async function loadArtifactFromRouteQuery(): Promise<void> {
    const artifactId = readSingleQuery(route.query.artifact_id)
    if (!artifactId) return
    const requestedVersionId = readSingleQuery(route.query.version_id)
    const queryKey = `${artifactId}:${requestedVersionId}`
    if (loadedRouteArtifactKey.value === queryKey) return
    loadedRouteArtifactKey.value = queryKey

    try {
      const response = await getArtifact(artifactId)
      const artifact = response.data
      const matchedVersion =
        (requestedVersionId
          ? artifact.versions?.find(v => v.id === requestedVersionId)
          : undefined) ??
        (requestedVersionId && artifact.latest_version?.id === requestedVersionId
          ? artifact.latest_version
          : undefined) ??
        artifact.latest_version
      const versionId = requestedVersionId || matchedVersion?.id || ''
      const filename = matchedVersion?.filename || artifact.name || ''
      if (!versionId || !filename) {
        message.warning(t('viewer.importModal.empty'))
        return
      }
      const format = detectStructureFormat(filename)
      if (format === 'other') {
        message.warning(t('viewer.unsupportedFormat', { name: filename }))
        return
      }
      const downloadUrl = buildArtifactVersionDownloadUrl(artifact.id, versionId)
      const rawText = await fetchProtectedFileText(downloadUrl)
      if (!rawText.trim()) {
        message.warning(t('viewer.importModal.emptyFileSkipped', { name: filename }))
        return
      }
      const versionNum = matchedVersion?.version
      await addStructure({
        name: artifact.name || filename.replace(/\.(pdb|ent|cif|mmcif|sdf|sd|mol2)$/i, ''),
        filename,
        rawText,
        format,
        sourceLabel: versionNum ? `v${versionNum}` : t('viewer.importFromProject'),
        artifactId: artifact.id,
        versionId,
        projectId:
          artifact.project_id ||
          readSingleQuery(route.query.project_id) ||
          activeProjectId.value ||
          '',
      })
      message.success(t('viewer.importedCount', { count: 1 }))
    } catch (cause) {
      loadedRouteArtifactKey.value = ''
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  watch(
    () => [route.query.artifact_id, route.query.version_id],
    () => {
      if (canvasInitialized.value) {
        void loadArtifactFromRouteQuery()
      }
    }
  )

  onMounted(async () => {
    if (canvasHostRef.value) {
      await init(canvasHostRef.value)
    }
    canvasInitialized.value = true
    await loadArtifactFromRouteQuery()
  })

  onBeforeUnmount(() => {
    dispose()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .structure-workbench {
    display: grid;
    grid-template-columns: 340px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    // 预留 AppShell 顶部下载托盘栏高度（10px + 32px），避免画布与底部浮条被顶出视口。
    height: calc(100vh - 42px);
    min-height: 600px;
    overflow: hidden;
    background: @bg-body;

    &.is-panel-collapsed {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .workbench-panel {
    display: flex;
    flex-direction: column;
    gap: @spacing-sm;
    padding: @spacing-md;
    background: @bg-surface;
    border-right: 1px solid @border-color;
    min-height: 0;
    overflow-y: auto;
  }

  .workbench-panel__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-sm;

    h1 {
      margin: 2px 0 0;
      font-size: @font-size-lg;
      font-weight: @font-weight-semibold;
      color: @text-primary;
    }
  }

  .panel-kicker {
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
    color: @text-tertiary;
    text-transform: uppercase;
  }

  .workbench-import-actions {
    display: grid;
    gap: @spacing-xs;
  }

  .hidden-file-input {
    display: none;
  }

  .workbench-card {
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .workbench-card__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: @spacing-xs;
  }

  .section-label {
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
    color: @text-secondary;
  }

  .align-controls {
    display: grid;
    gap: @spacing-xs;
  }

  .align-actions {
    display: flex;
    gap: @spacing-xs;
  }

  .align-hint {
    margin: 0;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .workbench-objects {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .objects-empty {
    margin-top: @spacing-lg;
  }

  .object-list {
    display: grid;
    gap: @spacing-sm;
  }

  .object-card {
    padding: @spacing-sm;
    border: 1px solid @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
    display: grid;
    gap: @spacing-xs;

    &.is-hidden {
      opacity: 0.6;
    }
  }

  .object-card__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: @spacing-xs;
  }

  .object-card__title {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    min-width: 0;
    flex: 1;
  }

  .color-swatch-input {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid @border-color;
    border-radius: 50%;
    cursor: pointer;
    flex-shrink: 0;
    background: transparent;
  }

  .object-card__meta {
    min-width: 0;
    display: grid;

    strong {
      font-size: @font-size-sm;
      color: @text-primary;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    span {
      font-size: @font-size-xs;
      color: @text-tertiary;
    }
  }

  .object-card__actions {
    display: flex;
    flex-shrink: 0;
  }

  .object-card__swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preset-dot {
    width: 16px;
    height: 16px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid transparent;
    cursor: pointer;

    &.is-active {
      border-color: @text-primary;
      box-shadow: 0 0 0 1px @bg-surface;
    }
  }

  .object-card__controls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: @spacing-xs;
  }

  .object-card__opacity {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: @spacing-sm;
    font-size: @font-size-xs;
    color: @text-secondary;
  }

  .object-card__aligned {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .object-card__exports {
    display: flex;
    flex-wrap: wrap;
    gap: @spacing-xs;
    padding-top: @spacing-xs;
    border-top: 1px dashed @border-color;
  }

  .workbench-stage {
    position: relative;
    min-width: 0;
    min-height: 0;
    background: #0b1a2e;
    overflow: hidden;

    &:not(.is-bg-white) .stage-toolbar :deep(.ant-btn) {
      color: #e2e8f0;
      background: rgba(15, 23, 42, 0.72);
      border-color: rgba(148, 163, 184, 0.35);

      &:hover:not(:disabled) {
        color: #ffffff;
        background: rgba(30, 41, 59, 0.9);
        border-color: rgba(148, 163, 184, 0.65);
      }

      &:disabled {
        color: rgba(226, 232, 240, 0.45);
        background: rgba(15, 23, 42, 0.45);
        border-color: rgba(148, 163, 184, 0.2);
      }

      &.ant-btn-primary {
        color: #ffffff;
        background: @primary-color;
        border-color: @primary-color;
      }
    }

    &.is-bg-white {
      background: #ffffff;

      .stage-empty {
        color: #1f2937;
      }
    }
  }

  .stage-canvas {
    position: absolute;
    inset: 0;

    // 隐藏 Mol* 默认右上角浮动图标栏，避免与工作台工具栏重叠。
    :deep(.msp-viewport-controls) {
      display: none !important;
    }
  }

  .stage-toolbar {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 10;
    display: flex;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .object-card__ligands {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-bottom: @spacing-xs;
    padding: 5px 6px;
    border-radius: 6px;
    background: var(--color-bg-subtle, rgba(148, 163, 184, 0.08));

    .ligands-label {
      font-size: 11px;
      color: var(--color-text-secondary);
      margin-right: 2px;
    }

    .ligand-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      font-size: 11px;
      font-weight: 600;
      border-radius: 999px;
      border: 1px solid rgba(250, 173, 20, 0.55);
      background: rgba(250, 173, 20, 0.14);
      color: var(--color-text-primary);
      cursor: pointer;
      transition: all 0.15s ease;

      small {
        font-weight: 400;
        opacity: 0.72;
      }

      &.is-buffer {
        border-color: var(--color-border);
        background: transparent;
        font-weight: 500;
        opacity: 0.72;
      }

      &.is-active,
      &:hover {
        border-color: #faad14;
        background: rgba(250, 173, 20, 0.28);
        opacity: 1;
      }
    }
  }

  .object-card__pocket {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-bottom: @spacing-xs;
    padding: 6px;
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.08);
    border: 1px solid rgba(56, 189, 248, 0.25);

    .ligands-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-secondary);
    }

    .pocket-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      flex-wrap: wrap;
    }

    .pocket-actions {
      display: inline-flex;
      gap: 3px;
      align-items: center;
    }

    .pocket-mini-btn {
      padding: 1px 5px;
      font-size: 10px;
      line-height: 1.4;
      border-radius: 4px;
      border: 1px solid var(--color-border);
      background: transparent;
      color: var(--color-text-secondary);
      cursor: pointer;

      &.is-active,
      &:hover {
        border-color: #0284c7;
        color: #0284c7;
        background: rgba(14, 165, 233, 0.14);
      }

      &.is-danger:hover {
        border-color: #ef4444;
        color: #ef4444;
        background: rgba(239, 68, 68, 0.12);
      }
    }

    .pocket-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      max-height: 86px;
      overflow-y: auto;
    }

    .residue-chip {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      font-size: 11px;
      border-radius: 4px;
      border: 1px solid rgba(148, 163, 184, 0.4);
      background: var(--color-bg-card, #fff);
      color: var(--color-text-primary);
      cursor: pointer;

      small {
        font-size: 10px;
        opacity: 0.68;
      }

      &.is-active,
      &:hover {
        border-color: #0284c7;
        background: rgba(14, 165, 233, 0.16);
      }

      &.is-pinned {
        border-color: rgba(16, 185, 129, 0.5);
        background: rgba(16, 185, 129, 0.12);
      }

      .chip-close {
        margin-left: 2px;
        opacity: 0.65;

        &:hover {
          opacity: 1;
          color: #ef4444;
        }
      }
    }
  }

  .stage-selection-bar {
    position: absolute;
    left: 50%;
    bottom: 16px;
    transform: translateX(-50%);
    z-index: 14;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: max-content;
    max-width: calc(100% - 24px);
    padding: 8px 14px;
    border-radius: @border-radius-md;
    background: rgba(15, 23, 42, 0.92);
    border: 1px solid rgba(250, 173, 20, 0.5);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(8px);
    color: #f1f5f9;

    &__info,
    &__actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      flex-wrap: nowrap;
      white-space: nowrap;
    }

    strong {
      color: #f8fafc;
      font-size: @font-size-xs;
    }

    .sel-meta {
      font-size: @font-size-xs;
      color: #cbd5e1;
    }

    :deep(.ant-btn-text) {
      color: #cbd5e1;

      &:hover {
        color: #ffffff;
      }
    }
  }

  .stage-selection-hint {
    position: absolute;
    left: 50%;
    bottom: 14px;
    transform: translateX(-50%);
    z-index: 8;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 12px;
    color: rgba(226, 232, 240, 0.82);
    background: rgba(15, 23, 42, 0.62);
    border: 1px solid rgba(148, 163, 184, 0.25);
    pointer-events: none;
    white-space: nowrap;
  }

  .stage-busy {
    position: absolute;
    inset: 0;
    z-index: 15;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(11, 26, 46, 0.35);
    pointer-events: none;
  }

  .stage-error {
    position: absolute;
    bottom: 16px;
    left: 16px;
    right: 16px;
    z-index: 20;
  }

  .stage-empty {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: @spacing-sm;
    color: #e2e8f0;
    text-align: center;
    padding: @spacing-xl;
    pointer-events: none;

    h2 {
      margin: 0;
      color: inherit;
      font-size: @font-size-xl;
    }

    p {
      margin: 0 0 @spacing-sm;
      opacity: 0.78;
      max-width: 440px;
    }

    :deep(.ant-space) {
      pointer-events: auto;
    }
  }
</style>
