import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.vue'

const api = vi.hoisted(() => ({
  getProjectOverview: vi.fn(),
  listProjectMembers: vi.fn(),
  listProjectMemberCandidates: vi.fn(),
  addProjectMember: vi.fn(),
  updateProjectMember: vi.fn(),
  removeProjectMember: vi.fn(),
  transferProjectOwner: vi.fn(),
}))

const messageMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}))

vi.mock('@/api/projects', () => api)

vi.mock('ant-design-vue', () => ({
  message: messageMock,
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { projectId: 'project-1' } }),
}))

const ATagStub = {
  props: ['color'],
  template: '<span class="tag-stub"><slot /></span>',
}

const AAlertStub = {
  props: ['message'],
  template: '<div class="alert-stub">{{ message }}<slot name="action" /></div>',
}

const ASelectStub = defineComponent({
  name: 'ASelectStub',
  props: ['value', 'loading', 'options', 'showSearch', 'allowClear', 'filterOption', 'notFoundContent'],
  emits: ['change', 'update:value', 'search', 'focus'],
  template:
    '<select :value="value" :disabled="loading" @focus="$emit(\'focus\')" @change="$emit(\'change\', $event.target.value); $emit(\'update:value\', $event.target.value)"><option v-for="opt in (options || [])" :key="opt.value" :value="opt.value">{{ opt.label }}</option><slot /></select>',
})

const ASelectOptionStub = {
  props: ['value'],
  template: '<option :value="value"><slot /></option>',
}

const ATableStub = {
  props: ['columns', 'dataSource'],
  template: `<div class="members-table">
    <div v-for="record in dataSource" :key="record.id" class="member-row" :data-id="record.id">
      <template v-for="column in columns" :key="column.key">
        <div class="member-cell" :data-col="column.key">
          <slot name="bodyCell" :column="column" :record="record" />
        </div>
      </template>
    </div>
  </div>`,
}

const APopconfirmStub = defineComponent({
  name: 'APopconfirmStub',
  emits: ['confirm'],
  template:
    '<span class="popconfirm-stub"><button type="button" class="popconfirm-confirm" @click="$emit(\'confirm\')"><slot /></button></span>',
})

const stubs = {
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  ProjectWorkspaceNav: true,
  RouterLink: true,
  'router-link': true,
  'a-skeleton': true,
  'a-alert': AAlertStub,
  'a-table': ATableStub,
  'a-select': ASelectStub,
  'a-select-option': ASelectOptionStub,
  'a-tag': ATagStub,
  'a-popconfirm': APopconfirmStub,
  'a-input': { props: ['value'], template: '<input :value="value" />' },
  'a-button': { template: '<button type="button"><slot /></button>' },
}

function member(overrides: Record<string, unknown> = {}) {
  return {
    id: 'member-1',
    project_id: 'project-1',
    user_id: 'user-1',
    role: 'owner',
    username: 'owner',
    display_name: '项目所有者',
    email: 'owner@example.com',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function setupProject(role = 'owner') {
  api.getProjectOverview.mockResolvedValue({
    data: { project: { id: 'project-1', name: 'EGFR 项目', role } },
  })
  api.listProjectMembers.mockResolvedValue({
    data: {
      items: [
        member(),
        member({
          id: 'member-2',
          user_id: 'user-2',
          role: 'editor',
          username: 'editor',
          display_name: '编辑成员',
          email: 'editor@example.com',
        }),
      ],
    },
  })
  api.listProjectMemberCandidates.mockResolvedValue({
    data: {
      items: [
        { id: 'u-lizhen', username: 'lizhen4', display_name: '李震', email: null },
        { id: 'u-liyue', username: 'liyue77', display_name: '李悦', email: null },
      ],
    },
  })
  api.transferProjectOwner.mockResolvedValue({
    data: { project_id: 'project-1', new_owner: member({ id: 'member-2', role: 'owner' }), previous_owner_role: 'editor', emergency_admin_handover: false },
  })
  api.updateProjectMember.mockImplementation(async (_projectId: string, memberId: string, payload: { role: string }) => ({
    data: member({ id: memberId, role: payload.role, display_name: '编辑成员' }),
  }))
  api.removeProjectMember.mockResolvedValue({ data: {} })
  api.addProjectMember.mockResolvedValue({
    data: member({ id: 'member-3', role: 'viewer', display_name: '新成员' }),
  })
}

async function mountPage() {
  const wrapper = mount(Settings, { global: { stubs } })
  await flushPromises()
  return wrapper
}

describe('Project Settings roles and feedback (U32)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupProject('owner')
  })

  it('展示各角色的可操作范围说明', async () => {
    const wrapper = await mountPage()
    const scope = wrapper.get('[data-testid="settings-role-scope"]')
    expect(scope.text()).toContain('所有者')
    expect(scope.text()).toContain('编辑')
    expect(scope.text()).toContain('查看')
    expect(scope.text()).toContain('下载')
    expect(scope.text()).not.toContain('管理员')
    expect(scope.text()).not.toContain('运行者')
  })

  it('变更成员角色后给出明确结果反馈', async () => {
    const wrapper = await mountPage()
    const row = wrapper.get('.member-row[data-id="member-2"]')
    await row.get('select.role-select').setValue('viewer')
    await flushPromises()

    expect(api.updateProjectMember).toHaveBeenCalledWith('project-1', 'member-2', { role: 'viewer' })
    expect(messageMock.success).toHaveBeenCalledWith('已将「编辑成员」的角色调整为查看')
  })

  it('移除成员后给出明确结果反馈', async () => {
    const wrapper = await mountPage()
    const row = wrapper.get('.member-row[data-id="member-2"]')
    const buttons = row.findAll('.popconfirm-confirm')
    await buttons[1]!.trigger('click')
    await flushPromises()

    expect(api.removeProjectMember).toHaveBeenCalledWith('project-1', 'member-2')
    expect(messageMock.success).toHaveBeenCalledWith('已移除成员「编辑成员」')
    expect(wrapper.find('.member-row[data-id="member-2"]').exists()).toBe(false)
  })

  it('转让项目所有者调用 transfer-owner 并刷新成员列表', async () => {
    const wrapper = await mountPage()
    const row = wrapper.get('.member-row[data-id="member-2"]')
    await row.findAll('.popconfirm-confirm')[0]!.trigger('click')
    await flushPromises()

    expect(api.transferProjectOwner).toHaveBeenCalledWith('project-1', {
      target_membership_id: 'member-2',
      previous_owner_role: 'editor',
    })
    expect(messageMock.success).toHaveBeenCalledWith('已将项目所有者转让给「编辑成员」')
  })

  it('无管理权限时不展示编辑操作并说明原因', async () => {
    setupProject('viewer')
    const wrapper = await mountPage()

    expect(wrapper.find('[data-testid="settings-readonly-hint"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="settings-member-form"]').exists()).toBe(false)
    expect(wrapper.find('.member-row select.role-select').exists()).toBe(false)
    expect(wrapper.find('.member-row .popconfirm-stub').exists()).toBe(false)
  })

  it('聚焦搜索框拉取候选人并按姓名（唯一账号）展示，无邮箱时不显示破折号', async () => {
    const wrapper = await mountPage()
    const picker = wrapper.get('[data-testid="settings-member-search"]')
    await picker.trigger('focus')
    await flushPromises()

    expect(api.listProjectMemberCandidates).toHaveBeenCalledWith('project-1', '', 20)
    expect(picker.text()).toContain('李震（lizhen4）')
    expect(picker.text()).toContain('李悦（liyue77）')
    expect(picker.text()).not.toContain(' -')
  })
})
