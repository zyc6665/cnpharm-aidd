import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import i18n from '@/locales'
import { WORKFLOW_CANVAS_PRESETS } from '@/workflow/canvas-presets'
import WorkflowGuidedRunView from './WorkflowGuidedRunView.vue'

describe('WorkflowGuidedRunView', () => {
  const fragmentPreset = WORKFLOW_CANVAS_PRESETS.find(
    preset => preset.id === 'fragment-template-docking-template'
  )!

  function mountGuided(overrides: Record<string, unknown> = {}) {
    return mount(WorkflowGuidedRunView, {
      props: {
        preset: fragmentPreset,
        canvasPresetId: fragmentPreset.id,
        canvasPresetOptions: WORKFLOW_CANVAS_PRESETS.map(p => ({
          value: p.id,
          label: i18n.global.t(p.nameKey),
        })),
        workflowName: 'EGFR 片段优化',
        projectId: 'project-1',
        isProjectScoped: true,
        nodeStatuses: {},
        readyCount: 1,
        blockedCount: 3,
        selectedToolByNode: {},
        availableTools: [{ id: 'tool-gnina', slug: 'gnina-docking', name: 'GNINA' }],
        inputRequirements: ['protein_structure@1'],
        artifactRequirements: [],
        inputSelections: {},
        optionsBySemanticType: {},
        inputOptionsLoading: false,
        hasInputOptions: false,
        canUpload: true,
        saving: false,
        running: false,
        syncingRun: false,
        cancelingRun: false,
        reportRows: [],
        formatNodeTitle: (key: string) => (i18n.global.te(key) ? i18n.global.t(key) : key),
        ...overrides,
      },
      global: {
        plugins: [i18n],
        stubs: {
          ASelect: { props: ['value', 'options'], template: '<select data-testid="workflow-preset-select" />' },
          AInput: { template: '<input />' },
          ATag: { template: '<span class="stub-tag"><slot /></span>' },
          ASpace: { template: '<div><slot /></div>' },
          ASwitch: {
            props: ['checked'],
            emits: ['change'],
            template: '<input type="checkbox" :checked="checked" @change="$emit(\'change\', $event.target.checked)" />',
          },
          AButton: {
            props: ['disabled'],
            emits: ['click'],
            template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
          },
          WorkflowRunInputPanel: {
            props: ['artifactRequirements', 'hasProject'],
            template: '<div data-testid="stub-run-input-panel">{{ (artifactRequirements || []).map(r => r.key).join(",") }}</div>',
          },
          WorkflowNodeRunPanel: {
            props: ['nodeId', 'selectedToolSlug', 'parametersOnly'],
            template: '<div data-testid="stub-node-run-panel" :data-params-only="String(parametersOnly)">{{ nodeId }}:{{ selectedToolSlug }}</div>',
          },
          WorkflowRunStatusPanel: true,
          WorkflowResultsReportPanel: true,
        },
      },
    })
  }

  it('渲染三步向导、流程步骤条并默认收起参数表单', () => {
    const wrapper = mountGuided()

    expect(wrapper.get('h2').text()).toBe('片段衍生与模板对接')
    expect(wrapper.find('[data-testid="stub-run-input-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-node-run-panel"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('1. 选择输入文件')
    expect(wrapper.text()).toContain('2. 调整步骤参数（已预填默认值）')
    expect(wrapper.text()).toContain('3. 检查并开始运行')
  })

  it('展开步骤后渲染对应工具参数表单，且点击切换画布触发事件', async () => {
    const wrapper = mountGuided()

    await wrapper.get('[data-testid="guided-step-toggle-tool-template-docking"]').trigger('click')
    expect(wrapper.find('[data-testid="stub-node-run-panel"]').text()).toContain('gnina-docking')
    expect(wrapper.find('[data-testid="stub-node-run-panel"]').attributes('data-params-only')).toBe('true')
    expect(wrapper.text()).toContain('并行分支')

    await wrapper.get('[data-testid="switch-to-canvas-mode"]').trigger('click')
    expect(wrapper.emitted('switch-to-canvas')).toHaveLength(1)

    await wrapper.get('[data-testid="guided-start-full-run"]').trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
  })

  it('在片段预设中暴露可选口袋与参考配体输入，并支持触发跳过蛋白准备事件', async () => {
    const wrapper = mountGuided()

    const inputsText = wrapper.get('[data-testid="stub-run-input-panel"]').text()
    expect(inputsText).toContain('protein_structure@1')
    expect(inputsText).toContain('binding_pocket@1')
    expect(inputsText).toContain('ligand_structure@1')

    await wrapper.get('[data-testid="guided-step-skip-tool-protein-preparation"]').setValue(true)
    expect(wrapper.emitted('toggle-skip-step')?.[0]).toEqual(['tool-protein-preparation', true])
  })

  it('片段预设跳过蛋白准备且未填参考配体时提示缺参考配体警告', () => {
    const bypassed = {
      ...fragmentPreset,
      nodes: fragmentPreset.nodes.filter(node => node.id !== 'tool-protein-preparation'),
      edges: fragmentPreset.edges.filter(
        edge => edge.source !== 'tool-protein-preparation' && edge.target !== 'tool-protein-preparation'
      ),
    }
    const wrapper = mountGuided({ preset: bypassed, inputSelections: {} })

    expect(wrapper.text()).toContain('缺参考配体')
    expect(wrapper.text()).toContain('template_dock')
  })
})
