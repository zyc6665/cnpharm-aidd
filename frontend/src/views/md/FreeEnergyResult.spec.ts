import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FreeEnergyResult from './FreeEnergyResult.vue'

const getMdResultMock = vi.fn()
const getArtifactDetailMock = vi.fn()
const fetchProtectedFileTextMock = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'task-1' }, fullPath: '/tasks/task-1/free-energy' })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('@/api/md', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/md')>()
  return {
    ...actual,
    getMdResult: (...args: unknown[]) => getMdResultMock(...args),
    getArtifactDetail: (...args: unknown[]) => getArtifactDetailMock(...args)
  }
})

vi.mock('@/utils/protected-file-access', () => ({
  fetchProtectedFileText: (...args: unknown[]) => fetchProtectedFileTextMock(...args),
  saveBlobAsFile: vi.fn()
}))

const PassThrough = { template: '<div><slot /></div>' }

const stubs = {
  AppPageHeader: PassThrough,
  TaskContextBar: true,
  SkeletonDetail: true,
  MdEchart: true,
  ResultDisclaimer: true,
  RouterLink: { props: ['to'], template: '<a class="router-link" :href="JSON.stringify(to)"><slot /></a>' },
  'a-empty': { props: ['description'], template: '<div class="a-empty">{{ description }}</div>' },
  'a-space': PassThrough,
  'a-button': { props: ['loading'], template: '<button><slot /></button>' },
  'a-result': PassThrough,
  'a-row': PassThrough,
  'a-col': PassThrough,
  'a-card': PassThrough
}

async function mountPage() {
  const wrapper = mount(FreeEnergyResult, { global: { stubs } })
  await flushPromises()
  return wrapper
}

describe('FreeEnergyResult empty states', () => {
  beforeEach(() => {
    getMdResultMock.mockReset()
    getArtifactDetailMock.mockReset()
    fetchProtectedFileTextMock.mockReset()
  })

  it('U30 缺少结果产物时展示缺少结果文件说明与恢复入口', async () => {
    getMdResultMock.mockResolvedValue({ status: 'success', outputs: [] })
    const wrapper = await mountPage()

    const empty = wrapper.get('[data-testid="free-energy-empty"]')
    expect(empty.text()).toContain('md.freeEnergy.empty.missingResult')
    expect(empty.get('[data-testid="free-energy-empty-hint"]').text()).toBe(
      'md.freeEnergy.emptyHint.missingResult'
    )
    expect(empty.find('[data-testid="free-energy-empty-task"]').exists()).toBe(true)
    expect(empty.find('[data-testid="free-energy-empty-logs"]').exists()).toBe(true)
    expect(empty.find('[data-testid="free-energy-empty-reload"]').exists()).toBe(true)
  })

  it('U30 产物存在但缺少能量表文件时区分缺少文件', async () => {
    getMdResultMock.mockResolvedValue({
      status: 'success',
      outputs: [{ id: 'artifact-1', semantic_type: 'energies' }]
    })
    getArtifactDetailMock.mockResolvedValue({
      latest_version: { files: [{ role: 'metadata_json', filename: 'meta.json', download_url: '/meta' }] }
    })
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="free-energy-empty-hint"]').text()).toBe(
      'md.freeEnergy.emptyHint.missingFile'
    )
  })

  it('U30 能量表存在但无有效数据时展示暂无计算结果', async () => {
    getMdResultMock.mockResolvedValue({
      status: 'success',
      outputs: [{ id: 'artifact-1', semantic_type: 'energies' }]
    })
    getArtifactDetailMock.mockResolvedValue({
      latest_version: { files: [{ role: 'table_file', filename: 'energy.csv', download_url: '/energy' }] }
    })
    fetchProtectedFileTextMock.mockResolvedValue('frame,delta_g_total\n')
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="free-energy-empty-hint"]').text()).toBe(
      'md.freeEnergy.emptyHint.noData'
    )
  })
})
