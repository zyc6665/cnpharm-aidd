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
            <span>所有者与管理员可管理成员；编辑者可修改项目内容；运行者可提交任务；只读成员仅可查看。</span>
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
          <a-input
            v-model:value="newMember.username"
            placeholder="成员用户名"
            @pressEnter="handleAddMember"
          />
          <a-select v-model:value="newMember.role" class="role-select">
            <a-select-option value="editor">编辑者</a-select-option>
            <a-select-option value="runner">运行者</a-select-option>
            <a-select-option value="viewer">只读</a-select-option>
          </a-select>
          <a-button type="primary" :loading="saving" @click="handleAddMember">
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
                <span>{{ record.email || '-' }}</span>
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
                <a-select-option value="editor">编辑者</a-select-option>
                <a-select-option value="runner">运行者</a-select-option>
                <a-select-option value="viewer">只读</a-select-option>
              </a-select>
              <a-tag v-else :color="roleColor(record.role)">{{ roleLabel(record.role) }}</a-tag>
            </template>
            <template v-else-if="column.key === 'actions'">
              <a-popconfirm
                v-if="canManageMembers && record.role !== 'owner'"
                title="确认移除该成员？"
                ok-text="移除"
                cancel-text="取消"
                ok-type="danger"
                @confirm="handleRemoveMember(record)"
              >
                <a-button type="link" danger size="small">移除</a-button>
              </a-popconfirm>
              <span v-else class="muted">-</span>
            </template>
          </template>
        </a-table>
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, reactive, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { message } from 'ant-design-vue'
  import AppPageHeader from '@/components/common/AppPageHeader.vue'
  import ProjectWorkspaceNav from '@/components/projects/ProjectWorkspaceNav.vue'
  import {
    addProjectMember,
    getProjectOverview,
    listProjectMembers,
    removeProjectMember,
    updateProjectMember
  } from '@/api/projects'
  import type { ProjectMember, ProjectRole, ResearchProject } from '@/types/projects'

  const route = useRoute()
  const projectId = computed(() => String(route.params.projectId || ''))
  const project = ref<ResearchProject | null>(null)
  const members = ref<ProjectMember[]>([])
  const loading = ref(false)
  const membersLoading = ref(false)
  const saving = ref(false)
  const updatingMemberId = ref('')
  const loadError = ref(false)
  const roleScopes = [
    { role: 'owner', label: '所有者', scope: '管理成员与角色，修改项目设置，编辑项目内容并运行任务。' },
    { role: 'admin', label: '管理员', scope: '管理成员与角色，编辑项目内容并运行任务。' },
    { role: 'editor', label: '编辑者', scope: '编辑靶点、结构、候选物等项目内容并运行任务，不能管理成员。' },
    { role: 'runner', label: '运行者', scope: '运行已有工具与工作流任务并查看项目内容，不能编辑或管理成员。' },
    { role: 'viewer', label: '只读', scope: '仅可查看项目内容与结果，不能修改或提交任务。' },
  ]
  const newMember = reactive<{ username: string; role: Exclude<ProjectRole, 'owner'> }>({
    username: '',
    role: 'viewer'
  })

  const canManageMembers = computed(() =>
    ['owner', 'admin'].includes(project.value?.role ?? '')
  )
  const memberColumns = [
    { title: '成员', key: 'member' },
    { title: '角色', key: 'role', width: 180 },
    { title: '操作', key: 'actions', width: 120 }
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

  async function handleAddMember() {
    const username = newMember.username.trim()
    if (!username || !canManageMembers.value) return
    saving.value = true
    try {
      // 优先传账号名；后端兼容按 email 匹配的逻辑
      const response = await addProjectMember(projectId.value, { username, role: newMember.role })
      members.value = [...members.value, response.data]
      newMember.username = ''
      newMember.role = 'viewer'
      message.success(`已添加成员「${memberName(response.data)}」，角色为${roleLabel(response.data.role)}`)
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : '项目成员添加失败')
    } finally {
      saving.value = false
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

  function roleLabel(role: ProjectRole | string): string {
    return ({ owner: '所有者', admin: '管理员', editor: '编辑者', runner: '运行者', viewer: '只读' } as Record<string, string>)[role] ?? role
  }

  function roleColor(role: ProjectRole | string): string {
    return ({ owner: 'purple', admin: 'gold', editor: 'blue', runner: 'green', viewer: 'default' } as Record<string, string>)[role] ?? 'default'
  }

  onMounted(() => {
    void load()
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

  @media (max-width: @screen-sm) {
    .member-form {
      grid-template-columns: 1fr;
    }
  }
</style>
