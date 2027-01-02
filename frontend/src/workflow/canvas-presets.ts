import type { WorkflowCanvasEdge, WorkflowCanvasNode, WorkflowCanvasPreset } from './canvas-types'

export const FREE_WORKFLOW_CANVAS_PRESET: WorkflowCanvasPreset = {
  id: 'free-canvas',
  kind: 'free',
  nameKey: 'workflow.canvas.freeFlowName',
  descriptionKey: 'workflow.canvas.freeFlowDescription',
  nodes: [],
  edges: []
}

// 卡片渲染尺寸为 420×340，预设布局统一使用 ≥520px 列距、≥420px 行距，确保切换任意预设均无重叠。
const COL = [40, 560, 1080, 1600, 2120, 2640, 3160] as const
const ROW = [60, 480] as const

const DEFAULT_RDKIT_FILTER_PARAMS: Record<string, unknown> = {
  enable_filter: true,
  max_mw: 500,
  max_logp: 5,
  max_tpsa: 140,
  max_hbd: 5,
  max_hba: 10,
  min_qed: 0.3,
  max_lipinski_violations: 1
}

const DEFAULT_ADMET_PARAMS: Record<string, unknown> = {
  task_groups: ['Absorption', 'Distribution', 'Metabolism', 'Excretion', 'Toxicology']
}

const DEFAULT_PROTEIN_PREP_PARAMS: Record<string, unknown> = {
  ph: 7.4,
  remove_water: true,
  extract_ligands: true
}

const DEFAULT_TEMPLATE_DOCKING_PARAMS: Record<string, unknown> = {
  mode: 'template_dock',
  max_core_rmsd: 2.0,
  template_num_confs: 10
}

const WORKFLOW_NODE_LIBRARY = {
  inputProtein: {
    id: 'input-protein',
    type: 'input',
    titleKey: 'workflow.nodes.inputProtein.title',
    descriptionKey: 'workflow.nodes.inputProtein.description',
    position: { x: COL[0], y: ROW[0] },
    producedOutputTypes: ['protein_structure@1']
  },
  inputMoleculeTable: {
    id: 'input-molecule-table',
    type: 'input',
    titleKey: 'workflow.nodes.inputMoleculeTable.title',
    descriptionKey: 'workflow.nodes.inputMoleculeTable.description',
    position: { x: COL[0], y: ROW[0] },
    producedOutputTypes: ['molecule_table@1']
  },
  proteinPreparation: {
    id: 'tool-protein-preparation',
    type: 'tool',
    toolSlugs: ['protein-preparation'],
    recommendedToolSlug: 'protein-preparation',
    titleKey: 'workflow.nodes.proteinPreparation.title',
    descriptionKey: 'workflow.nodes.proteinPreparation.description',
    position: { x: COL[1], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['protein_structure@1', 'ligand_structure@1'],
    inputArtifactSlots: [
      { name: 'protein', type: 'protein_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'prepared_protein', type: 'protein_structure@1', cardinality: 'one', required: true },
      { name: 'extracted_ligand', type: 'ligand_structure@1', cardinality: 'one', required: false }
    ],
    defaultParameters: DEFAULT_PROTEIN_PREP_PARAMS
  },
  pocketExploration: {
    id: 'tool-pocket-exploration',
    type: 'tool',
    stepKey: 'pocketExploration',
    toolSlugs: ['lvpocket-pocket-prediction'],
    recommendedToolSlug: 'lvpocket-pocket-prediction',
    titleKey: 'home.workflow.items.pocketExploration.title',
    descriptionKey: 'home.workflow.items.pocketExploration.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['binding_pocket@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein', type: 'protein_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'pocket', type: 'binding_pocket@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  moleculeGeneration: {
    id: 'tool-molecule-generation',
    type: 'tool',
    stepKey: 'moleculeGenerationOrVirtualScreening',
    toolSlugs: ['lddm-pocket-ligand-generation', 'pocket2mol-pocket-ligand-generation'],
    recommendedToolSlug: 'lddm-pocket-ligand-generation',
    titleKey: 'home.workflow.items.moleculeGenerationOrVirtualScreening.title',
    descriptionKey: 'home.workflow.items.moleculeGenerationOrVirtualScreening.description',
    position: { x: COL[3], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'ligand_structure@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'pocket', type: 'binding_pocket@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'molecules', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'ligands', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  fragmentGeneration: {
    id: 'tool-fragment-generation',
    type: 'tool',
    stepKey: 'moleculeGenerationOrVirtualScreening',
    toolSlugs: ['lddm-pocket-ligand-generation', 'pocketxmol-pocket-ligand-generation'],
    recommendedToolSlug: 'lddm-pocket-ligand-generation',
    titleKey: 'workflow.nodes.fragmentGeneration.title',
    descriptionKey: 'workflow.nodes.fragmentGeneration.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'ligand_structure@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'ref_ligand', type: 'ligand_structure@1', required: false },
      { name: 'pocket', type: 'binding_pocket@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'molecules', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'ligands', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  docking: {
    id: 'tool-docking',
    type: 'tool',
    stepKey: 'molecularDockingAndAffinityPrediction',
    toolSlugs: ['autodock-vina-docking', 'gnina-docking'],
    recommendedToolSlug: 'autodock-vina-docking',
    titleKey: 'home.workflow.items.molecularDockingAndAffinityPrediction.title',
    descriptionKey: 'home.workflow.items.molecularDockingAndAffinityPrediction.description',
    position: { x: COL[4], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'ligand_structure@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'ligand_sdf', type: 'ligand_structure@1', required: false },
      { name: 'ligand_smiles', type: 'molecule_table@1', required: false },
      { name: 'binding_pocket', type: 'binding_pocket@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'docking_results', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'docked_poses', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  templateDocking: {
    id: 'tool-template-docking',
    type: 'tool',
    stepKey: 'molecularDockingAndAffinityPrediction',
    toolSlugs: ['gnina-docking', 'autodock-vina-docking'],
    recommendedToolSlug: 'gnina-docking',
    titleKey: 'workflow.nodes.templateDocking.title',
    descriptionKey: 'workflow.nodes.templateDocking.description',
    position: { x: COL[3], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'ligand_structure@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'ligand_sdf', type: 'ligand_structure@1', required: false },
      { name: 'template_ligand', type: 'ligand_structure@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'docking_results', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'docked_poses', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ],
    defaultParameters: DEFAULT_TEMPLATE_DOCKING_PARAMS
  },
  rdkitProperties: {
    id: 'tool-rdkit-properties',
    type: 'tool',
    toolSlugs: ['rdkit-properties'],
    recommendedToolSlug: 'rdkit-properties',
    titleKey: 'workflow.nodes.rdkitProperties.title',
    descriptionKey: 'workflow.nodes.rdkitProperties.description',
    position: { x: COL[4], y: ROW[1] },
    requiredInputTypes: ['molecule_table@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'molecules', type: 'molecule_table@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ],
    defaultParameters: DEFAULT_RDKIT_FILTER_PARAMS
  },
  molpPcAdmet: {
    id: 'tool-molp-pc-admet',
    type: 'tool',
    stepKey: 'propertyPrediction',
    toolSlugs: ['molp-pc-property-prediction'],
    recommendedToolSlug: 'molp-pc-property-prediction',
    titleKey: 'workflow.nodes.molpPcAdmet.title',
    descriptionKey: 'workflow.nodes.molpPcAdmet.description',
    position: { x: COL[5], y: ROW[1] },
    requiredInputTypes: ['molecule_table@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'smiles_csv', type: 'molecule_table@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: true }
    ],
    defaultParameters: DEFAULT_ADMET_PARAMS
  },
  resultSummary: {
    id: 'result-summary',
    type: 'result',
    titleKey: 'workflow.nodes.resultSummary.title',
    descriptionKey: 'workflow.nodes.resultSummary.description',
    position: { x: COL[6], y: ROW[0] },
    requiredInputTypes: ['molecule_table@1', 'run_report@1']
  }
} as const satisfies Record<string, WorkflowCanvasNode>

function cloneParameters(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value] : value
    ])
  )
}

function cloneNode(
  node: WorkflowCanvasNode,
  positionOverride?: { x: number; y: number }
): WorkflowCanvasNode {
  return {
    ...node,
    position: positionOverride ? { ...positionOverride } : { ...node.position },
    toolSlugs: node.toolSlugs ? [...node.toolSlugs] : undefined,
    requiredInputTypes: node.requiredInputTypes ? [...node.requiredInputTypes] : undefined,
    producedOutputTypes: node.producedOutputTypes ? [...node.producedOutputTypes] : undefined,
    inputArtifactSlots: node.inputArtifactSlots
      ? node.inputArtifactSlots.map(slot => ({ ...slot }))
      : undefined,
    outputArtifactSlots: node.outputArtifactSlots
      ? node.outputArtifactSlots.map(slot => ({ ...slot }))
      : undefined,
    defaultParameters: node.defaultParameters
      ? cloneParameters(node.defaultParameters)
      : undefined
  }
}

function createEdge(
  id: string,
  source: string,
  target: string,
  artifactType: WorkflowCanvasEdge['artifactType'],
  targetSlot?: string
): WorkflowCanvasEdge {
  return targetSlot
    ? { id, source, target, artifactType, targetSlot }
    : { id, source, target, artifactType }
}

function createCanvasPreset(input: {
  id: string
  kind: WorkflowCanvasPreset['kind']
  nameKey: string
  descriptionKey: string
  nodeKeys: Array<keyof typeof WORKFLOW_NODE_LIBRARY>
  edges: WorkflowCanvasEdge[]
  positions?: Partial<Record<keyof typeof WORKFLOW_NODE_LIBRARY, { x: number; y: number }>>
}): WorkflowCanvasPreset {
  return {
    id: input.id,
    kind: input.kind,
    nameKey: input.nameKey,
    descriptionKey: input.descriptionKey,
    nodes: input.nodeKeys.map((nodeKey) =>
      cloneNode(WORKFLOW_NODE_LIBRARY[nodeKey], input.positions?.[nodeKey])
    ),
    edges: input.edges.map((edge) => ({ ...edge }))
  }
}

/**
 * 1. 从头设计与成药性评估：
 * 靶点蛋白 → 蛋白准备 → 口袋预测 → 分子生成 → 并行（分子对接 / RDKit 理化筛选 → MolP-PC ADMET）→ 综合汇总
 */
export const DE_NOVO_DESIGN_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'aidd-template',
  kind: 'aidd',
  nameKey: 'workflow.canvasPresets.presets.deNovoDesign.name',
  descriptionKey: 'workflow.canvasPresets.presets.deNovoDesign.description',
  nodeKeys: [
    'inputProtein',
    'proteinPreparation',
    'pocketExploration',
    'moleculeGeneration',
    'docking',
    'rdkitProperties',
    'molpPcAdmet',
    'resultSummary'
  ],
  edges: [
    createEdge('edge-denovo-protein-prep', 'input-protein', 'tool-protein-preparation', 'protein_structure@1'),
    createEdge('edge-denovo-prep-pocket', 'tool-protein-preparation', 'tool-pocket-exploration', 'protein_structure@1'),
    createEdge('edge-denovo-prep-gen', 'tool-protein-preparation', 'tool-molecule-generation', 'protein_structure@1', 'protein_pdb'),
    createEdge('edge-denovo-pocket-gen', 'tool-pocket-exploration', 'tool-molecule-generation', 'binding_pocket@1', 'pocket'),
    createEdge('edge-denovo-prep-dock', 'tool-protein-preparation', 'tool-docking', 'protein_structure@1', 'protein_pdb'),
    createEdge('edge-denovo-pocket-dock', 'tool-pocket-exploration', 'tool-docking', 'binding_pocket@1', 'binding_pocket'),
    createEdge('edge-denovo-gen-dock', 'tool-molecule-generation', 'tool-docking', 'ligand_structure@1', 'ligand_sdf'),
    createEdge('edge-denovo-gen-rdkit', 'tool-molecule-generation', 'tool-rdkit-properties', 'molecule_table@1'),
    createEdge('edge-denovo-rdkit-admet', 'tool-rdkit-properties', 'tool-molp-pc-admet', 'molecule_table@1'),
    createEdge('edge-denovo-dock-result', 'tool-docking', 'result-summary', 'molecule_table@1'),
    createEdge('edge-denovo-admet-result', 'tool-molp-pc-admet', 'result-summary', 'run_report@1')
  ]
})

/**
 * 2. 片段衍生与模板对接：
 * 靶点蛋白 → 蛋白准备（拆出共晶母核）→ 片段衍生生成 → 并行（GNINA 模板对接 / RDKit 理化筛选 → MolP-PC ADMET）→ 综合汇总
 */
export const FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'fragment-template-docking-template',
  kind: 'docking',
  nameKey: 'workflow.canvasPresets.presets.fragmentTemplateDocking.name',
  descriptionKey: 'workflow.canvasPresets.presets.fragmentTemplateDocking.description',
  nodeKeys: [
    'inputProtein',
    'proteinPreparation',
    'fragmentGeneration',
    'templateDocking',
    'rdkitProperties',
    'molpPcAdmet',
    'resultSummary'
  ],
  positions: {
    rdkitProperties: { x: COL[3], y: ROW[1] },
    molpPcAdmet: { x: COL[4], y: ROW[1] },
    resultSummary: { x: COL[5], y: ROW[0] }
  },
  edges: [
    createEdge('edge-frag-protein-prep', 'input-protein', 'tool-protein-preparation', 'protein_structure@1'),
    createEdge('edge-frag-prep-gen-prot', 'tool-protein-preparation', 'tool-fragment-generation', 'protein_structure@1', 'protein_pdb'),
    createEdge('edge-frag-prep-gen-ref', 'tool-protein-preparation', 'tool-fragment-generation', 'ligand_structure@1', 'ref_ligand'),
    createEdge('edge-frag-prep-dock-prot', 'tool-protein-preparation', 'tool-template-docking', 'protein_structure@1', 'protein_pdb'),
    createEdge('edge-frag-prep-dock-tmpl', 'tool-protein-preparation', 'tool-template-docking', 'ligand_structure@1', 'template_ligand'),
    createEdge('edge-frag-gen-dock', 'tool-fragment-generation', 'tool-template-docking', 'ligand_structure@1', 'ligand_sdf'),
    createEdge('edge-frag-gen-rdkit', 'tool-fragment-generation', 'tool-rdkit-properties', 'molecule_table@1'),
    createEdge('edge-frag-rdkit-admet', 'tool-rdkit-properties', 'tool-molp-pc-admet', 'molecule_table@1'),
    createEdge('edge-frag-dock-result', 'tool-template-docking', 'result-summary', 'molecule_table@1'),
    createEdge('edge-frag-admet-result', 'tool-molp-pc-admet', 'result-summary', 'run_report@1')
  ]
})

/**
 * 3. 分子库 ADMET 筛选与对接：
 * 分子表 → RDKit 理化筛选 → MolP-PC ADMET → 分子对接（配对准备后蛋白）→ 综合汇总
 */
export const LIBRARY_ADMET_SCREENING_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'library-admet-screening-template',
  kind: 'screening',
  nameKey: 'workflow.canvasPresets.presets.libraryAdmetScreening.name',
  descriptionKey: 'workflow.canvasPresets.presets.libraryAdmetScreening.description',
  nodeKeys: [
    'inputMoleculeTable',
    'rdkitProperties',
    'molpPcAdmet',
    'inputProtein',
    'proteinPreparation',
    'docking',
    'resultSummary'
  ],
  positions: {
    rdkitProperties: { x: COL[1], y: ROW[0] },
    molpPcAdmet: { x: COL[2], y: ROW[0] },
    inputProtein: { x: COL[0], y: ROW[1] },
    proteinPreparation: { x: COL[1], y: ROW[1] },
    docking: { x: COL[3], y: ROW[0] },
    resultSummary: { x: COL[4], y: ROW[0] }
  },
  edges: [
    createEdge('edge-lib-mol-rdkit', 'input-molecule-table', 'tool-rdkit-properties', 'molecule_table@1'),
    createEdge('edge-lib-rdkit-admet', 'tool-rdkit-properties', 'tool-molp-pc-admet', 'molecule_table@1'),
    createEdge('edge-lib-protein-prep', 'input-protein', 'tool-protein-preparation', 'protein_structure@1'),
    createEdge('edge-lib-prep-dock', 'tool-protein-preparation', 'tool-docking', 'protein_structure@1', 'protein_pdb'),
    createEdge('edge-lib-admet-dock', 'tool-molp-pc-admet', 'tool-docking', 'molecule_table@1', 'ligand_smiles'),
    createEdge('edge-lib-dock-result', 'tool-docking', 'result-summary', 'molecule_table@1'),
    createEdge('edge-lib-admet-result', 'tool-molp-pc-admet', 'result-summary', 'run_report@1')
  ]
})

export const WORKFLOW_CANVAS_PRESETS: readonly WorkflowCanvasPreset[] = [
  DE_NOVO_DESIGN_CANVAS_PRESET,
  FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET,
  LIBRARY_ADMET_SCREENING_CANVAS_PRESET
]

const LEGACY_WORKFLOW_CANVAS_PRESET_ID_MAP: Readonly<Record<string, string>> = {
  'target-preparation-template': 'aidd-template',
  'protein-pocket-template': 'aidd-template',
  'pocket-generation-template': 'aidd-template',
  'generation-property-template': 'aidd-template',
  'protein-ligand-docking-template': 'fragment-template-docking-template',
  'ligand-admet-template': 'library-admet-screening-template'
}

export function getWorkflowCanvasPresetById(presetId: string): WorkflowCanvasPreset | null {
  const direct = WORKFLOW_CANVAS_PRESETS.find((preset) => preset.id === presetId)
  if (direct) return direct
  const mappedId = LEGACY_WORKFLOW_CANVAS_PRESET_ID_MAP[presetId]
  if (!mappedId) return null
  return WORKFLOW_CANVAS_PRESETS.find((preset) => preset.id === mappedId) ?? null
}
