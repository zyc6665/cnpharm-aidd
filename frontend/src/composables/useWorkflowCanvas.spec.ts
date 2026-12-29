import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n from '@/locales'
import { useArtifactsStore, useToolsStore, useWorkflowStore } from '@/stores'
import { useWorkflowCanvas } from './useWorkflowCanvas'

function mountCanvasHarness() {
  const exposed = {} as ReturnType<typeof useWorkflowCanvas> & {
    workflowStore: ReturnType<typeof useWorkflowStore>
    toolsStore: ReturnType<typeof useToolsStore>
  }
  const Harness = defineComponent({
    setup() {
      const workflowStore = useWorkflowStore()
      const toolsStore = useToolsStore()
      const artifactsStore = useArtifactsStore()
      Object.assign(exposed, useWorkflowCanvas({ workflowStore, toolsStore, artifactsStore }), {
        workflowStore,
        toolsStore
      })
      return () => null
    }
  })

  mount(Harness, { global: { plugins: [createPinia(), i18n] } })
  return exposed
}

describe('useWorkflowCanvas', () => {
  it('uses one normalizer for workbench and workflow tool sources', () => {
    const source = readFileSync(resolve('src/composables/useWorkflowCanvas.ts'), 'utf8')

    expect(source).toContain('function normalizeWorkflowTool')
    expect(source.match(/deriveArtifactSlotsFromToolContract\(tool\.contract\)/g) ?? []).toHaveLength(1)
  })

  it('画布预设下拉应提供自由画布并全部显示本地化名称', () => {
    const canvas = mountCanvasHarness()
    const options = canvas.canvasPresetOptions.value

    expect(options[0]).toEqual({ value: 'free-canvas', label: '自由画布' })
    expect(options.some(option => option.value === 'free-canvas')).toBe(true)
    expect(options.every(option => !option.label.startsWith('workflow.'))).toBe(true)
    expect(options.map(option => option.label)).not.toContain('free-canvas')
  })

  it('does not expose unused graph lookup helpers', () => {
    const source = readFileSync(resolve('src/composables/useWorkflowCanvas.ts'), 'utf8')

    expect(source).not.toContain('function resolveToolForNode')
    expect(source).not.toContain('function resolveDownstreamNodeIds')
  })

  it('添加工具节点时应从工具契约带入语义输入输出并归一化别名', () => {
    const canvas = mountCanvasHarness()
    canvas.toolsStore.workbenchGroups = [
      {
        id: 'aidd',
        name: 'AIDD',
        slug: 'aidd',
        sort_order: 1,
        tools: [
          {
            id: 'tool-1',
            name: 'Pocket Explorer',
            slug: 'pocket-explorer',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: {
              contract_version: '1.0',
              slug: 'pocket-explorer',
              name: 'Pocket Explorer',
              status: 'published',
              executor: { type: 'ssh' },
              schema: {
                input: { type: 'object', properties: {} },
                output: { type: 'object', properties: {} }
              },
              capability: {
                enabled: true,
                inputs: [{ semantic_type: 'protein_structure', field: 'protein' }],
                outputs: [{ semantic_type: 'pocket_structure', source: 'output_files' }],
                defaults: {}
              },
              artifacts: {
                inputs: [{ name: 'protein', type: 'protein_structure@1', required: true }],
                outputs: [
                  {
                    name: 'pocket',
                    type: 'binding_pocket@1',
                    cardinality: 'one',
                    required: true
                  }
                ]
              },
              validation: { status: 'valid', errors: [] }
            }
          }
        ]
      }
    ] as never

    canvas.handleAddToolNode('pocket-explorer')

    const nodes = canvas.workflowStore.canvasNodes
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.requiredInputTypes).toEqual(['protein_structure@1'])
    expect(nodes[0]?.producedOutputTypes).toEqual(['binding_pocket@1'])
    expect(nodes[0]?.inputArtifactSlots).toEqual([
      { name: 'protein', type: 'protein_structure@1', required: true }
    ])
    expect(nodes[0]?.outputArtifactSlots).toEqual([
      { name: 'pocket', type: 'binding_pocket@1', cardinality: 'one', required: true }
    ])

    expect(canvas.buildCurrentWorkflowDefinition().nodes[0]).toMatchObject({
      artifact_input_slots: [{ name: 'protein', type: 'protein_structure@1', required: true }],
      artifact_inputs: {
        protein: 'workflow_input:protein_structure@1'
      },
      artifact_outputs: [
        { name: 'pocket', type: 'binding_pocket@1', cardinality: 'one', required: true }
      ]
    })
  })

  it('重新选择工具时应使用工具库名称更新节点展示信息，而不是显示 slug', () => {
    const canvas = mountCanvasHarness()
    canvas.toolsStore.workbenchGroups = [
      {
        id: 'structure-preparation',
        name: '蛋白与配体预处理',
        slug: 'structure-preparation',
        sort_order: 2,
        tools: [
          {
            id: 'tool-protein-preparation',
            name: 'Protein Preparation',
            slug: 'protein-preparation',
            description: '使用开源组件完成蛋白结构预处理。',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: null,
          },
        ],
      },
    ] as never
    canvas.workflowStore.$patch({
      hasCanvasOverride: true,
      canvasNodes: [
        {
          id: 'protein-preparation-node',
          type: 'tool',
          titleKey: 'protein-preparation',
          descriptionKey: 'protein-preparation',
          toolSlugs: ['protein-preparation'],
          recommendedToolSlug: 'protein-preparation',
          position: { x: 0, y: 0 },
        },
      ],
    })

    canvas.handleNodeToolSelect('protein-preparation-node', 'protein-preparation')

    expect(canvas.workflowStore.canvasNodes[0]).toMatchObject({
      titleKey: 'Protein Preparation',
      descriptionKey: '使用开源组件完成蛋白结构预处理。',
    })
  })

  it('工具库异步加载后应回填已有节点的工具名称', async () => {
    const canvas = mountCanvasHarness()
    canvas.workflowStore.$patch({
      hasCanvasOverride: true,
      canvasNodes: [
        {
          id: 'fetch-pdb-node',
          type: 'tool',
          titleKey: 'builtin-fetch-pdb',
          descriptionKey: 'builtin-fetch-pdb',
          toolSlugs: ['builtin-fetch-pdb'],
          recommendedToolSlug: 'builtin-fetch-pdb',
          position: { x: 0, y: 0 },
        },
      ],
    })

    canvas.toolsStore.workbenchGroups = [
      {
        id: 'data-acquisition',
        name: '数据获取',
        slug: 'data-acquisition',
        sort_order: 0,
        tools: [
          {
            id: 'tool-fetch-pdb',
            name: 'Fetch PDB Structure',
            slug: 'builtin-fetch-pdb',
            description: '从 RCSB PDB 获取蛋白结构。',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: null,
          },
        ],
      },
    ] as never
    await nextTick()

    expect(canvas.workflowStore.canvasNodes[0]).toMatchObject({
      titleKey: 'Fetch PDB Structure',
      descriptionKey: '从 RCSB PDB 获取蛋白结构。',
    })
  })

  it('新增标准产物类型的模型不需要前端硬编码也能生成工作流节点契约', () => {
    const canvas = mountCanvasHarness()
    canvas.toolsStore.workbenchGroups = [
      {
        id: 'cryoem',
        name: 'CryoEM',
        slug: 'cryoem',
        sort_order: 1,
        tools: [
          {
            id: 'tool-cryo-fit',
            name: 'CryoEM Fit',
            slug: 'cryoem-fit',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: {
              contract_version: '1.0',
              slug: 'cryoem-fit',
              name: 'CryoEM Fit',
              status: 'published',
              executor: { type: 'ssh_job' },
              schema: { input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } },
              capability: { enabled: true, inputs: [], outputs: [], defaults: {} },
              artifacts: {
                inputs: [{ name: 'map', type: 'cryoem_map@1', required: true }],
                outputs: [
                  { name: 'fit_report', type: 'model_fit_report@1', cardinality: 'one', required: true }
                ]
              },
              validation: { status: 'valid', errors: [] }
            }
          }
        ]
      }
    ] as never

    canvas.handleAddToolNode('cryoem-fit')

    const node = canvas.workflowStore.canvasNodes[0]
    expect(node?.requiredInputTypes).toEqual(['cryoem_map@1'])
    expect(node?.producedOutputTypes).toEqual(['model_fit_report@1'])
    expect(canvas.buildCurrentWorkflowDefinition().nodes[0]).toMatchObject({
      artifact_input_slots: [{ name: 'map', type: 'cryoem_map@1', required: true }],
      artifact_inputs: { map: 'workflow_input:cryoem_map@1' },
      artifact_outputs: [
        { name: 'fit_report', type: 'model_fit_report@1', cardinality: 'one', required: true }
      ]
    })
  })

  it('应将条件、批量和循环节点序列化为后端控制流定义', () => {
    const canvas = mountCanvasHarness()
    canvas.workflowStore.$patch({
      hasCanvasOverride: true,
      canvasNodes: [
        {
          id: 'condition-score-gate',
          type: 'condition',
          titleKey: 'Score gate',
          position: { x: 240, y: 120 },
          expression: { op: '<=', left: 'node:docking:score', right: -8 },
        },
        {
          id: 'map-admet',
          type: 'map',
          titleKey: 'Batch ADMET',
          position: { x: 480, y: 120 },
          over: 'workflow_input:smiles_csv',
          max_parallelism: 4,
        },
        {
          id: 'loop-optimize',
          type: 'loop',
          titleKey: 'Lead optimize loop',
          position: { x: 720, y: 120 },
          max_iterations: 6,
          convergence_condition: { op: '<=', left: 'node:docking:score', right: -9 },
          body: [
            {
              id: 'loop-body-generate',
              type: 'tool',
              titleKey: 'Generate',
              position: { x: 0, y: 0 },
              toolSlugs: ['test-molecule-generation'],
              recommendedToolSlug: 'test-molecule-generation',
            },
          ],
        },
      ],
      canvasEdges: [],
    })

    expect(canvas.buildCurrentWorkflowDefinition().nodes).toEqual([
      expect.objectContaining({
        id: 'condition-score-gate',
        kind: 'condition',
        type: 'condition',
        expression: { op: '<=', left: 'node:docking:score', right: -8 },
      }),
      expect.objectContaining({
        id: 'map-admet',
        kind: 'map',
        type: 'map',
        over: 'workflow_input:smiles_csv',
        max_parallelism: 4,
      }),
      expect.objectContaining({
        id: 'loop-optimize',
        kind: 'loop',
        type: 'loop',
        max_iterations: 6,
        convergence_condition: { op: '<=', left: 'node:docking:score', right: -9 },
        body: [expect.objectContaining({ id: 'loop-body-generate', kind: 'tool' })],
      }),
    ])
  })

  it('分子库 ADMET 筛选预设保存时应保留标准 Artifact slot 绑定与默认筛选参数', () => {
    const canvas = mountCanvasHarness()
    canvas.handleCanvasPresetChange('library-admet-screening-template')

    const definition = canvas.buildCurrentWorkflowDefinition()
    const nodesById = new Map(definition.nodes.map(node => [node.id, node]))

    expect(nodesById.get('input-molecule-table')).toMatchObject({ kind: 'input', type: 'input' })
    expect(nodesById.get('input-molecule-table')?.tool_slug).toBeUndefined()
    expect(nodesById.get('tool-rdkit-properties')).toMatchObject({
      tool_slug: 'rdkit-properties',
      artifact_inputs: { molecules: 'workflow_input:molecule_table@1' },
      artifact_outputs: [
        { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
        { name: 'report', type: 'run_report@1', cardinality: 'one', required: false },
      ],
      params: expect.objectContaining({
        enable_filter: true,
        max_mw: 500,
        max_logp: 5,
      }),
    })
    expect(nodesById.get('tool-molp-pc-admet')).toMatchObject({
      tool_slug: 'molp-pc-property-prediction',
      artifact_inputs: { smiles_csv: 'node:tool-rdkit-properties:properties' },
      artifact_outputs: [
        { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
        { name: 'report', type: 'run_report@1', cardinality: 'one', required: true },
      ],
      params: expect.objectContaining({
        task_groups: ['Absorption', 'Distribution', 'Metabolism', 'Excretion', 'Toxicology'],
      }),
    })
    expect(nodesById.get('tool-docking')).toMatchObject({
      tool_slug: 'autodock-vina-docking',
      artifact_inputs: expect.objectContaining({
        protein_pdb: 'node:tool-protein-preparation:prepared_protein',
        ligand_smiles: 'node:tool-molp-pc-admet:properties',
      }),
    })
    expect(nodesById.get('result-summary')).toMatchObject({ kind: 'result', type: 'result' })
    expect(nodesById.get('result-summary')?.tool_slug).toBeUndefined()

    // 验证用户覆盖默认参数后不会被重新写回
    canvas.workflowStore.setNodeFormDraft('tool-rdkit-properties', {
      enable_filter: true,
      max_mw: 420,
    })
    const updated = new Map(
      canvas.buildCurrentWorkflowDefinition().nodes.map(node => [node.id, node])
    )
    expect(updated.get('tool-rdkit-properties')?.params).toMatchObject({
      enable_filter: true,
      max_mw: 420,
    })
  })

  it('片段衍生与模板对接预设应默认启用 GNINA template_dock 并绑定共晶母核', () => {
    const canvas = mountCanvasHarness()
    canvas.handleCanvasPresetChange('fragment-template-docking-template')

    const definition = canvas.buildCurrentWorkflowDefinition()
    const nodesById = new Map(definition.nodes.map(node => [node.id, node]))

    expect(nodesById.get('tool-template-docking')).toMatchObject({
      tool_slug: 'gnina-docking',
      params: expect.objectContaining({
        mode: 'template_dock',
        max_core_rmsd: 2.0,
        template_num_confs: 10,
      }),
      artifact_inputs: expect.objectContaining({
        protein_pdb: 'node:tool-protein-preparation:prepared_protein',
        template_ligand: 'node:tool-protein-preparation:extracted_ligand',
        ligand_sdf: 'node:tool-fragment-generation:ligands',
      }),
    })
  })

  it('可选输入槽没有连入边时不应强制生成 workflow_input 必填要求', () => {
    const canvas = mountCanvasHarness()
    canvas.toolsStore.workbenchGroups = [
      {
        id: 'docking',
        name: 'Docking',
        slug: 'docking',
        sort_order: 1,
        tools: [
          {
            id: 'tool-vina',
            name: 'AutoDock Vina',
            slug: 'autodock-vina-docking',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: {
              contract_version: '1.0',
              slug: 'autodock-vina-docking',
              name: 'AutoDock Vina',
              status: 'published',
              executor: { type: 'k8s_job' },
              schema: { input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } },
              capability: { enabled: true, inputs: [], outputs: [], defaults: {} },
              artifacts: {
                inputs: [
                  { name: 'protein_pdb', type: 'protein_structure@1', required: true },
                  { name: 'ligand_sdf', type: 'ligand_structure@1', required: false },
                  { name: 'ligand_smiles', type: 'molecule_table@1', required: false },
                  { name: 'binding_pocket', type: 'binding_pocket@1', required: false },
                ],
                outputs: [
                  { name: 'docking_results', type: 'molecule_table@1', cardinality: 'one', required: true },
                ],
              },
              validation: { status: 'valid', errors: [] },
            },
          },
        ],
      },
    ] as never

    canvas.handleAddToolNode('autodock-vina-docking')

    const defNode = canvas.buildCurrentWorkflowDefinition().nodes[0]
    expect(defNode?.artifact_inputs).toEqual({
      protein_pdb: 'workflow_input:protein_structure@1',
    })
    expect(canvas.workflowInputRequirements.value).toEqual(['protein_structure@1'])
  })

  it('应一键插入准备节点并把原始连线重连到准备节点', () => {
    const canvas = mountCanvasHarness()
    canvas.toolsStore.workbenchGroups = [
      {
        id: 'aidd',
        name: 'AIDD',
        slug: 'aidd',
        sort_order: 1,
        tools: [
          {
            id: 'tool-prepare',
            name: 'Protein Preparation',
            slug: 'protein-preparation',
            status: 'published',
            is_recommended: true,
            sort_order: 1,
            contract: {
              contract_version: '1.0',
              slug: 'protein-preparation',
              name: 'Protein Preparation',
              status: 'published',
              executor: { type: 'builtin' },
              schema: { input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } },
              capability: { enabled: true, inputs: [], outputs: [], defaults: {} },
              artifacts: {
                inputs: [{ name: 'protein', type: 'protein_structure@1', required: true }],
                outputs: [{ name: 'prepared_protein', type: 'protein_structure@1', cardinality: 'one', required: true }],
              },
              validation: { status: 'valid', errors: [] },
            },
          },
        ],
      },
    ] as never
    canvas.workflowStore.$patch({
      hasCanvasOverride: true,
      canvasNodes: [
        {
          id: 'fetch-pdb',
          type: 'tool',
          titleKey: 'Fetch PDB',
          position: { x: 0, y: 0 },
          producedOutputTypes: ['protein_structure@1'],
        },
        {
          id: 'dock',
          type: 'tool',
          titleKey: 'Dock',
          position: { x: 420, y: 0 },
          requiredInputTypes: ['protein_structure@1'],
          inputArtifactSlots: [
            {
              name: 'receptor',
              type: 'protein_structure@1',
              required: true,
              readinessPolicy: 'require_receptor',
              suggestedPreparationTool: 'protein-preparation',
            },
          ],
        },
      ],
      canvasEdges: [
        { id: 'edge-fetch-dock', source: 'fetch-pdb', target: 'dock', artifactType: 'protein_structure@1' },
      ],
    })

    expect(canvas.workflowRepairableCount.value).toBe(1)

    canvas.handleApplyWorkflowAutoRepair()

    const repairNode = canvas.workflowStore.canvasNodes.find(
      node => node.recommendedToolSlug === 'protein-preparation'
    )
    expect(repairNode).toBeDefined()
    expect(canvas.workflowStore.canvasEdges).not.toContainEqual(expect.objectContaining({ id: 'edge-fetch-dock' }))
    expect(canvas.workflowStore.canvasEdges).toContainEqual(expect.objectContaining({
      source: 'fetch-pdb',
      target: repairNode?.id,
      artifactType: 'protein_structure@1',
    }))
    expect(canvas.workflowStore.canvasEdges).toContainEqual(expect.objectContaining({
      source: repairNode?.id,
      target: 'dock',
      artifactType: 'protein_structure@1',
    }))
    expect(canvas.buildCurrentWorkflowDefinition().nodes.find(node => node.id === 'dock')).toMatchObject({
      artifact_inputs: {
        receptor: `node:${repairNode?.id}:prepared_protein`,
      },
    })
  })

  it('片段衍生与模板对接预设将共晶母核与衍生配体分别绑定到 template_ligand 与 ligand_sdf', () => {
    const canvas = mountCanvasHarness()
    canvas.handleCanvasPresetChange('fragment-template-docking-template')

    const definition = canvas.buildCurrentWorkflowDefinition()
    const dockingNode = definition.nodes.find(node => node.id === 'tool-template-docking')
    const generationNode = definition.nodes.find(node => node.id === 'tool-fragment-generation')

    expect(generationNode?.artifact_inputs).toMatchObject({
      protein_pdb: 'node:tool-protein-preparation:prepared_protein',
      ref_ligand: 'node:tool-protein-preparation:extracted_ligand',
    })
    expect(dockingNode?.artifact_inputs).toMatchObject({
      protein_pdb: 'node:tool-protein-preparation:prepared_protein',
      template_ligand: 'node:tool-protein-preparation:extracted_ligand',
      ligand_sdf: 'node:tool-fragment-generation:ligands',
    })
    const dockingInputs = dockingNode?.artifact_inputs as Record<string, string> | undefined
    expect(dockingInputs?.template_ligand).not.toBe(dockingInputs?.ligand_sdf)
    expect(dockingNode?.params).toMatchObject({
      mode: 'template_dock',
      max_core_rmsd: 2.0,
      template_num_confs: 10,
    })
  })

  it('切换预设不会覆盖用户已修改的节点参数草稿', async () => {
    const canvas = mountCanvasHarness()
    canvas.handleCanvasPresetChange('fragment-template-docking-template')
    await nextTick()

    canvas.workflowStore.setNodeFormDraft('tool-template-docking', {
      mode: 'template_dock',
      max_core_rmsd: 1.2,
      template_num_confs: 15,
    })

    canvas.handleCanvasPresetChange('library-admet-screening-template')
    await nextTick()
    canvas.handleCanvasPresetChange('fragment-template-docking-template')
    await nextTick()

    expect(canvas.workflowStore.nodeFormDrafts['tool-template-docking']).toEqual({
      mode: 'template_dock',
      max_core_rmsd: 1.2,
      template_num_confs: 15,
    })
  })
})
