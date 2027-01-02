import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import i18n from '@/locales'
import TaskArtifactOutputs from './TaskArtifactOutputs.vue'
import { loadCompatibleToolRecommendations } from '@/domain/results'
import type { ResultOutputArtifact } from '@/types/compounds'

enableAutoUnmount(afterEach)

const routerPush = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush })
}))

vi.mock('@/domain/results', async importOriginal => {
  const actual = await importOriginal<typeof import('@/domain/results')>()
  return {
    ...actual,
    loadCompatibleToolRecommendations: vi.fn()
  }
})

vi.mock('@/utils/protected-file-access', () => ({
  triggerProtectedFileDownload: vi.fn().mockResolvedValue(undefined)
}))

const stubs = {
  RouterLink: {
    props: ['to'],
    template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
  },
  ADrawer: {
    props: ['open', 'title'],
    template: '<div v-if="open" data-testid="compatible-tools-drawer"><h3>{{ title }}</h3><slot /></div>'
  },
  AAlert: {
    props: ['message', 'description'],
    template: '<div role="alert">{{ message }} {{ description }}<slot name="action" /></div>'
  },
  ASpin: { template: '<div><slot /></div>' },
  ATag: { template: '<span><slot /></span>' },
  ASpace: { template: '<div><slot /></div>' },
  AButton: {
    inheritAttrs: false,
    props: ['disabled'],
    emits: ['click'],
    template: '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  }
}

const sampleOutputs: ResultOutputArtifact[] = [
  {
    id: 'artifact-pocket',
    artifact_type: 'binding_pocket',
    semantic_type: 'binding_pocket@1',
    standard_type: 'binding_pocket',
    standard_version: '1',
    name: 'EGFR binding pocket',
    version_id: 'ver-pocket-1',
    version: 1,
    filename: 'pocket.pdb',
    size_bytes: 1024,
    sha256: 'abc123'
  },
  {
    id: 'artifact-report',
    artifact_type: 'run_report',
    semantic_type: 'run_report',
    standard_type: 'run_report',
    standard_version: '1',
    name: 'report.json',
    version_id: 'ver-report-1',
    version: 1,
    filename: 'report.json',
    size_bytes: 256,
    sha256: 'def456'
  },
  {
    id: 'artifact-no-version',
    artifact_type: 'protein_structure',
    semantic_type: 'protein_structure@1',
    standard_type: 'protein_structure',
    standard_version: '1',
    name: 'Unversioned structure',
    version_id: null,
    version: null,
    filename: 'raw.pdb',
    size_bytes: 512,
    sha256: 'ghi789'
  }
]

describe('TaskArtifactOutputs 下一步工具抽屉 (#719)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(loadCompatibleToolRecommendations).mockResolvedValue({
      source: 'server',
      artifactId: 'artifact-pocket',
      versionId: 'ver-pocket-1',
      version: 1,
      items: [
        {
          tool_id: 'tool-pocket2mol',
          tool_slug: 'pocket2mol',
          tool_name: 'Pocket2Mol',
          input_slot: 'binding_pocket',
          status: 'ready',
          reason: null,
          suggested_tool_slug: null,
          selected_role: 'primary',
          artifact_version_id: 'ver-pocket-1'
        }
      ]
    })
  })

  it('仅对非 run_report 且有版本的产物展示「下一步工具」，保留既有下载/谱系/结果详情操作', () => {
    const wrapper = mount(TaskArtifactOutputs, {
      props: {
        taskId: 'task-1',
        projectId: 'project-1',
        outputs: sampleOutputs
      },
      global: { plugins: [i18n], stubs }
    })

    const rows = wrapper.findAll('[data-testid="task-artifact-output-item"]')
    expect(rows).toHaveLength(3)

    // 科学产物且有 version_id：展示下一步工具 + 原有下载/谱系/详情链接
    expect(rows[0]!.find('[data-testid="task-output-compatible-tools"]').exists()).toBe(true)
    expect(rows[0]!.find('[data-testid="task-output-download"]').exists()).toBe(true)
    expect(rows[0]!.find('[data-testid="task-output-lineage-link"]').exists()).toBe(true)
    expect(rows[0]!.find('[data-testid="task-output-result-link"]').exists()).toBe(true)

    // run_report：不展示下一步工具
    expect(rows[1]!.find('[data-testid="task-output-compatible-tools"]').exists()).toBe(false)
    // 缺少 version_id：不展示下一步工具
    expect(rows[2]!.find('[data-testid="task-output-compatible-tools"]').exists()).toBe(false)
  })

  it('点击「下一步工具」打开兼容工具抽屉并按 buildCompatibleToolPath 跳转下游工具', async () => {
    const wrapper = mount(TaskArtifactOutputs, {
      props: {
        taskId: 'task-1',
        projectId: 'project-1',
        outputs: [sampleOutputs[0]!]
      },
      global: { plugins: [i18n], stubs }
    })

    expect(wrapper.find('[data-testid="compatible-tools-drawer"]').exists()).toBe(false)

    await wrapper.get('[data-testid="task-output-compatible-tools"]').trigger('click')
    await flushPromises()

    expect(loadCompatibleToolRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'artifact-pocket',
        version_id: 'ver-pocket-1',
        standard_type: 'binding_pocket'
      }),
      'ver-pocket-1'
    )
    expect(wrapper.find('[data-testid="compatible-tools-drawer"]').exists()).toBe(true)
    const openBtn = wrapper.get('[data-testid="compatible-tool-open"]')
    expect(openBtn.text()).toContain('Pocket2Mol')

    await openBtn.trigger('click')
    await flushPromises()

    expect(routerPush).toHaveBeenCalledWith(
      '/tools/tool-pocket2mol?project_id=project-1&artifact_id=artifact-pocket&version_id=ver-pocket-1&input_slot=binding_pocket'
    )
    expect(wrapper.find('[data-testid="compatible-tools-drawer"]').exists()).toBe(false)
  })
})
