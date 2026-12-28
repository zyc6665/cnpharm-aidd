import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal, message } from 'ant-design-vue'
import Users from './Users.vue'
import {
  adminCreateUser,
  adminDeleteUser,
  adminGetUsers,
  adminGetUserStats,
  adminResetUserPassword,
  adminUpdateUser,
} from '@/api/users'
import i18n from '@/locales'
import type { UserInfo } from '@/types/models'

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  Modal: { confirm: vi.fn() },
}))

vi.mock('@/api/users', () => ({
  adminCreateUser: vi.fn(),
  adminDeleteUser: vi.fn(),
  adminGetUsers: vi.fn(),
  adminGetUserStats: vi.fn(),
  adminResetUserPassword: vi.fn(),
  adminUpdateUser: vi.fn(),
}))

const ATable = {
  name: 'ATable',
  props: ['columns', 'dataSource', 'scroll', 'loading', 'pagination', 'rowKey'],
  template: `<div class="stub-table">
    <div v-for="row in dataSource" :key="row.id" class="stub-row">
      <template v-for="col in columns" :key="col.key">
        <slot name="bodyCell" :column="col" :record="row" />
      </template>
    </div>
  </div>`,
}

const ADropdown = {
  name: 'ADropdown',
  template: '<div class="stub-dropdown"><slot /><div class="stub-dropdown-overlay"><slot name="overlay" /></div></div>',
}

const AMenu = {
  name: 'AMenu',
  emits: ['click'],
  template: '<div class="stub-menu"><slot /></div>',
}

const slotStub = { template: '<div><slot /><slot name="actions" /></div>' }

const stubs = {
  AppPageHeader: slotStub,
  AppFilterBar: slotStub,
  AppEmptyState: slotStub,
  AppInlineError: slotStub,
  SkeletonList: { template: '<div />' },
  ProtectedAvatar: slotStub,
  ATable,
  AForm: slotStub,
  AFormItem: slotStub,
  AInput: { template: '<input />' },
  AInputSearch: { template: '<input />' },
  AInputPassword: { template: '<input />' },
  ASelect: slotStub,
  ASelectOption: slotStub,
  AButton: { template: '<button><slot /></button>' },
  ASpace: slotStub,
  ACard: slotStub,
  AStatistic: { props: ['title', 'value'], template: '<div>{{ title }} {{ value }}</div>' },
  ARow: slotStub,
  ACol: slotStub,
  ATag: slotStub,
  ABadge: { props: ['text'], template: '<span>{{ text }}</span>' },
  ADropdown,
  AMenu,
  AMenuItem: slotStub,
  AMenuDivider: { template: '<div />' },
  AModal: slotStub,
  DownOutlined: { template: '<i />' },
  ReloadOutlined: { template: '<i />' },
  SearchOutlined: { template: '<i />' },
}

function makeUser(overrides: Partial<UserInfo> = {}): UserInfo {
  return {
    id: 'user-1',
    username: 'alice',
    display_name: 'Alice',
    email: 'alice@example.com',
    auth_source: 'local',
    role: 'user',
    status: 'active',
    created_at: '2026-08-20T00:00:00Z',
    updated_at: '2026-08-20T00:00:00Z',
    ...overrides,
  }
}

async function mountUsers(users: UserInfo[]) {
  vi.mocked(adminGetUsers).mockResolvedValue({
    code: 200,
    message: 'ok',
    data: { items: users, total: users.length },
  } as never)
  vi.mocked(adminGetUserStats).mockResolvedValue({
    code: 200,
    message: 'ok',
    data: {
      total_users: users.length,
      active_users: users.length,
      admin_users: 1,
      new_users_today: 0,
      new_users_this_week: 0,
    },
  } as never)

  const wrapper = mount(Users, { global: { plugins: [i18n], stubs } })
  await flushPromises()
  return wrapper
}

describe('管理后台用户页（U34）', () => {
  beforeEach(() => {
    vi.mocked(adminGetUsers).mockReset()
    vi.mocked(adminGetUserStats).mockReset()
    vi.mocked(adminCreateUser).mockReset()
    vi.mocked(adminDeleteUser).mockReset()
    vi.mocked(adminUpdateUser).mockReset()
    vi.mocked(adminResetUserPassword).mockReset()
    vi.mocked(Modal.confirm).mockReset()
    vi.mocked(message.warning).mockReset()
  })

  it('搜索与状态筛选合并为紧凑单行，宽表内部滚动且操作列固定', async () => {
    const wrapper = await mountUsers([makeUser()])

    expect(wrapper.find('.users-filter-bar .users-filter-row').exists()).toBe(true)
    expect(wrapper.find('[data-testid="users-search"]').exists()).toBe(true)

    const table = wrapper.findComponent(ATable)
    expect(table.props('scroll')).toEqual({ x: 1220 })
    const columns = table.props('columns') as Array<{ key: string; fixed?: string }>
    expect(columns.find(column => column.key === 'actions')?.fixed).toBe('right')
  })

  it('常规编辑与高风险操作分离：重置/删除收进账号操作菜单', async () => {
    const wrapper = await mountUsers([makeUser()])

    const actions = wrapper.find('.user-actions')
    expect(actions.exists()).toBe(true)
    expect(actions.text()).toContain('编辑')
    expect(wrapper.find('[data-testid="user-actions-more"]').exists()).toBe(true)
    expect(wrapper.find('.stub-dropdown-overlay').text()).toContain('重置密码')
    expect(wrapper.find('.stub-dropdown-overlay').text()).toContain('软删除')
    expect(wrapper.find('.stub-dropdown-overlay').text()).toContain('真删除')
  })

  it('高风险操作保留二次确认', async () => {
    const wrapper = await mountUsers([makeUser()])
    const menu = wrapper.findComponent(AMenu)

    menu.vm.$emit('click', { key: 'soft-delete' })
    expect(Modal.confirm).toHaveBeenCalledTimes(1)

    menu.vm.$emit('click', { key: 'hard-delete' })
    expect(Modal.confirm).toHaveBeenCalledTimes(2)
  })

  it('SSO 用户重置密码保持禁用并给出提示', async () => {
    const wrapper = await mountUsers([
      makeUser(),
      makeUser({ id: 'user-2', username: 'ldap-user', auth_source: 'ldap' }),
    ])
    const menus = wrapper.findAllComponents(AMenu)

    menus[1]!.vm.$emit('click', { key: 'reset-password' })

    expect(message.warning).toHaveBeenCalled()
    expect(Modal.confirm).not.toHaveBeenCalled()
  })
})
