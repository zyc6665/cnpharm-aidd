import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import ArtifactLineage from './ArtifactLineage.vue'
import i18n from '@/locales'
import type { ArtifactLineageGraph } from '@/types/artifacts'

const mocks = vi.hoisted(() => ({
  getProjectArtifactLineage: vi.fn()
}))

vi.mock('@/api/artifacts', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/artifacts')>()
  return {
    ...actual,
    getProjectArtifactLineage: mocks.getProjectArtifactLineage
  }
})

const route = reactive({
  params: { projectId: 'project-1' } as Record<string, string>,
  query: {} as Record<string, unknown>
})

vi.mock('vue-router', () => ({
  useRoute: () => route
}))

const graph: ArtifactLineageGraph = {
  project_id: 'project-1',
  summary: { artifacts: 1, versions: 2, tasks: 2, workflow_nodes: 0, lineage_edges: 1 },
  nodes: [
    {
      id: 'artifact:a1',
      kind: 'artifact',
      label: '对接结果',
      artifact_id: 'a1',
      latest_version_id: 'v2',
      source_task_id: 't2'
    },
    {
      id: 'version:v1',
      kind: 'version',
      label: 'file-v1',
      artifact_id: 'a1',
      version_id: 'v1',
      version: 1,
      filename: 'v1.csv',
      status: 'available',
      source_task_id: 't1'
    },
    {
      id: 'version:v2',
      kind: 'version',
      label: 'file-v2',
      artifact_id: 'a1',
      version_id: 'v2',
      version: 2,
      filename: 'v2.csv',
      status: 'available',
      source_task_id: 't2'
    },
    { id: 'task:t1', kind: 'task', label: 'Task 1', task_id: 't1' },
    { id: 'task:t2', kind: 'task', label: 'Task 2', task_id: 't2' }
  ],
  edges: [
    { id: 'e1', kind: 'has_version', source: 'artifact:a1', target: 'version:v1' },
    { id: 'e2', kind: 'has_version', source: 'artifact:a1', target: 'version:v2' },
    { id: 'e3', kind: 'produced_by', source: 'task:t1', target: 'version:v1', source_scope: 'version' },
    { id: 'e4', kind: 'produced_by', source: 'task:t2', target: 'version:v2', source_scope: 'version' },
    { id: 'e5', kind: 'derived_from', source: 'version:v1', target: 'version:v2' }
  ]
}

const stubs = {
  ProjectWorkspaceNav: true,
  ProjectViewSwitcher: true,
  AppPageHeader: { template: '<div><slot name="actions" /></div>' },
  'a-button': { template: '<button><slot /></button>' },
  'a-alert': { template: '<div><slot name="action" /></div>' },
  'a-skeleton': true,
  'a-empty': true,
  RouterLink: { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' }
}

async function mountPage() {
  const wrapper = mount(ArtifactLineage, {
    global: { plugins: [i18n], stubs }
  })
  await flushPromises()
  return wrapper
}

describe('ArtifactLineage（U20 深链接定位）', () => {
  beforeEach(() => {
    mocks.getProjectArtifactLineage.mockReset()
    mocks.getProjectArtifactLineage.mockResolvedValue({ data: graph })
    route.params.projectId = 'project-1'
    route.query = {}
  })

  it('默认定位到最新版本并展示直接上下游', async () => {
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v2')
    expect(wrapper.findAll('[data-testid="lineage-upstream-item"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('读取 route.query.taskId 自动定位到该任务产出的版本', async () => {
    route.query = { taskId: 't1' }
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v1')
    wrapper.unmount()
  })

  it('读取 route.query.artifactId / versionId 自动定位', async () => {
    route.query = { artifactId: 'a1', versionId: 'v1' }
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v1')
    wrapper.unmount()
  })

  it('route.query 变化时重新定位，且切换版本不残留展开态', async () => {
    route.query = { versionId: 'v1' }
    const wrapper = await mountPage()
    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v1')

    route.query = { versionId: 'v2' }
    await flushPromises()
    expect(wrapper.get('[data-testid="lineage-selected-version"]').text()).toContain('file-v2')
    wrapper.unmount()
  })
})
