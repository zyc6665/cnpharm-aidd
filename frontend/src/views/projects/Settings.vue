<template>
  <main class="project-settings-page">
    <router-link :to="`/projects/${projectId}`" class="back-link">返回项目总览</router-link>
    <ProjectWorkspaceNav :project-id="projectId" />

    <AppPageHeader
      title="项目设置"
      :subtitle="project ? `${project.name} · 成员与权限` : '成员与权限'"
    >
      <template #actions>
        <a-button :loading="loading" @click="load">刷新</a-button>
      </template>
    </AppPageHeader>

    <a-alert
      v-if="loadError"
      class="settings-alert"
      type="error"
      show-icon
      message="项目设置加载失败"
    >
      <template #action><a-button size="small" @click="load">重试</a-button></template>
    </a-alert>

    <a-skeleton v-if="loading && !project" active :paragraph="{ rows: 8 }" />
    <template v-else-if="project">
      <section class="settings-section">
        <div class="section-heading">
          <div>
            <h2>项目成员</h2>
            <span>所有者可管理成员与转让项目；编辑可修改项目内容并运行任务；查看仅可浏览与下载。</span>
          </div>
        </div>

        <div class="role-scope" data-testid="settings-role-scope">
          <h3>角色权限说明</h3>
          <ul>
            <li v-for="item in roleScopes" :key="item.role">
              <a-tag :color="roleColor(item.role)">{{ item.label }}</a-tag>
              <span>{{ item.scope }}</span>
            </li>
          </ul>
        </div>

        <a-alert
          v-if="!canManageMembers"
          type="info"
          show-icon
          data-testid="settings-readonly-hint"
          message="当前角色仅可查看成员列表，无法添加、调整或移除成员。"
        />

        <div v-if="canManageMembers" class="member-form" data-testid="settings-member-form">
          <a-select
            v-model:value="newMember.username"
            show-search
            allow-clear
            :filter-option="false"
            :loading="candidatesLoading"
            :options="candidateOptions"
            :not-found-content="candidateEmptyText"
            placeholder="搜索姓名或唯一账号（如 李震 / lizhen4）"
            data-testid="settings-member-search"
            @search="handleCandidateSearch"
            @focus="handleCandidateFocus"
          />
          <a-select v-model:value="newMember.role" class="role-select">
            <a-select-option value="viewer">查看</a-select-option>
            <a-select-option value="editor">编辑</a-select-option>
          </a-select>
          <a-button type="primary" :loading="saving" :disabled="!newMember.username" @click="handleAddMember">
            添加成员
          </a-button>
        </div>

        <a-table
          :scroll="{ x: 'max-content' }"
          :columns="memberColumns"
          :data-source="members"
          :loading="membersLoading"
          :pagination="false"
          row-key="id"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'member'">
              <div class="member-cell">
                <strong>{{ record.display_name || record.username || record.email || '-' }}</strong>
                <span>{{ memberSecondary(record) }}</span>
              </div>
            </template>
            <template v-else-if="column.key === 'role'">
              <a-select
                v-if="canManageMembers && record.role !== 'owner'"
                :value="record.role"
                :loading="updatingMemberId === record.id"
                class="role-select"
                @change="handleRoleChange(record, $event)"
              >
                <a-select-option value="viewer">查看</a-select-option>
                <a-select-option value="editor">编辑</a-select-option>
                <a-select-option v-if="record.role === 'runner'" value="runner">运行者（历史）</a-select-option>
              </a-select>
              <a-tag v-else :color="roleColor(record.role)">{{ roleLabel(record.role) }}</a-tag>
            </template>
            <template v-else-if="column.key === 'actions'">
              <div v-if="canManageMembers && record.role !== 'owner'" class="row-actions">
                <a-popconfirm
                  title="确认将项目所有者转让给该成员？转让后你将变为「编辑」权限。"
                  ok-text="确认转让"
                  cancel-text="取消"
                  @confirm="handleTransferOwner(record)"
                >
                  <a-button
                    type="link"
                    size="small"
                    :loading="transferringMemberId === record.id"
                    data-testid="settings-transfer-owner-btn"
                  >
                    设为所有者
                  </a-button>
                </a-popconfirm>
                <a-popconfirm
                  title="确认移除该成员？"
                  ok-text="移除"
                  cancel-text="取消"
                  ok-type="danger"
                  @confirm="handleRemoveMember(record)"
                >
                  <a-button type="link" danger size="small">移除</a-button>
                </a-popconfirm>
              </div>
              <span v-else class="muted">-</span>
            </template>
          </template>
        </a-table>
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
  import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import {
    addProjectMember,
    getProjectOverview,
    listProjectMemberCandidates,
    listProjectMembers,
    removeProjectMember,
    transferProjectOwner,
    updateProjectMember
  } from '@/api/projects'
  import type {
    ProjectMember,
    ProjectMemberCandidate,
    ProjectRole,
    ResearchProject
  } from '@/types/projects'

  const route = useRoute()
  const projectId = computed(() => String(route.params.projectId || ''))
  const project = ref<ResearchProject | null>(null)
  const members = ref<ProjectMember[]>([])
  const candidates = ref<ProjectMemberCandidate[]>([])
  const candidatesLoading = ref(false)
  const candidatesLoaded = ref(false)
  const loading = ref(false)
  const membersLoading = ref(false)
  const saving = ref(false)
  const updatingMemberId = ref('')
  const transferringMemberId = ref('')
  const loadError = ref(false)
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  const roleScopes = [
    { role: 'owner', label: '所有者', scope: '管理成员与角色、转让项目所有权，可查看、下载、编辑内容并运行任务。' },
    { role: 'editor', label: '编辑', scope: '可查看与下载结果，编辑靶点、结构、候选物等项目内容并运行任务，不能管理成员。' },
    { role: 'viewer', label: '查看', scope: '仅可浏览与下载项目内容和结果，不能修改数据或提交任务。' },
  ]
  const newMember = reactive<{ username: string | undefined; role: 'editor' | 'viewer' }>({
    username: undefined,
    role: 'viewer'
  })

  const canManageMembers = computed(() => project.value?.role === 'owner')
  const candidateOptions = computed(() =>
    candidates.value.map(item => {
      const display = item.display_name?.trim()
      const label = display && display !== item.username
        ? `${display}（${item.username}）${item.email ? ` · ${item.email}` : ''}`
        : `${item.username}${item.email ? ` · ${item.email}` : ''}`
      return { value: item.username, label }
    })
  )
  const candidateEmptyText = computed(() =>
    candidatesLoading.value
      ? '检索中...'
      : '未找到匹配同事，请确认对方已通过企业门户首次登录过本平台'
  )
  const memberColumns = [
    { title: '成员', key: 'member' },
    { title: '角色', key: 'role', width: 180 },
    { title: '操作', key: 'actions', width: 180 }
  ]

  async function load() {
    if (!projectId.value) return
    loading.value = true
    membersLoading.value = true
    loadError.value = false
    try {
      const [overviewResult, memberResult] = await Promise.all([
        getProjectOverview(projectId.value),
        listProjectMembers(projectId.value)
      ])
      project.value = overviewResult.data.project
      members.value = memberResult.data.items
    } catch {
      loadError.value = true
    } finally {
      loading.value = false
      membersLoading.value = false
    }
  }

  async function fetchCandidates(query: string) {
    if (!projectId.value || !canManageMembers.value) return
    candidatesLoading.value = true
    try {
      const response = await listProjectMemberCandidates(projectId.value, query.trim(), 20)
      candidates.value = response.data.items
      candidatesLoaded.value = true
    } catch {
      candidates.value = []
    } finally {
      candidatesLoading.value = false
    }
  }

  function handleCandidateFocus() {
    if (!candidatesLoaded.value) {
      void fetchCandidates('')
    }
  }

  function handleCandidateSearch(value: string) {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void fetchCandidates(value)
    }, 200)
  }

  async function handleAddMember() {
    const username = (newMember.username ?? '').trim()
    if (!username || !canManageMembers.value) return
    saving.value = true
    try {
      const response = await addProjectMember(projectId.value, { username, role: newMember.role })
      members.value = [...members.value, response.data]
      candidates.value = candidates.value.filter(item => item.username !== username)
      newMember.username = undefined
      newMember.role = 'viewer'
      message.success(`已添加成员「${memberName(response.data)}」，角色为${roleLabel(response.data.role)}`)
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '项目成员添加失败')
    } finally {
      saving.value = false
    }
  }

  async function handleTransferOwner(member: ProjectMember) {
    if (!canManageMembers.value || member.role === 'owner' || transferringMemberId.value) return
    transferringMemberId.value = member.id
    try {
      await transferProjectOwner(projectId.value, {
        target_membership_id: member.id,
        previous_owner_role: 'editor'
      })
      message.success(`已将项目所有者转让给「${memberName(member)}」`)
      candidatesLoaded.value = false
      await load()
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '项目所有者转让失败')
    } finally {
      transferringMemberId.value = ''
    }
  }

  async function handleUpdateMemberRole(member: ProjectMember, role: ProjectRole) {
    if (role === 'owner' || !canManageMembers.value || updatingMemberId.value) return
    updatingMemberId.value = member.id
    try {
      const response = await updateProjectMember(projectId.value, member.id, { role })
      members.value = members.value.map(item => item.id === member.id ? response.data : item)
      message.success(`已将「${memberName(response.data)}」的角色调整为${roleLabel(response.data.role)}`)
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '项目成员更新失败')
    } finally {
      updatingMemberId.value = ''
    }
  }

  function handleRoleChange(member: ProjectMember, value: unknown) {
    if (typeof value !== 'string') return
    void handleUpdateMemberRole(member, value as ProjectRole)
  }

  async function handleRemoveMember(member: ProjectMember) {
    if (!canManageMembers.value) return
    try {
      await removeProjectMember(projectId.value, member.id)
      members.value = members.value.filter(item => item.id !== member.id)
      message.success(`已移除成员「${memberName(member)}」`)
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '项目成员移除失败')
    }
  }

  function memberName(member: ProjectMember): string {
    return member.display_name || member.username || member.email || member.user_id
  }

  function memberSecondary(member: ProjectMember): string {
    if (member.username && member.email) return `${member.username} · ${member.email}`
    return member.username || member.email || '-'
  }

  function roleLabel(role: ProjectRole | string): string {
    return ({ owner: '所有者', editor: '编辑', runner: '运行者', viewer: '查看' } as Record<string, string>)[role] ?? role
  }

  function roleColor(role: ProjectRole | string): string {
    return ({ owner: 'purple', editor: 'blue', runner: 'green', viewer: 'default' } as Record<string, string>)[role] ?? 'default'
  }

  onMounted(() => {
    void load()
  })

  onBeforeUnmount(() => {
    if (searchTimer) clearTimeout(searchTimer)
  })
</script>

<style scoped lang="less">
  @import '@/assets/styles/variables.less';

  .project-settings-page {
    max-width: @page-max-width;
    margin: 0 auto;
    padding: @spacing-xl @spacing-lg @spacing-xxl;
  }

  .back-link {
    display: inline-block;
    margin-bottom: @spacing-lg;
    color: @text-tertiary;
  }

  .settings-alert,
  .settings-section {
    margin-bottom: @spacing-lg;
  }

  .settings-section {
    display: grid;
    gap: @spacing-md;
  }

  .section-heading h2 {
    margin: 0;
    color: @text-primary;
    font-size: @font-size-lg;
  }

  .section-heading span,
  .member-cell span,
  .muted {
    color: @text-tertiary;
    font-size: @font-size-sm;
  }

  .role-scope {
    padding: @spacing-md;
    border: 1px solid @border-color-light;
    border-radius: @border-radius-md;
    background: @bg-surface;

    h3 {
      margin: 0 0 @spacing-sm;
      color: @text-primary;
      font-size: @font-size-md;
      font-weight: @font-weight-semibold;
    }

    ul {
      display: grid;
      gap: @spacing-xs;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      align-items: baseline;
      gap: @spacing-sm;
      color: @text-secondary;
      font-size: @font-size-sm;
      line-height: @line-height-base;
    }
  }

  .member-form {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) 160px auto;
    gap: @spacing-sm;
    align-items: center;
  }

  .member-cell strong,
  .member-cell span {
    display: block;
  }

  .role-select {
    width: 160px;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  @media (max-width: @screen-sm) {
    .member-form {
      grid-template-columns: 1fr;
    }
  }
</style>
