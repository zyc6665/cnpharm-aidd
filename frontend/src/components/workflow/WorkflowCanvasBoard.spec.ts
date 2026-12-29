import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n from '@/locales'
import WorkflowCanvasBoard from './WorkflowCanvasBoard.vue'
import type { WorkflowCanvasPreset } from '@/workflow/canvas-types'

const canvasPreset: WorkflowCanvasPreset = {
  id: 'free-canvas',
  kind: 'free',
  nameKey: 'workflow.canvas.freeFlowName',
  nodes: [
    {
      id: 'source',
      type: 'tool',
      titleKey: 'Pocket',
      position: { x: 40, y: 80 },
      producedOutputTypes: ['pocket_pdb'],
    },
    {
      id: 'target',
      type: 'tool',
      titleKey: 'Docking',
      position: { x: 320, y: 80 },
      requiredInputTypes: ['pocket_pdb'],
    },
  ],
  edges: [],
}

describe('WorkflowCanvasBoard', () => {
  it('keeps canvas zoom controls in locale keys', () => {
    const source = readFileSync(resolve('src/components/workflow/WorkflowCanvasBoard.vue'), 'utf8')

    for (const marker of [
      'workflow.canvas.zoomOut',
      'workflow.canvas.zoomIn',
      'workflow.canvas.resetZoom',
    ]) {
      expect(source).toContain(marker)
    }

    for (const literal of ['title="缩小"', 'title="放大"', '>复位<']) {
      expect(source).not.toContain(literal)
    }
  })

  it('工具栏按钮使用本地化文案、补齐数据测试标识并随宽度换行', () => {
    const source = readFileSync(resolve('src/components/workflow/WorkflowCanvasBoard.vue'), 'utf8')

    for (const marker of [
      'data-testid="canvas-zoom-out"',
      'data-testid="canvas-zoom-in"',
      'data-testid="canvas-reset-zoom"',
      'data-testid="canvas-fit-view"',
      'canvas-toolbar__controls',
      'wrap',
    ]) {
      expect(source).toContain(marker)
    }

    expect(source).toContain('flex-wrap: wrap')
  })

  it('自由画布标题显示本地化名称而不是内部键', () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: canvasPreset },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: { template: '<button><slot /></button>' },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    expect(wrapper.find('.canvas-toolbar h3').text()).toBe('未命名流程')
    expect(wrapper.text()).not.toContain('free Flow Name')
  })

  it('四个缩放控件可点击并生效', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: canvasPreset },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div class="ant-space"><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
      attachTo: document.body,
    })
    const zoomText = () => wrapper.find('[data-testid="canvas-zoom-value"]').text()

    await wrapper.find('[data-testid="canvas-reset-zoom"]').trigger('click')
    expect(zoomText()).toBe('100%')

    await wrapper.find('[data-testid="canvas-zoom-in"]').trigger('click')
    expect(zoomText()).toBe('110%')

    await wrapper.find('[data-testid="canvas-zoom-out"]').trigger('click')
    expect(zoomText()).toBe('100%')

    const viewport = wrapper.find('.canvas-viewport').element as HTMLElement
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 1000 })
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 800 })
    await wrapper.find('[data-testid="canvas-fit-view"]').trigger('click')
    expect(zoomText()).toBe('112%')

    wrapper.unmount()
  })

  it('拖动画布空白区域时应平移视口', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: canvasPreset },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
      attachTo: document.body,
    })
    const viewport = wrapper.find('.canvas-viewport')
    const element = viewport.element as HTMLElement
    element.scrollLeft = 120
    element.scrollTop = 80

    element.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 200,
      clientY: 160,
      pointerId: 1,
    }))
    await nextTick()
    element.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      clientX: 160,
      clientY: 120,
      pointerId: 1,
    }))
    await nextTick()

    expect(element.scrollLeft).toBe(160)
    expect(element.scrollTop).toBe(120)
    expect(wrapper.find('.workflow-canvas-board').classes()).toContain('is-panning')

    element.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
    }))
    await nextTick()
    expect(wrapper.find('.workflow-canvas-board').classes()).not.toContain('is-panning')
  })

  it('Ctrl 加滚轮时只缩放画布并阻止浏览器默认缩放', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: canvasPreset },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: 100,
    })

    wrapper.find('.canvas-viewport').element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.find('.zoom-value').text()).toBe('90%')
  })

  it('拖动节点端口到目标节点时应发出语义连线事件', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: canvasPreset },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    await wrapper.find('[data-node-port="source-output"]').trigger('pointerdown')
    await wrapper.find('[data-node-port="target-input"]').trigger('pointerup')

    expect(wrapper.emitted('add-edge')?.[0]).toEqual([
      {
        source: 'source',
        target: 'target',
        artifactType: 'binding_pocket@1',
      },
    ])
  })

  it('点击连线删除控件时应发出删除连线事件', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: {
          ...canvasPreset,
          edges: [{ id: 'edge-source-target', source: 'source', target: 'target', artifactType: 'pocket_pdb' }],
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    await wrapper.find('[data-edge-delete="edge-source-target"]').trigger('click')

    expect(wrapper.emitted('delete-edge')?.[0]).toEqual(['edge-source-target'])
  })

  it('标准产物连线应显示输出槽到输入槽的自动绑定关系', () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: {
          ...canvasPreset,
          nodes: [
            {
              ...canvasPreset.nodes[0]!,
              outputArtifactSlots: [{ name: 'protein', type: 'protein_structure@1', cardinality: 'one', required: true }],
              producedOutputTypes: ['protein_structure@1'],
            },
            {
              ...canvasPreset.nodes[1]!,
              inputArtifactSlots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
              requiredInputTypes: ['protein_structure@1'],
            },
          ],
          edges: [{ id: 'edge-source-target', source: 'source', target: 'target', artifactType: 'protein_structure@1' }],
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    expect(wrapper.text()).toContain('protein -> protein · protein_structure@1')
  })


  it('工具拖放到画布时应按落点创建节点', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: { preset: { ...canvasPreset, nodes: [], edges: [] } },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })
    const surface = wrapper.find('.canvas-surface').element as HTMLElement
    surface.getBoundingClientRect = () => ({
      left: 100,
      top: 50,
      width: 600,
      height: 400,
      right: 700,
      bottom: 450,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    })

    await wrapper.find('.canvas-viewport').trigger('drop', {
      clientX: 260,
      clientY: 170,
      dataTransfer: { getData: (type: string) => type === 'application/x-workflow-tool' ? 'pocket-explorer' : '' },
    })

    expect(wrapper.emitted('add-tool-node')?.[0]).toEqual([{ toolSlug: 'pocket-explorer', position: { x: 160, y: 120 } }])
  })

  it('画布视口尺寸不应跟随远端节点坐标扩展', () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: {
          ...canvasPreset,
          nodes: [
            { ...canvasPreset.nodes[0]!, position: { x: 40, y: 80 } },
            { ...canvasPreset.nodes[1]!, position: { x: 6000, y: 4000 } },
          ],
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    expect(wrapper.find('.canvas-stage').attributes('style')).toContain('width: 6516px')
    expect(wrapper.find('.workflow-canvas-board').attributes('style')).toContain('width: 100%')
    expect(wrapper.find('.workflow-canvas-board').attributes('style')).toContain('flex: 1 1 auto')
  })

  it('同一画布只为当前选中节点渲染紧凑可视化', async () => {
    const wrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: canvasPreset,
        activeNodeId: 'source',
        taskByNode: {
          source: {
            id: 'task-source',
            status: 'success',
            progress: 100,
            output_files: [{ id: 'source-file', filename: 'pocket.pdb', url: '/source-file' }],
          } as never,
          target: {
            id: 'task-target',
            status: 'success',
            progress: 100,
            output_files: [{ id: 'target-file', filename: 'ligand.sdf', url: '/target-file' }],
          } as never,
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: {
            emits: ['click'],
            template: '<button @click="$emit(\'click\', $event)"><slot /></button>',
          },
          AEmpty: true,
          AModal: true,
          AProgress: true,
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ResultVisualizationPanel: {
            props: ['variant', 'task'],
            template: '<div data-testid="visualization" :data-variant="variant" :data-task-id="task.id" />',
          },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })

    const visualizations = wrapper.findAll('[data-testid="visualization"]')
    expect(visualizations).toHaveLength(1)
    expect(visualizations.every(item => item.attributes('data-variant') === 'compact')).toBe(true)
    expect(visualizations[0]?.attributes('data-task-id')).toBe('task-source')
    expect(wrapper.findAll('[data-testid="deferred-preview"]')).toHaveLength(1)

    await wrapper.setProps({ activeNodeId: 'target' })

    const selectedVisualization = wrapper.find('[data-testid="visualization"]')
    expect(selectedVisualization.attributes('data-task-id')).toBe('task-target')
    expect(wrapper.findAll('[data-testid="visualization"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="deferred-preview"]')).toHaveLength(1)
  })

  it('连线时应归一化语义别名并拒绝不兼容的类型连接', async () => {
    const aliasWrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: {
          ...canvasPreset,
          nodes: [
            {
              id: 'source',
              type: 'input',
              titleKey: 'Protein',
              position: { x: 40, y: 80 },
              producedOutputTypes: ['protein_pdb'],
            },
            {
              id: 'target',
              type: 'tool',
              titleKey: 'Pocket',
              position: { x: 560, y: 80 },
              requiredInputTypes: ['protein_structure@1'],
            },
          ],
          edges: [],
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: { template: '<button><slot /></button>' },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })
    await aliasWrapper.find('[data-node-port="source-output"]').trigger('pointerdown')
    await aliasWrapper.find('[data-node-port="target-input"]').trigger('pointerup')
    expect(aliasWrapper.emitted('add-edge')?.[0]).toEqual([
      { source: 'source', target: 'target', artifactType: 'protein_structure@1' },
    ])

    const incompatibleWrapper = mount(WorkflowCanvasBoard, {
      props: {
        preset: {
          ...canvasPreset,
          nodes: [
            {
              id: 'source',
              type: 'input',
              titleKey: 'Protein',
              position: { x: 40, y: 80 },
              producedOutputTypes: ['protein_structure@1'],
            },
            {
              id: 'target',
              type: 'tool',
              titleKey: 'ADMET',
              position: { x: 560, y: 80 },
              requiredInputTypes: ['molecule_table@1'],
            },
          ],
          edges: [],
        },
      },
      global: {
        plugins: [i18n],
        stubs: {
          AButton: { template: '<button><slot /></button>' },
          ASpace: { template: '<div><slot /></div>' },
          ATag: { template: '<span><slot /></span>' },
          ZoomInOutlined: true,
          ZoomOutOutlined: true,
        },
      },
    })
    await incompatibleWrapper.find('[data-node-port="source-output"]').trigger('pointerdown')
    await incompatibleWrapper.find('[data-node-port="target-input"]').trigger('pointerup')
    expect(incompatibleWrapper.emitted('add-edge')).toBeUndefined()
  })

})
