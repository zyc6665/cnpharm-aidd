import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PocketResidues from './PocketResidues.vue'

const replaceMock = vi.fn()
const routeState = vi.hoisted(() => ({
  path: '/pockets/pk-1/residues',
  params: { pocketId: 'pk-1' },
  query: {} as Record<string, unknown>,
}))

const api = vi.hoisted(() => ({
  listPocketResidues: vi.fn(),
  getPocket: vi.fn(),
  getStructure: vi.fn(),
  getProtein: vi.fn(),
  getTarget: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('ant-design-vue', () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/api/targets', () => api)

const RouterLinkStub = {
  props: ['to'],
  template: '<a class="router-link-stub" :data-to="String(to)"><slot /></a>',
}

const stubs = {
  AppBackLink: {
    props: ['fallback', 'parentLabel'],
    template: '<div data-testid="back-link" :data-fallback="fallback" />',
  },
  ResourceProjectBanner: true,
  ProjectWorkspaceNav: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  AppErrorState: true,
  AppEmptyState: true,
  SkeletonList: true,
  ResultDisclaimer: true,
  RouterLink: RouterLinkStub,
  'router-link': RouterLinkStub,
  'a-checkbox': { template: '<label><slot /></label>' },
  'a-button': { template: '<button type="button"><slot /></button>' },
  'a-alert': { props: ['message'], template: '<div>{{ message }}</div>' },
  'a-tag': { template: '<span><slot /></span>' },
  'a-table': { template: '<div class="table-stub" />' },
}

function mountPage() {
  return mount(PocketResidues, { global: { stubs } })
}

describe('PocketResidues context and return path (U26)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeState.path = '/pockets/pk-1/residues'
    routeState.params = { pocketId: 'pk-1' }
    routeState.query = {}
    api.listPocketResidues.mockResolvedValue({
      data: {
        pocket_id: 'pk-1',
        structure_id: 's-1',
        items: [
          {
            id: 'r-1',
            pocket_id: 'pk-1',
            chain: 'A',
            residue_seq: 42,
            residue_name: 'ASP',
            is_key: true,
            contribution: 0.8,
            score_tier: 'core',
          },
        ],
      },
    })
    api.getPocket.mockResolvedValue({
      data: {
        id: 'pk-1',
        structure_id: 's-1',
        rank: 2,
        score: 0.77,
        center: { x: 1, y: 2, z: 3 },
        volume: 100,
        selected: true,
      },
    })
    api.getStructure.mockResolvedValue({ data: { id: 's-1', protein_id: 'pr-1' } })
    api.getProtein.mockResolvedValue({ data: { id: 'pr-1', target_id: 't-1', name: 'EGFR' } })
    api.getTarget.mockResolvedValue({ data: { id: 't-1', project_id: 'p-1' } })
  })

  it('展示所属结构、选中口袋信息，并在返回口袋列表时带回 pocket_id 与项目', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const context = wrapper.get('[data-testid="residue-context"]')
    expect(context.text()).toContain('targets.residues.structureLabel')
    expect(context.text()).toContain('targets.residues.pocketLabel')

    expect(wrapper.get('[data-testid="residue-structure-link"]').attributes('data-to')).toBe(
      '/structures/s-1?project_id=p-1'
    )
    const pocketSummary = wrapper.get('[data-testid="residue-pocket-summary"]')
    expect(pocketSummary.text()).toContain('#2')
    expect(pocketSummary.text()).toContain('targets.pockets.score')
    expect(pocketSummary.text()).toContain('targets.pockets.center')

    const backLink = wrapper.get('[data-testid="residue-back-to-pockets"]')
    expect(backLink.attributes('data-to')).toBe(
      '/structures/s-1/pockets?project_id=p-1&pocket_id=pk-1'
    )
    expect(wrapper.get('[data-testid="back-link"]').attributes('data-fallback')).toBe(
      '/structures/s-1/pockets?project_id=p-1&pocket_id=pk-1'
    )
    expect(wrapper.find('[data-testid="residues-go-generation"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="residues-go-screening"]').exists()).toBe(true)
  })
})
