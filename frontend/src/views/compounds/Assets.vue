<template>
  <main class="compounds-assets-page">
    <router-link :to="`/projects/${projectId}`" class="back-link">
      {{ t('compounds.backToProject') }}
    </router-link>
    <ProjectWorkspaceNav :project-id="projectId" />
    <ProjectViewSwitcher :items="dataViewTabs" active="assets" />

    <AppPageHeader
      :title="t('compounds.dataSpaceTitle')"
      :subtitle="t('compounds.dataSpaceSubtitle')"
    >
      <template #actions>
        <a-space>
          <a-button
            v-if="canWrite && (artifacts.length > 0 || targetStructures.length > 0 || targetPockets.length > 0)"
            type="primary"
            data-testid="assets-upload-artifact-open"
            @click="openArtifactUpload"
          >
            {{ t('compounds.dataSpaceUpload') }}
          </a-button>
          <a-button
            :loading="loading"
            data-testid="assets-refresh"
            @click="loadAll"
          >
            {{ t('compounds.actions.refresh') }}
          </a-button>
        </a-space>
      </template>
    </AppPageHeader>

    <a-alert
      v-if="lastStandardization"
      class="assets-alert"
      show-icon
      closable
      :type="standardizationAlertType"
      :message="standardizationMessage"
      data-testid="assets-standardization-summary"
      @close="lastStandardization = null"
    >
      <template #description>
        <div>{{ t('compounds.dataSpaceStandardizationHint') }}</div>
        <ul v-if="standardizationWarnings.length" class="standardization-warnings">
          <li v-for="warning in standardizationWarnings" :key="warning">{{ warning }}</li>
        </ul>
      </template>
    </a-alert>

    <a-alert
      v-if="targetLibraryError"
      class="assets-alert"
      type="warning"
      show-icon
      :message="t('compounds.dataSpaceTargetLibraryLoadFailed')"
      data-testid="assets-target-library-error"
    >
      <template #action>
        <a-button size="small" @click="loadTargetLibrary(projectId)">
          {{ t('common.listStates.retry') }}
        </a-button>
      </template>
    </a-alert>

    <AppInlineError
      v-if="loadError"
      class="assets-alert"
      data-testid="assets-error"
      :title="t('compounds.errors.loadAssets')"
      :description="t('common.listStates.errorDescription')"
    >
      <a-button size="small" @click="loadAll">{{ t('common.listStates.retry') }}</a-button>
    </AppInlineError>

    <a-alert
      v-if="roleLoaded && roleError"
      class="assets-alert"
      type="warning"
      show-icon
      data-testid="assets-role-error"
      :message="t('tools.access.projectUnknown')"
    >
      <template #action>
        <a-button size="small" @click="loadAll">{{ t('common.listStates.retry') }}</a-button>
      </template>
    </a-alert>

    <a-alert
      v-else-if="roleLoaded && !canWrite"
      class="assets-alert"
      type="info"
      show-icon
      data-testid="assets-readonly-hint"
      :message="t('compounds.dataSpaceReadOnlyHint')"
    />

    <SkeletonList v-if="loading && artifacts.length === 0 && targetStructures.length === 0" :count="5" />

    <AppEmptyState
      v-else-if="!loadError && artifacts.length === 0 && targetStructures.length === 0 && targetPockets.length === 0"
      :title="t('compounds.dataSpaceEmpty')"
      :description="t('compounds.dataSpaceEmptyHint')"
    >
      <a-button
        v-if="canWrite"
        type="primary"
        data-testid="assets-empty-upload"
        @click="openArtifactUpload"
      >
        {{ t('compounds.dataSpaceUpload') }}
      </a-button>
    </AppEmptyState>

    <section v-else class="assets-space-section" data-testid="assets-space-section">
      <!-- 五大业务分类 Tab（视图聚合靶点库与版本化产物，不制造重复库表行） -->
      <a-tabs
        v-model:activeKey="activeCategory"
        class="assets-category-tabs"
        data-testid="assets-category-tabs"
      >
        <a-tab-pane key="all" :tab="`${t('compounds.dataSpaceTabAll')} (${artifacts.length})`" />
        <a-tab-pane
          key="protein"
          :tab="`${t('compounds.dataSpaceTabProtein')} (${categoryCounts.protein})`"
        />
        <a-tab-pane
          key="pocket"
          :tab="`${t('compounds.dataSpaceTabPocket')} (${categoryCounts.pocket})`"
        />
        <a-tab-pane
          key="small_molecule"
          :tab="`${t('compounds.dataSpaceTabSmallMolecule')} (${categoryCounts.small_molecule})`"
        />
        <a-tab-pane
          key="peptide"
          :tab="`${t('compounds.dataSpaceTabPeptide')} (${categoryCounts.peptide})`"
        />
        <a-tab-pane
          key="simulation"
          :tab="`${t('compounds.dataSpaceTabSimulation')} (${categoryCounts.simulation})`"
        />
      </a-tabs>

      <!-- 靶点库聚合区：蛋白与结构 -->
      <section
        v-if="activeCategory === 'protein' && targetStructures.length > 0"
        class="assets-domain-block"
        data-testid="assets-target-structures"
      >
        <h3 class="assets-domain-title">
          {{ t('compounds.dataSpaceTargetStructuresTitle') }}
          <a-tag>{{ targetStructures.length }}</a-tag>
        </h3>
        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="structureColumns"
          :data-source="targetStructures"
          :pagination="false"
          row-key="id"
          size="small"
          data-testid="assets-structure-table"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              {{ record.displayName }}
            </template>
            <template v-else-if="column.key === 'source'">
              <a-space size="small">
                <a-tag color="blue">{{ structureSourceLabel(record.structure.source_type) }}</a-tag>
                <a-tag v-if="record.structure.prepared_file_id" color="green">
                  {{ t('compounds.dataSpacePreparedTag') }}
                </a-tag>
              </a-space>
            </template>
            <template v-else-if="column.key === 'target'">
              {{ record.targetName }} / {{ record.proteinName }}
            </template>
            <template v-else-if="column.key === 'summary'">
              <span v-if="typeof record.structure.plddt_mean === 'number'">
                pLDDT {{ record.structure.plddt_mean.toFixed(1) }}
              </span>
              <span v-else>-</span>
            </template>
            <template v-else-if="column.key === 'filename'">
              <span class="mono">{{ record.structure.filename || '-' }}</span>
            </template>
            <template v-else-if="column.key === 'created_at'">
              {{ formatDateTimeOrDash(record.structure.created_at) }}
            </template>
            <template v-else-if="column.key === 'actions'">
              <a-space>
                <router-link :to="`/structures/${encodeURIComponent(record.id)}`">
                  {{ t('compounds.dataSpaceViewStructure') }}
                </router-link>
                <a-button
                  v-if="canWrite"
                  type="link"
                  size="small"
                  data-testid="assets-rename-structure-btn"
                  @click="openStructureRename(record)"
                >
                  {{ t('compounds.dataSpaceRename') }}
                </a-button>
              </a-space>
            </template>
          </template>
        </a-table>
      </section>

      <!-- 靶点库聚合区：结合口袋 -->
      <section
        v-if="activeCategory === 'pocket' && targetPockets.length > 0"
        class="assets-domain-block"
        data-testid="assets-target-pockets"
      >
        <h3 class="assets-domain-title">
          {{ t('compounds.dataSpaceTargetPocketsTitle') }}
          <a-tag>{{ targetPockets.length }}</a-tag>
        </h3>
        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="pocketColumns"
          :data-source="targetPockets"
          :pagination="false"
          row-key="id"
          size="small"
          data-testid="assets-pocket-table"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              {{ t('compounds.dataSpacePocketRank', { rank: record.pocket.rank ?? '-' }) }}
            </template>
            <template v-else-if="column.key === 'structure'">
              {{ record.structureLabel }}
            </template>
            <template v-else-if="column.key === 'summary'">
              <a-space size="small">
                <span v-if="typeof record.pocket.score === 'number'">
                  {{ record.pocket.score.toFixed(3) }}
                </span>
                <span v-if="typeof record.pocket.residue_count === 'number'">
                  {{ t('compounds.dataSpaceResidueCount', { count: record.pocket.residue_count }) }}
                </span>
              </a-space>
            </template>
            <template v-else-if="column.key === 'coords'">
              <span class="mono">{{ formatPocketCoords(record.pocket) }}</span>
            </template>
            <template v-else-if="column.key === 'actions'">
              <router-link :to="`/structures/${encodeURIComponent(record.structureId)}`">
                {{ t('compounds.dataSpaceViewStructure') }}
              </router-link>
            </template>
          </template>
        </a-table>
      </section>

      <!-- 项目产物区（按每次工具调用分组成目录，避免成千上万个单分子平铺） -->
      <div v-if="activeCategory === 'all'" class="assets-toolbar">
        <a-space wrap>
          <a-select
            v-model:value="artifactTypeFilter"
            style="width: 200px"
            allow-clear
            :placeholder="t('compounds.dataSpaceFilterPlaceholder')"
            :options="artifactFilterOptions"
          />
          <span class="assets-space-hint">
            {{ t('compounds.dataSpaceHint') }}
          </span>
        </a-space>
      </div>
      <h3
        v-else-if="artifactGroups.length > 0 && (activeCategory === 'protein' || activeCategory === 'pocket')"
        class="assets-domain-title"
      >
        {{ t('compounds.dataSpaceArtifactSectionTitle') }}
        <a-tag>{{ filteredArtifacts.length }}</a-tag>
      </h3>

      <a-spin :spinning="loading">
        <a-empty
          v-if="artifactGroups.length === 0 && !(activeCategory === 'protein' && targetStructures.length > 0) && !(activeCategory === 'pocket' && targetPockets.length > 0)"
          :description="t('compounds.dataSpaceEmptyHint')"
        />
        <a-collapse
          v-else-if="artifactGroups.length > 0"
          v-model:activeKey="expandedGroupKeys"
          class="artifact-folder-list"
          data-testid="assets-artifact-folders"
        >
          <a-collapse-panel v-for="group in artifactGroups" :key="group.key">
            <template #header>
              <div class="artifact-folder-head">
                <span class="artifact-folder-title">{{ group.title }}</span>
                <a-tag v-if="group.kind === 'tool' && group.sections.length > 1">
                  {{ group.sections.length }} {{ t('compounds.dataSpaceRunUnit') }}
                </a-tag>
                <a-tag>{{ group.totalCount }} {{ t('compounds.dataSpaceArtifactUnit') }}</a-tag>
                <span v-if="group.createdAt" class="artifact-folder-time">
                  {{ formatDateTimeOrDash(group.createdAt) }}
                </span>
              </div>
            </template>
            <template #extra>
              <router-link
                v-if="group.sections.length === 1 && group.sections[0]?.taskId"
                :to="`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(group.sections[0].taskId)}/result`"
                @click.stop
              >
                {{ t('compounds.dataSpaceViewResult') }}
              </router-link>
            </template>

            <!-- 多轮同工具执行：内层按单次运行折叠，默认仅展开最新 1 次 -->
            <a-collapse
              v-if="group.kind === 'tool' && group.sections.length > 1"
              :active-key="expandedRunKeys[group.key] ?? []"
              class="artifact-run-collapse"
              :data-testid="`assets-tool-runs-${group.key}`"
              @update:active-key="(val: unknown) => setExpandedRuns(group.key, val)"
            >
              <a-collapse-panel
                v-for="section in group.sections"
                :key="section.key"
                :data-testid="`assets-subsection-${section.key}`"
              >
                <template #header>
                  <div class="artifact-subsection-meta">
                    <span class="artifact-subsection-title">{{ section.title }}</span>
                    <a-tag>{{ section.items.length }}</a-tag>
                    <span v-if="section.createdAt" class="artifact-folder-time">
                      {{ formatDateTimeOrDash(section.createdAt) }}
                    </span>
                  </div>
                </template>
                <template #extra>
                  <router-link
                    v-if="section.taskId"
                    :to="`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(section.taskId)}/result`"
                    @click.stop
                  >
                    {{ t('compounds.dataSpaceViewResult') }}
                  </router-link>
                </template>

                <a-table
                  :scroll="{ x: 'max-content' }"
                  :columns="artifactColumns"
                  :data-source="section.items"
                  :pagination="false"
                  row-key="rowKey"
                  size="small"
                  data-testid="assets-artifact-table"
                >
                  <template #bodyCell="{ column, record }">
                    <template v-if="column.key === 'artifact_type'">
                      <a-tag color="blue">{{ artifactTypeLabel(record.artifact_type) }}</a-tag>
                    </template>
                    <template v-else-if="column.key === 'filename'">
                      <span class="mono">{{ record.version?.filename || '-' }}</span>
                    </template>
                    <template v-else-if="column.key === 'version'">
                      <span>v{{ record.version?.version ?? 1 }}</span>
                    </template>
                    <template v-else-if="column.key === 'molecule_count'">
                      <a-tag
                        v-if="isEmptyVersion(record.version)"
                        color="warning"
                        data-testid="assets-empty-file-tag"
                      >
                        {{ t('compounds.dataSpaceEmptyFile') }}
                      </a-tag>
                      <a-space v-else size="small" wrap>
                        <a-tag v-if="rowMoleculeCount(record)" color="blue">
                          {{ t('compounds.dataSpaceMoleculeCount', { count: rowMoleculeCount(record) }) }}
                        </a-tag>
                        <a-tag v-if="(record.version?.files?.length ?? 0) > 1">
                          {{ t('compounds.dataSpaceFileCount', { count: record.version.files.length }) }}
                        </a-tag>
                        <span
                          v-if="!rowMoleculeCount(record) && formatByteSize(record.version?.size_bytes)"
                          class="artifact-folder-time"
                        >
                          {{ formatByteSize(record.version?.size_bytes) }}
                        </span>
                        <span
                          v-else-if="!rowMoleculeCount(record) && (record.version?.files?.length ?? 0) <= 1"
                        >
                          -
                        </span>
                      </a-space>
                    </template>
                    <template v-else-if="column.key === 'created_at'">
                      {{ formatDateTimeOrDash(record.created_at) }}
                    </template>
                    <template v-else-if="column.key === 'actions'">
                      <a-space>
                        <a-button
                          v-if="record.version?.id"
                          type="link"
                          size="small"
                          :disabled="isEmptyVersion(record.version)"
                          @click="downloadArtifactVersion(record.artifact, record.version)"
                        >
                          {{ t('common.download') }}
                        </a-button>
                        <a-button
                          v-if="(record.version?.files?.length ?? 0) > 1"
                          type="link"
                          size="small"
                          :data-testid="`assets-files-toggle-${record.rowKey}`"
                          @click="toggleRowFiles(record.rowKey)"
                        >
                          {{
                            expandedFilesRowKeys[record.rowKey]
                              ? t('compounds.dataSpaceHideFiles')
                              : t('compounds.dataSpaceAllFiles', { count: record.version.files.length })
                          }}
                        </a-button>
                        <a-button
                          v-if="canWrite"
                          type="link"
                          size="small"
                          data-testid="assets-rename-artifact-btn"
                          @click="openArtifactRename(record.artifact)"
                        >
                          {{ t('compounds.dataSpaceRename') }}
                        </a-button>
                      </a-space>
                    </template>
                  </template>
                </a-table>

                <template v-for="row in section.items" :key="`files-${row.rowKey}`">
                  <div
                    v-if="(row.version.files?.length ?? 0) > 1 && expandedFilesRowKeys[row.rowKey]"
                    class="artifact-history-list"
                    :data-testid="`assets-files-list-${row.rowKey}`"
                  >
                    <div class="artifact-history-title">
                      {{ row.name }} · {{ t('compounds.dataSpaceFileCount', { count: row.version.files?.length ?? 0 }) }}
                    </div>
                    <div
                      v-for="fileItem in row.version.files"
                      :key="fileItem.id"
                      class="artifact-history-item"
                    >
                      <a-tag>{{ fileItem.role }}</a-tag>
                      <span class="mono">{{ fileItem.filename || fileItem.role }}</span>
                      <span v-if="formatByteSize(fileItem.size_bytes)" class="artifact-folder-time">
                        {{ formatByteSize(fileItem.size_bytes) }}
                      </span>
                      <a-button
                        type="link"
                        size="small"
                        :disabled="fileItem.size_bytes === 0"
                        :data-testid="`assets-file-download-${row.rowKey}-${fileItem.role}`"
                        @click="downloadVersionRoleFile(fileItem)"
                      >
                        {{ t('common.download') }}
                      </a-button>
                    </div>
                  </div>
                </template>
              </a-collapse-panel>
            </a-collapse>

            <!-- 单次工具执行 / 手动上传分类分区 -->
            <template v-else>
              <div
                v-for="section in group.sections"
                :key="section.key"
                class="artifact-subsection"
                :data-testid="`assets-subsection-${section.key}`"
              >
                <div
                  v-if="group.kind === 'manual'"
                  class="artifact-subsection-head"
                >
                  <div class="artifact-subsection-meta">
                    <span class="artifact-subsection-title">{{ section.title }}</span>
                    <a-tag>{{ section.items.length }}</a-tag>
                  </div>
                </div>

                <a-table
                  :scroll="{ x: 'max-content' }"
                  :columns="artifactColumns"
                  :data-source="section.items"
                  :pagination="false"
                  row-key="rowKey"
                  size="small"
                  data-testid="assets-artifact-table"
                >
                  <template #bodyCell="{ column, record }">
                    <template v-if="column.key === 'artifact_type'">
                      <a-tag color="blue">{{ artifactTypeLabel(record.artifact_type) }}</a-tag>
                    </template>
                    <template v-else-if="column.key === 'filename'">
                      <span class="mono">{{ record.version?.filename || '-' }}</span>
                    </template>
                    <template v-else-if="column.key === 'version'">
                      <a-space size="small">
                        <span>v{{ record.version?.version ?? 1 }}</span>
                        <a-button
                          v-if="record.historyVersions.length > 0"
                          type="link"
                          size="small"
                          :data-testid="`assets-history-toggle-${record.artifact.id}`"
                          @click="toggleHistory(record.artifact.id)"
                        >
                          {{
                            expandedHistoryArtifactIds[record.artifact.id]
                              ? t('compounds.dataSpaceHideHistoryVersions')
                              : t('compounds.dataSpaceHistoryVersions', { count: record.historyVersions.length })
                          }}
                        </a-button>
                      </a-space>
                    </template>
                    <template v-else-if="column.key === 'molecule_count'">
                      <a-tag
                        v-if="isEmptyVersion(record.version)"
                        color="warning"
                        data-testid="assets-empty-file-tag"
                      >
                        {{ t('compounds.dataSpaceEmptyFile') }}
                      </a-tag>
                      <a-space v-else size="small" wrap>
                        <a-tag v-if="rowMoleculeCount(record)" color="blue">
                          {{ t('compounds.dataSpaceMoleculeCount', { count: rowMoleculeCount(record) }) }}
                        </a-tag>
                        <a-tag v-if="(record.version?.files?.length ?? 0) > 1">
                          {{ t('compounds.dataSpaceFileCount', { count: record.version.files.length }) }}
                        </a-tag>
                        <span
                          v-if="!rowMoleculeCount(record) && formatByteSize(record.version?.size_bytes)"
                          class="artifact-folder-time"
                        >
                          {{ formatByteSize(record.version?.size_bytes) }}
                        </span>
                        <span
                          v-else-if="!rowMoleculeCount(record) && (record.version?.files?.length ?? 0) <= 1"
                        >
                          -
                        </span>
                      </a-space>
                    </template>
                    <template v-else-if="column.key === 'created_at'">
                      {{ formatDateTimeOrDash(record.created_at) }}
                    </template>
                    <template v-else-if="column.key === 'actions'">
                      <a-space>
                        <a-button
                          v-if="record.version?.id"
                          type="link"
                          size="small"
                          :disabled="isEmptyVersion(record.version)"
                          @click="downloadArtifactVersion(record.artifact, record.version)"
                        >
                          {{ t('common.download') }}
                        </a-button>
                        <a-button
                          v-if="(record.version?.files?.length ?? 0) > 1"
                          type="link"
                          size="small"
                          :data-testid="`assets-files-toggle-${record.rowKey}`"
                          @click="toggleRowFiles(record.rowKey)"
                        >
                          {{
                            expandedFilesRowKeys[record.rowKey]
                              ? t('compounds.dataSpaceHideFiles')
                              : t('compounds.dataSpaceAllFiles', { count: record.version.files.length })
                          }}
                        </a-button>
                        <a-button
                          v-if="canWrite"
                          type="link"
                          size="small"
                          data-testid="assets-rename-artifact-btn"
                          @click="openArtifactRename(record.artifact)"
                        >
                          {{ t('compounds.dataSpaceRename') }}
                        </a-button>
                      </a-space>
                    </template>
                  </template>
                </a-table>

                <template v-for="row in section.items" :key="`files-${row.rowKey}`">
                  <div
                    v-if="(row.version.files?.length ?? 0) > 1 && expandedFilesRowKeys[row.rowKey]"
                    class="artifact-history-list"
                    :data-testid="`assets-files-list-${row.rowKey}`"
                  >
                    <div class="artifact-history-title">
                      {{ row.name }} · {{ t('compounds.dataSpaceFileCount', { count: row.version.files?.length ?? 0 }) }}
                    </div>
                    <div
                      v-for="fileItem in row.version.files"
                      :key="fileItem.id"
                      class="artifact-history-item"
                    >
                      <a-tag>{{ fileItem.role }}</a-tag>
                      <span class="mono">{{ fileItem.filename || fileItem.role }}</span>
                      <span v-if="formatByteSize(fileItem.size_bytes)" class="artifact-folder-time">
                        {{ formatByteSize(fileItem.size_bytes) }}
                      </span>
                      <a-button
                        type="link"
                        size="small"
                        :disabled="fileItem.size_bytes === 0"
                        :data-testid="`assets-file-download-${row.rowKey}-${fileItem.role}`"
                        @click="downloadVersionRoleFile(fileItem)"
                      >
                        {{ t('common.download') }}
                      </a-button>
                    </div>
                  </div>
                </template>

                <template v-for="row in section.items" :key="`hist-${row.artifact.id}`">
                  <div
                    v-if="row.historyVersions.length > 0 && expandedHistoryArtifactIds[row.artifact.id]"
                    class="artifact-history-list"
                    :data-testid="`assets-history-list-${row.artifact.id}`"
                  >
                    <div class="artifact-history-title">
                      {{ row.name }} · {{ t('compounds.dataSpaceHistoryVersions', { count: row.historyVersions.length }) }}
                    </div>
                    <div
                      v-for="ver in row.historyVersions"
                      :key="ver.id"
                      class="artifact-history-item"
                    >
                      <span class="mono">v{{ ver.version }}</span>
                      <span class="mono">{{ ver.filename || '-' }}</span>
                      <span class="artifact-folder-time">{{ formatDateTimeOrDash(ver.created_at) }}</span>
                      <a-button
                        type="link"
                        size="small"
                        :data-testid="`assets-history-download-${row.artifact.id}-${ver.id}`"
                        @click="downloadArtifactVersion(row.artifact, ver)"
                      >
                        {{ t('common.download') }}
                      </a-button>
                    </div>
                  </div>
                </template>
              </div>
            </template>
          </a-collapse-panel>
        </a-collapse>
      </a-spin>
    </section>

    <!-- 上传到项目数据空间 -->
    <a-modal
      v-model:open="artifactUploadVisible"
      :title="t('compounds.dataSpaceUploadTitle')"
      :confirm-loading="artifactUploading"
      :ok-text="t('compounds.dataSpaceUploadSubmit')"
      data-testid="assets-upload-artifact-modal"
      @ok="submitArtifactUpload"
    >
      <a-form layout="vertical">
        <a-form-item :label="t('compounds.dataSpaceUploadFileLabel')" required>
          <input
            type="file"
            accept=".pdb,.cif,.mmcif,.fasta,.fa,.sdf,.sd,.mol,.mol2,.smi,.csv,.tsv,.txt,.json,.zip"
            class="import-file-input"
            data-testid="assets-upload-artifact-input"
            @change="handleArtifactFileChange"
          />
          <div v-if="artifactUploadFile" class="import-file-name">
            {{ artifactUploadFile.name }}
          </div>
          <div class="import-file-hint" data-testid="assets-upload-format-hint">
            {{ uploadFormatHint }}
          </div>
          <div v-if="isUploadFilePdb" class="import-file-hint import-file-hint--warn" data-testid="assets-upload-pdb-hint">
            {{ t('compounds.dataSpaceUploadPdbHint') }}
          </div>
        </a-form-item>
        <a-form-item :label="t('compounds.dataSpaceUploadTypeLabel')" required>
          <a-select v-model:value="artifactUploadType" :options="artifactTypeOptions" data-testid="assets-upload-type-select" />
        </a-form-item>
        <a-form-item :label="t('compounds.dataSpaceUploadNameLabel')">
          <a-input
            v-model:value="artifactUploadName"
            :maxlength="255"
            :placeholder="t('compounds.dataSpaceUploadNamePlaceholder')"
            data-testid="assets-upload-name-input"
          />
        </a-form-item>
        <a-form-item :label="t('compounds.dataSpaceUploadDescLabel')">
          <a-input
            v-model:value="artifactUploadDescription"
            :placeholder="uploadDescPlaceholder"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 重命名产物 / 蛋白结构 -->
    <a-modal
      v-model:open="renameArtifactVisible"
      :title="renameStructureTarget ? t('compounds.dataSpaceRenameStructureTitle') : t('compounds.dataSpaceRenameTitle')"
      :confirm-loading="renameArtifactSaving"
      :ok-text="t('compounds.dataSpaceRenameSubmit')"
      data-testid="assets-rename-artifact-modal"
      @ok="submitArtifactRename"
    >
      <a-form layout="vertical">
        <a-form-item :label="t('compounds.dataSpaceRenameLabel')" required>
          <a-input
            v-model:value="renameArtifactName"
            :maxlength="255"
            :placeholder="t('compounds.dataSpaceRenamePlaceholder')"
            data-testid="assets-rename-name-input"
            @press-enter="submitArtifactRename"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { useI18n } from 'vue-i18n'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import { formatDateTimeOrDash } from '@/domain/common/format'
  import AppEmptyState from '@/components/common/AppEmptyState.vue'
  import AppInlineError from '@/components/common/AppInlineError.vue'
  import ProjectViewSwitcher from '@/components/projects/ProjectViewSwitcher.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import SkeletonList from '@/components/common/SkeletonList.vue'
  import { buildProjectDataViewTabs } from '@/domain/projects'
  import { artifactMoleculeCount } from '@/domain/artifacts/molecule-library'
  import {
    buildArtifactVersionDownloadUrl,
    getAllProjectArtifacts,
    updateArtifact,
    uploadProjectArtifact
  } from '@/api/artifacts'
  import { getTaskList } from '@/api/tasks'
  import { getProjectTargetLibrary, updateStructure } from '@/api/targets'
  import { getProjectOverview } from '@/api/projects'
  import { triggerProtectedFileDownload } from '@/utils/protected-file-access'
  import {
    classifyArtifactCategory,
    groupManualArtifactsByCategory,
    matchesDataSpaceCategory,
    type DataSpaceCategory,
  } from '@/domain/compounds/data-space-categories'
  import { structureOptionLabel, structureSourceLabel } from '@/domain/targets/structure-option'
  import type {
    ArtifactStandardizationSummary,
    ArtifactVersion,
    ArtifactVersionFile,
    AssetArtifactType,
    TypedArtifact
  } from '@/types/artifacts'
  import type { PocketSummary, ProteinStructureDetail } from '@/types/targets'
  import type { Task } from '@/types/models'

  interface TargetStructureRow {
    id: string
    targetName: string
    proteinName: string
    displayName: string
    structure: ProteinStructureDetail
  }

  interface TargetPocketRow {
    id: string
    structureId: string
    structureLabel: string
    pocket: PocketSummary
  }

  const route = useRoute()
  const { t } = useI18n()

  const projectId = computed(() => String(route.params.projectId || ''))
  const dataViewTabs = computed(() => buildProjectDataViewTabs(projectId.value))

  const activeCategory = ref<DataSpaceCategory>('all')
  const artifactTypeFilter = ref<string | undefined>(undefined)
  const loading = ref(false)
  const loadError = ref(false)
  const projectRole = ref('')
  const roleLoaded = ref(false)
  const roleError = ref(false)
  // 只有可写角色才展示上传、重命名等编辑操作；角色未确认时按只读处理。
  const canWrite = computed(() => ['owner', 'admin', 'editor'].includes(projectRole.value))

  const artifacts = ref<TypedArtifact[]>([])
  const targetStructures = ref<TargetStructureRow[]>([])
  const targetPockets = ref<TargetPocketRow[]>([])
  const targetLibraryError = ref(false)
  const taskMap = ref<Record<string, Task>>({})
  const expandedGroupKeys = ref<string[]>([])
  const expandedRunKeys = ref<Record<string, string[]>>({})
  const expandedHistoryArtifactIds = ref<Record<string, boolean>>({})
  const expandedFilesRowKeys = ref<Record<string, boolean>>({})

  const artifactColumns = computed(() => [
    { title: t('common.name'), dataIndex: 'name', key: 'name', width: 220 },
    { title: t('compounds.dataSpaceColType'), key: 'artifact_type', width: 140 },
    { title: t('compounds.dataSpaceColSummary'), key: 'molecule_count', width: 120 },
    { title: t('compounds.dataSpaceColFilename'), key: 'filename', width: 220 },
    { title: t('compounds.dataSpaceColVersion'), key: 'version', width: 80 },
    { title: t('common.createdAt'), key: 'created_at', width: 160 },
    { title: t('common.actions'), key: 'actions', width: 140 }
  ])

  const structureColumns = computed(() => [
    { title: t('common.name'), key: 'name', width: 240 },
    { title: t('compounds.dataSpaceColSource'), key: 'source', width: 160 },
    { title: t('compounds.dataSpaceColTarget'), key: 'target', width: 200 },
    { title: t('compounds.dataSpaceColSummary'), key: 'summary', width: 120 },
    { title: t('compounds.dataSpaceColFilename'), key: 'filename', width: 180 },
    { title: t('common.createdAt'), key: 'created_at', width: 160 },
    { title: t('common.actions'), key: 'actions', width: 140 }
  ])

  const pocketColumns = computed(() => [
    { title: t('common.name'), key: 'name', width: 120 },
    { title: t('compounds.dataSpaceColStructure'), key: 'structure', width: 240 },
    { title: t('compounds.dataSpaceColSummary'), key: 'summary', width: 160 },
    { title: t('compounds.dataSpaceColCoords'), key: 'coords', width: 200 },
    { title: t('common.actions'), key: 'actions', width: 100 }
  ])

  const artifactTypeOptions: Array<{
    value: AssetArtifactType
    label: string
    semantic: string
    standardType?: string
  }> = [
    { value: 'protein_structure', label: '蛋白结构（PDB / CIF）', semantic: 'protein_structure', standardType: 'protein_structure' },
    { value: 'ligand_structure', label: '配体 / 小分子结构（SDF / MOL2）', semantic: 'ligand_structure', standardType: 'ligand_structure' },
    { value: 'binding_pocket', label: '结合口袋（PDB / JSON）', semantic: 'binding_pocket', standardType: 'binding_pocket' },
    { value: 'molecule_table', label: '分子表（CSV / SMI）', semantic: 'molecule_table', standardType: 'molecule_table' },
    { value: 'dataset', label: '通用数据集 / 序列（FASTA / ZIP）', semantic: 'dataset' },
  ]

  const artifactFilterOptions = [
    ...artifactTypeOptions.map(item => ({ value: item.value, label: item.label })),
    { value: 'compound_set', label: '化合物集' },
    { value: 'md_trajectory', label: 'MD 轨迹' },
    { value: 'run_report', label: '运行报告' },
  ]

  const categoryCounts = computed(() => {
    const counts = {
      protein: targetStructures.value.length,
      pocket: targetPockets.value.length,
      small_molecule: 0,
      peptide: 0,
      simulation: 0,
    }
    for (const item of artifacts.value) {
      const cat = classifyArtifactCategory(item)
      if (cat === 'protein') counts.protein += 1
      else if (cat === 'pocket') counts.pocket += 1
      else if (cat === 'small_molecule') counts.small_molecule += 1
      else if (cat === 'peptide') counts.peptide += 1
      else if (cat === 'simulation') counts.simulation += 1
    }
    return counts
  })

  const filteredArtifacts = computed(() => {
    return artifacts.value.filter(item => {
      if (!matchesDataSpaceCategory(item, activeCategory.value)) return false
      if (activeCategory.value === 'all' && artifactTypeFilter.value && item.artifact_type !== artifactTypeFilter.value) {
        return false
      }
      return true
    })
  })

  function formatPocketCoords(pocket: PocketSummary): string {
    const center = pocket.center
    if (
      !center ||
      typeof center.x !== 'number' ||
      typeof center.y !== 'number' ||
      typeof center.z !== 'number'
    ) {
      return '-'
    }
    return `${center.x.toFixed(1)}, ${center.y.toFixed(1)}, ${center.z.toFixed(1)}`
  }

  interface ArtifactDisplayRow {
    rowKey: string
    artifact: TypedArtifact
    version: ArtifactVersion
    name: string
    artifact_type: string
    created_at: string
    historyVersions: ArtifactVersion[]
  }

  interface ArtifactSection {
    key: string
    taskId: string | null
    title: string
    createdAt: string
    items: ArtifactDisplayRow[]
  }

  interface ArtifactFolderGroup {
    key: string
    kind: 'manual' | 'tool'
    title: string
    createdAt: string
    totalCount: number
    sections: ArtifactSection[]
  }

  const categoryLabelKey: Record<Exclude<DataSpaceCategory, 'all'>, string> = {
    protein: 'compounds.dataSpaceTabProtein',
    pocket: 'compounds.dataSpaceTabPocket',
    small_molecule: 'compounds.dataSpaceTabSmallMolecule',
    peptide: 'compounds.dataSpaceTabPeptide',
    simulation: 'compounds.dataSpaceTabSimulation',
  }

  function resolveUsableVersions(artifact: TypedArtifact): ArtifactVersion[] {
    const now = Date.now()
    const rawList = Array.isArray(artifact.versions) && artifact.versions.length > 0
      ? artifact.versions
      : (artifact.latest_version ? [artifact.latest_version] : [])
    const usable = rawList.filter(ver => {
      if (!ver || ver.status !== 'available') return false
      if (ver.expires_at && new Date(ver.expires_at).getTime() <= now) return false
      return true
    })
    // 当所有版本均不可用/已过期时仍回退展示 latest_version（与改动前行为一致）
    const candidates = usable.length > 0
      ? usable
      : (artifact.latest_version ? [artifact.latest_version] : [])
    const seen = new Set<string>()
    return candidates.filter(ver => {
      if (!ver?.id || seen.has(ver.id)) return false
      seen.add(ver.id)
      return true
    })
  }

  function buildDisplayRow(
    artifact: TypedArtifact,
    version: ArtifactVersion,
    historyVersions: ArtifactVersion[] = []
  ): ArtifactDisplayRow {
    return {
      rowKey: `${artifact.id}:${version.id}`,
      artifact,
      version,
      name: artifact.name,
      artifact_type: artifact.artifact_type,
      created_at: version.created_at || artifact.created_at,
      historyVersions,
    }
  }

  const artifactGroups = computed<ArtifactFolderGroup[]>(() => {
    const manualByCategory = new Map<Exclude<DataSpaceCategory, 'all'>, ArtifactDisplayRow[]>()
    const toolMap = new Map<string, { title: string; createdAt: string; runs: Map<string, ArtifactSection> }>()
    let manualTotal = 0
    let latestManual = ''

    for (const item of filteredArtifacts.value) {
      const hasExplicitVersions = Array.isArray(item.versions) && item.versions.length > 0
      const versions = resolveUsableVersions(item)
      const manualVersions: ArtifactVersion[] = []

      for (const ver of versions) {
        const taskId = ver.source_task_id ?? (hasExplicitVersions ? null : item.latest_version?.source_task_id ?? null)
        if (!taskId) {
          manualVersions.push(ver)
          continue
        }
        const task = taskMap.value[taskId]
        const toolLabel = task?.tool?.name || task?.tool_name || task?.name || `#${taskId.slice(0, 8)}`
        const toolKey = `tool:${task?.tool?.id || task?.tool_name || task?.tool?.name || taskId}`
        let toolGroup = toolMap.get(toolKey)
        if (!toolGroup) {
          toolGroup = {
            title: toolLabel,
            createdAt: task?.created_at ?? ver.created_at ?? item.created_at,
            runs: new Map<string, ArtifactSection>(),
          }
          toolMap.set(toolKey, toolGroup)
        }
        const runCreatedAt = task?.created_at ?? ver.created_at ?? item.created_at
        if ((runCreatedAt || '').localeCompare(toolGroup.createdAt || '') > 0) {
          toolGroup.createdAt = runCreatedAt
        }
        let runSection = toolGroup.runs.get(taskId)
        if (!runSection) {
          runSection = {
            key: taskId,
            taskId,
            title: task?.name || toolLabel,
            createdAt: runCreatedAt,
            items: [],
          }
          toolGroup.runs.set(taskId, runSection)
        }
        runSection.items.push(buildDisplayRow(item, ver))
      }

      if (manualVersions.length > 0) {
        manualVersions.sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
        const head = manualVersions[0]!
        const history = manualVersions.slice(1)
        const subCat = groupManualArtifactsByCategory([item])[0]?.category ?? 'simulation'
        const list = manualByCategory.get(subCat) ?? []
        list.push(buildDisplayRow(item, head, history))
        manualByCategory.set(subCat, list)
        manualTotal += 1
        const ts = head.created_at || item.created_at || ''
        if (ts > latestManual) latestManual = ts
      }
    }

    const result: ArtifactFolderGroup[] = []
    if (manualTotal > 0) {
      const categoryOrder: Array<Exclude<DataSpaceCategory, 'all'>> = [
        'protein',
        'pocket',
        'small_molecule',
        'peptide',
        'simulation',
      ]
      const sections: ArtifactSection[] = categoryOrder
        .filter(cat => (manualByCategory.get(cat)?.length ?? 0) > 0)
        .map(cat => ({
          key: `manual-${cat}`,
          taskId: null,
          title: t(categoryLabelKey[cat]),
          createdAt: '',
          items: manualByCategory.get(cat)!,
        }))
      result.push({
        key: '__manual__',
        kind: 'manual',
        title: t('compounds.dataSpaceManualGroup'),
        createdAt: latestManual,
        totalCount: manualTotal,
        sections,
      })
    }

    const toolGroups: ArtifactFolderGroup[] = Array.from(toolMap.entries()).map(([key, group]) => {
      const sections = Array.from(group.runs.values()).sort((a, b) =>
        (b.createdAt || '').localeCompare(a.createdAt || '')
      )
      const uniqueArtifactIds = new Set<string>()
      for (const sec of sections) {
        for (const row of sec.items) {
          uniqueArtifactIds.add(row.artifact.id)
        }
      }
      const totalCount = uniqueArtifactIds.size
      return {
        key,
        kind: 'tool',
        title: group.title,
        createdAt: group.createdAt,
        totalCount,
        sections,
      }
    })
    toolGroups.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    return [...result, ...toolGroups]
  })

  function setExpandedRuns(groupKey: string, keys: unknown): void {
    const normalized = Array.isArray(keys)
      ? keys.map(String)
      : (keys != null && String(keys) !== '' ? [String(keys)] : [])
    expandedRunKeys.value = {
      ...expandedRunKeys.value,
      [groupKey]: normalized,
    }
  }

  function toggleHistory(artifactId: string): void {
    expandedHistoryArtifactIds.value = {
      ...expandedHistoryArtifactIds.value,
      [artifactId]: !expandedHistoryArtifactIds.value[artifactId],
    }
  }

  function toggleRowFiles(rowKey: string): void {
    expandedFilesRowKeys.value = {
      ...expandedFilesRowKeys.value,
      [rowKey]: !expandedFilesRowKeys.value[rowKey],
    }
  }

  function isEmptyVersion(version?: ArtifactVersion | null): boolean {
    return typeof version?.size_bytes === 'number' && version.size_bytes === 0
  }

  function formatByteSize(bytes?: number | null): string {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
    if (bytes === 0) return '0 B'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }

  function artifactTypeLabel(type: string): string {
    return artifactFilterOptions.find(item => item.value === type)?.label ?? type
  }

  function rowMoleculeCount(row: ArtifactDisplayRow): number {
    return artifactMoleculeCount({ ...row.artifact, latest_version: row.version })
  }

  const artifactUploadVisible = ref(false)
  const artifactUploading = ref(false)
  const artifactUploadFile = ref<File | null>(null)
  const artifactUploadType = ref<AssetArtifactType>('protein_structure')
  const artifactUploadName = ref('')
  const artifactUploadDescription = ref('')
  const lastStandardization = ref<ArtifactStandardizationSummary | null>(null)

  const isUploadFilePdb = computed(() =>
    Boolean(artifactUploadFile.value?.name.toLowerCase().endsWith('.pdb'))
  )

  const uploadFormatHint = computed(() => {
    switch (artifactUploadType.value) {
      case 'protein_structure':
        return t('compounds.dataSpaceUploadFormatHintProtein')
      case 'binding_pocket':
        return t('compounds.dataSpaceUploadFormatHintPocket')
      case 'dataset':
        return t('compounds.dataSpaceUploadFormatHintDataset')
      default:
        return t('compounds.dataSpaceUploadFormatHint')
    }
  })

  const uploadDescPlaceholder = computed(() => {
    switch (artifactUploadType.value) {
      case 'ligand_structure':
        return t('compounds.dataSpaceUploadDescPlaceholderLigand')
      case 'binding_pocket':
        return t('compounds.dataSpaceUploadDescPlaceholderPocket')
      case 'molecule_table':
        return t('compounds.dataSpaceUploadDescPlaceholderTable')
      case 'dataset':
        return t('compounds.dataSpaceUploadDescPlaceholderDataset')
      default:
        return t('compounds.dataSpaceUploadDescPlaceholder')
    }
  })

  function defaultUploadTypeForCategory(category: DataSpaceCategory): AssetArtifactType {
    switch (category) {
      case 'pocket':
        return 'binding_pocket'
      case 'small_molecule':
        return 'ligand_structure'
      case 'peptide':
      case 'simulation':
        return 'dataset'
      default:
        return 'protein_structure'
    }
  }

  const renameArtifactVisible = ref(false)
  const renameArtifactSaving = ref(false)
  const renameArtifactTarget = ref<TypedArtifact | null>(null)
  const renameStructureTarget = ref<TargetStructureRow | null>(null)
  const renameArtifactName = ref('')

  const standardizationAlertType = computed(() => {
    const summary = lastStandardization.value
    if (!summary) return 'info'
    if (summary.status === 'failed') return 'error'
    if (
      summary.status === 'partial' ||
      summary.status === 'skipped' ||
      (summary.skipped_count ?? 0) > 0
    ) {
      return 'warning'
    }
    return 'success'
  })

  const standardizationMessage = computed(() => {
    const summary = lastStandardization.value
    if (!summary) return ''
    if (summary.status === 'failed') {
      return t('compounds.dataSpaceStandardizationFailed', {
        error: summary.error || t('compounds.dataSpaceStandardizationUnknownError')
      })
    }
    if (summary.status === 'skipped') {
      return t('compounds.dataSpaceStandardizationDeferred', {
        error: summary.error || t('compounds.dataSpaceStandardizationUnknownError')
      })
    }
    return t('compounds.dataSpaceStandardizationSummary', {
      valid: summary.output_count ?? 0,
      skipped: summary.skipped_count ?? 0
    })
  })

  const standardizationWarnings = computed(() => lastStandardization.value?.warnings ?? [])

  async function loadTargetLibrary(project: string): Promise<void> {
    targetLibraryError.value = false
    try {
      const response = await getProjectTargetLibrary(project)
      const labelByStructureId = new Map<string, string>()
      targetStructures.value = (response.data.structures ?? []).map(entry => {
        const displayName = structureOptionLabel(entry.structure)
        labelByStructureId.set(entry.structure.id, displayName)
        return {
          id: entry.structure.id,
          targetName: entry.target_name || '-',
          proteinName: entry.protein_name || '-',
          displayName,
          structure: entry.structure,
        }
      })
      targetPockets.value = (response.data.pockets ?? []).map(entry => ({
        id: entry.pocket.id,
        structureId: entry.structure_id,
        structureLabel: labelByStructureId.get(entry.structure_id) ?? entry.structure_id.slice(0, 8),
        pocket: entry.pocket,
      }))
    } catch {
      targetStructures.value = []
      targetPockets.value = []
      targetLibraryError.value = true
    }
  }

  async function loadAll(): Promise<void> {
    if (!projectId.value) return
    loading.value = true
    loadError.value = false
    try {
      const [artifactRes, tasksRes, , projectRes] = await Promise.allSettled([
        getAllProjectArtifacts(projectId.value, { include_versions: true }),
        getTaskList({ project_id: projectId.value, page: 1, page_size: 100 }),
        loadTargetLibrary(projectId.value),
        getProjectOverview(projectId.value),
      ])
      if (artifactRes.status === 'fulfilled') {
        artifacts.value = artifactRes.value.data.items ?? []
      } else {
        loadError.value = true
      }
      if (tasksRes.status === 'fulfilled') {
        const map: Record<string, Task> = {}
        for (const task of tasksRes.value.data.items ?? []) {
          map[task.id] = task
        }
        taskMap.value = map
      }
      if (projectRes.status === 'fulfilled') {
        projectRole.value = projectRes.value.data?.project?.role ?? ''
        roleError.value = false
      } else {
        projectRole.value = ''
        roleError.value = true
      }
      roleLoaded.value = true
      if (expandedGroupKeys.value.length === 0) {
        expandedGroupKeys.value = artifactGroups.value.slice(0, 3).map(group => group.key)
      }
      const nextExpandedRuns: Record<string, string[]> = { ...expandedRunKeys.value }
      for (const group of artifactGroups.value) {
        if (group.kind === 'tool' && group.sections.length > 1 && !(group.key in nextExpandedRuns)) {
          const latestRun = group.sections[0]
          nextExpandedRuns[group.key] = latestRun ? [latestRun.key] : []
        }
      }
      expandedRunKeys.value = nextExpandedRuns
    } catch {
      loadError.value = true
    } finally {
      loading.value = false
    }
  }

  function openArtifactUpload(): void {
    if (!canWrite.value) return
    artifactUploadVisible.value = true
    artifactUploadFile.value = null
    artifactUploadName.value = ''
    artifactUploadDescription.value = ''
    artifactUploadType.value = defaultUploadTypeForCategory(activeCategory.value)
  }

  function handleArtifactFileChange(event: Event): void {
    const target = event.target as HTMLInputElement
    const file = target.files?.[0] ?? null
    artifactUploadFile.value = file
    if (!file) return
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.pdb') || lower.endsWith('.cif') || lower.endsWith('.mmcif')) {
      artifactUploadType.value = 'protein_structure'
    } else if (
      lower.endsWith('.sdf') ||
      lower.endsWith('.sd') ||
      lower.endsWith('.mol') ||
      lower.endsWith('.mol2')
    ) {
      artifactUploadType.value = 'ligand_structure'
    } else if (
      lower.endsWith('.csv') ||
      lower.endsWith('.smi') ||
      lower.endsWith('.tsv') ||
      lower.endsWith('.txt')
    ) {
      artifactUploadType.value = 'molecule_table'
    } else {
      artifactUploadType.value = 'dataset'
    }
  }

  async function submitArtifactUpload(): Promise<void> {
    if (!canWrite.value) return
    if (!artifactUploadFile.value || !projectId.value) {
      message.warning(t('compounds.dataSpaceUploadFileRequired'))
      return
    }
    const option = artifactTypeOptions.find(item => item.value === artifactUploadType.value)
    artifactUploading.value = true
    lastStandardization.value = null
    try {
      const response = await uploadProjectArtifact(projectId.value, {
        file: artifactUploadFile.value,
        artifact_type: artifactUploadType.value,
        semantic_type: option?.semantic ?? artifactUploadType.value,
        ...(option?.standardType
          ? { standard_type: option.standardType, standard_version: 1 }
          : {}),
        description: artifactUploadDescription.value.trim() || undefined,
      })
      const desiredName = artifactUploadName.value.trim()
      if (desiredName && response.data?.id) {
        try {
          await updateArtifact(response.data.id, { name: desiredName })
        } catch {
          message.warning(t('compounds.dataSpaceUploadNameFailed'))
        }
      }
      const summary = response.data?.standardization ?? null
      lastStandardization.value = summary
      message.success(t('compounds.dataSpaceUploadSuccess'))
      if (summary?.status === 'failed') {
        message.warning(
          t('compounds.dataSpaceStandardizationFailed', {
            error: summary.error || t('compounds.dataSpaceStandardizationUnknownError')
          })
        )
      } else if ((summary?.skipped_count ?? 0) > 0) {
        message.warning(
          t('compounds.dataSpaceStandardizationSkipped', {
            count: summary?.skipped_count ?? 0
          })
        )
      }
      artifactUploadVisible.value = false
      await loadAll()
    } catch {
      message.error(t('compounds.dataSpaceUploadFailed'))
    } finally {
      artifactUploading.value = false
    }
  }

  function openArtifactRename(record: TypedArtifact): void {
    if (!canWrite.value) return
    renameStructureTarget.value = null
    renameArtifactTarget.value = record
    renameArtifactName.value = record.name ?? ''
    renameArtifactVisible.value = true
  }

  function openStructureRename(record: TargetStructureRow): void {
    if (!canWrite.value) return
    renameArtifactTarget.value = null
    renameStructureTarget.value = record
    renameArtifactName.value = record.structure.display_name || record.structure.filename || ''
    renameArtifactVisible.value = true
  }

  async function submitArtifactRename(): Promise<void> {
    if (!canWrite.value) return
    const name = renameArtifactName.value.trim()
    if (!name) {
      message.warning(t('compounds.dataSpaceRenameRequired'))
      return
    }
    if (name.length > 255) {
      message.warning(t('compounds.dataSpaceRenameTooLong'))
      return
    }
    if (renameArtifactSaving.value) return
    if (renameStructureTarget.value) {
      const structRow = renameStructureTarget.value
      renameArtifactSaving.value = true
      try {
        const response = await updateStructure(structRow.id, { display_name: name })
        const updatedStructure = response.data ?? { ...structRow.structure, display_name: name }
        const index = targetStructures.value.findIndex(item => item.id === structRow.id)
        if (index >= 0) {
          targetStructures.value.splice(index, 1, {
            ...structRow,
            structure: updatedStructure,
            displayName: structureOptionLabel(updatedStructure),
          })
        }
        // Reload artifacts so synced protein_structure artifact names reflect immediately
        const refreshed = await getAllProjectArtifacts(projectId.value, { include_versions: true }).catch(() => null)
        if (refreshed?.data?.items) artifacts.value = refreshed.data.items
        message.success(t('compounds.dataSpaceRenameStructureSuccess'))
        renameArtifactVisible.value = false
        renameStructureTarget.value = null
      } catch {
        message.error(t('compounds.dataSpaceRenameFailed'))
      } finally {
        renameArtifactSaving.value = false
      }
      return
    }
    const target = renameArtifactTarget.value
    if (!target) return
    renameArtifactSaving.value = true
    try {
      const response = await updateArtifact(target.id, { name })
      const updatedName = response.data?.name ?? name
      const index = artifacts.value.findIndex(item => item.id === target.id)
      if (index >= 0) {
        artifacts.value.splice(index, 1, { ...target, name: updatedName })
      } else {
        target.name = updatedName
      }
      if (target.artifact_type === 'protein_structure') {
        await loadTargetLibrary(projectId.value)
      }
      message.success(t('compounds.dataSpaceRenameSuccess'))
      renameArtifactVisible.value = false
      renameArtifactTarget.value = null
    } catch {
      message.error(t('compounds.dataSpaceRenameFailed'))
    } finally {
      renameArtifactSaving.value = false
    }
  }

  async function downloadArtifactVersion(
    artifact: TypedArtifact,
    version: ArtifactVersion
  ): Promise<void> {
    if (!version?.id || isEmptyVersion(version)) return
    try {
      await triggerProtectedFileDownload({
        url: buildArtifactVersionDownloadUrl(artifact.id, version.id),
        filename: version.filename || artifact.name,
      })
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function downloadVersionRoleFile(fileItem: ArtifactVersionFile): Promise<void> {
    if (!fileItem?.download_url || fileItem.size_bytes === 0) return
    try {
      await triggerProtectedFileDownload({
        url: fileItem.download_url,
        filename: fileItem.filename || fileItem.role,
      })
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    }
  }

  onMounted(() => {
    void loadAll()
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .compounds-assets-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .assets-alert {
    margin-bottom: @spacing-lg;
  }

  .assets-category-tabs {
    margin-bottom: @spacing-md;
  }

  .assets-domain-block {
    margin-bottom: @spacing-lg;
  }

  .assets-domain-title {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    margin: 0 0 @spacing-sm;
    font-size: @font-size-md;
    font-weight: @font-weight-semibold;
  }

  .assets-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-md;
    margin-bottom: @spacing-md;
  }

  .assets-space-hint {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .artifact-subsection + .artifact-subsection {
    margin-top: @spacing-md;
    padding-top: @spacing-sm;
    border-top: 1px dashed @border-color;
  }

  .artifact-subsection-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: @spacing-sm;
    margin-bottom: @spacing-xs;
  }

  .artifact-subsection-meta {
    display: flex;
    align-items: center;
    gap: @spacing-xs;
    flex-wrap: wrap;
  }

  .artifact-subsection-title {
    font-size: @font-size-sm;
    font-weight: @font-weight-semibold;
    color: @text-secondary;
  }

  .artifact-folder-head {
    display: flex;
    align-items: center;
    gap: @spacing-sm;
    flex-wrap: wrap;
  }

  .artifact-folder-title {
    font-weight: @font-weight-semibold;
  }

  .artifact-folder-time {
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .artifact-run-collapse {
    background: transparent;
  }

  .artifact-history-list {
    margin-top: @spacing-xs;
    padding: @spacing-sm @spacing-md;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
    background: @bg-elevated;
  }

  .artifact-history-title {
    margin-bottom: @spacing-xs;
    font-size: @font-size-xs;
    font-weight: @font-weight-semibold;
    color: @text-secondary;
  }

  .artifact-history-item {
    display: flex;
    align-items: center;
    gap: @spacing-md;
    flex-wrap: wrap;
    font-size: @font-size-xs;
    line-height: 1.8;
  }

  .import-file-input {
    display: block;
    width: 100%;
    padding: @spacing-sm;
    color: @text-secondary;
    background: @bg-elevated;
    border: 1px dashed @border-color;
    border-radius: @border-radius-md;
  }

  .import-file-name {
    margin-top: @spacing-xs;
    color: @text-tertiary;
    font-size: @font-size-xs;
  }

  .import-file-hint {
    margin-top: @spacing-xs;
    color: @text-tertiary;
    font-size: @font-size-xs;
    line-height: 1.5;
  }

  .import-file-hint--warn {
    color: @warning-color;
  }

  .standardization-warnings {
    margin: @spacing-xs 0 0;
    padding-left: @spacing-lg;
  }
</style>
