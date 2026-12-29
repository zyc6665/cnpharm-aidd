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
const COL = [40, 560, 1080, 1600, 2120, 2640] as const
const ROW = [60, 480, 900] as const

const WORKFLOW_NODE_LIBRARY = {
  inputProtein: {
    id: 'input-protein',
    type: 'input',
    titleKey: 'workflow.nodes.inputProtein.title',
    descriptionKey: 'workflow.nodes.inputProtein.description',
    position: { x: COL[0], y: ROW[0] },
    producedOutputTypes: ['protein_structure@1']
  },
  inputPocket: {
    id: 'input-pocket',
    type: 'input',
    titleKey: 'workflow.nodes.inputPocket.title',
    descriptionKey: 'workflow.nodes.inputPocket.description',
    position: { x: COL[0], y: ROW[1] },
    producedOutputTypes: ['binding_pocket@1']
  },
  inputLigand: {
    id: 'input-ligand',
    type: 'input',
    titleKey: 'workflow.nodes.inputLigand.title',
    descriptionKey: 'workflow.nodes.inputLigand.description',
    position: { x: COL[0], y: ROW[1] },
    producedOutputTypes: ['ligand_structure@1']
  },
  inputGeneratedLigand: {
    id: 'input-generated-ligand',
    type: 'input',
    titleKey: 'workflow.nodes.inputGeneratedLigand.title',
    descriptionKey: 'workflow.nodes.inputGeneratedLigand.description',
    position: { x: COL[0], y: ROW[1] },
    producedOutputTypes: ['ligand_structure@1']
  },
  inputMoleculeTable: {
    id: 'input-molecule-table',
    type: 'input',
    titleKey: 'workflow.nodes.inputMoleculeTable.title',
    descriptionKey: 'workflow.nodes.inputMoleculeTable.description',
    position: { x: COL[0], y: ROW[0] },
    producedOutputTypes: ['molecule_table@1']
  },
  ligandPreparation: {
    id: 'tool-ligand-preparation',
    type: 'tool',
    toolSlugs: ['ligand-preparation'],
    recommendedToolSlug: 'ligand-preparation',
    titleKey: 'workflow.nodes.ligandPreparation.title',
    descriptionKey: 'workflow.nodes.ligandPreparation.description',
    position: { x: COL[1], y: ROW[0] },
    requiredInputTypes: ['ligand_structure@1'],
    producedOutputTypes: ['ligand_structure@1'],
    inputArtifactSlots: [
      { name: 'ligand', type: 'ligand_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'ligand', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  sdfToSmiles: {
    id: 'tool-sdf-to-smiles',
    type: 'tool',
    toolSlugs: ['sdf-to-smiles-csv'],
    recommendedToolSlug: 'sdf-to-smiles-csv',
    titleKey: 'workflow.nodes.sdfToSmiles.title',
    descriptionKey: 'workflow.nodes.sdfToSmiles.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['ligand_structure@1'],
    producedOutputTypes: ['molecule_table@1'],
    inputArtifactSlots: [
      { name: 'ligand', type: 'ligand_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'molecules', type: 'molecule_table@1', cardinality: 'one', required: true }
    ]
  },
  rdkitProperties: {
    id: 'tool-rdkit-properties',
    type: 'tool',
    toolSlugs: ['rdkit-properties'],
    recommendedToolSlug: 'rdkit-properties',
    titleKey: 'workflow.nodes.rdkitProperties.title',
    descriptionKey: 'workflow.nodes.rdkitProperties.description',
    position: { x: COL[3], y: ROW[0] },
    requiredInputTypes: ['molecule_table@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'molecules', type: 'molecule_table@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  molpPcAdmet: {
    id: 'tool-molp-pc-admet',
    type: 'tool',
    toolSlugs: ['molp-pc-property-prediction'],
    recommendedToolSlug: 'molp-pc-property-prediction',
    titleKey: 'workflow.nodes.molpPcAdmet.title',
    descriptionKey: 'workflow.nodes.molpPcAdmet.description',
    position: { x: COL[4], y: ROW[0] },
    requiredInputTypes: ['molecule_table@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'smiles_csv', type: 'molecule_table@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: true }
    ]
  },
  pocketExploration: {
    id: 'tool-pocket-exploration',
    type: 'tool',
    stepKey: 'pocketExploration',
    toolSlugs: ['lvpocket-pocket-prediction'],
    recommendedToolSlug: 'lvpocket-pocket-prediction',
    titleKey: 'home.workflow.items.pocketExploration.title',
    descriptionKey: 'home.workflow.items.pocketExploration.description',
    position: { x: COL[1], y: ROW[0] },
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
    position: { x: COL[2], y: ROW[0] },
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
  docking: {
    id: 'tool-docking',
    type: 'tool',
    stepKey: 'molecularDockingAndAffinityPrediction',
    toolSlugs: ['autodock-vina-docking'],
    recommendedToolSlug: 'autodock-vina-docking',
    titleKey: 'home.workflow.items.molecularDockingAndAffinityPrediction.title',
    descriptionKey: 'home.workflow.items.molecularDockingAndAffinityPrediction.description',
    position: { x: COL[3], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'ligand_structure@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'ligand_sdf', type: 'ligand_structure@1', required: false },
      { name: 'ligand_smiles', type: 'molecule_table@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'docking_results', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'docked_poses', type: 'ligand_structure@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  propertyPrediction: {
    id: 'tool-property-prediction',
    type: 'tool',
    stepKey: 'propertyPrediction',
    toolSlugs: ['molp-pc-property-prediction'],
    recommendedToolSlug: 'molp-pc-property-prediction',
    titleKey: 'home.workflow.items.propertyPrediction.title',
    descriptionKey: 'home.workflow.items.propertyPrediction.description',
    position: { x: COL[3], y: ROW[1] },
    requiredInputTypes: ['molecule_table@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'smiles_csv', type: 'molecule_table@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'properties', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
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
    producedOutputTypes: ['protein_structure@1'],
    inputArtifactSlots: [
      { name: 'protein', type: 'protein_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'prepared_protein', type: 'protein_structure@1', cardinality: 'one', required: true }
    ]
  },
  mdSimulation: {
    id: 'tool-md-simulation',
    type: 'tool',
    toolSlugs: ['gromacs-md'],
    recommendedToolSlug: 'gromacs-md',
    titleKey: 'workflow.nodes.mdSimulation.title',
    descriptionKey: 'workflow.nodes.mdSimulation.description',
    position: { x: COL[1], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['md_trajectory@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true },
      { name: 'ligand_sdf', type: 'ligand_structure@1', required: false }
    ],
    outputArtifactSlots: [
      { name: 'trajectory', type: 'md_trajectory@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  freeEnergy: {
    id: 'tool-free-energy',
    type: 'tool',
    toolSlugs: ['gmx-mmpbsa'],
    recommendedToolSlug: 'gmx-mmpbsa',
    titleKey: 'workflow.nodes.freeEnergy.title',
    descriptionKey: 'workflow.nodes.freeEnergy.description',
    position: { x: COL[1], y: ROW[1] },
    requiredInputTypes: ['protein_structure@1'],
    producedOutputTypes: ['molecule_table@1', 'run_report@1'],
    inputArtifactSlots: [
      { name: 'protein_pdb', type: 'protein_structure@1', required: true }
    ],
    outputArtifactSlots: [
      { name: 'binding_energy', type: 'molecule_table@1', cardinality: 'one', required: true },
      { name: 'report', type: 'run_report@1', cardinality: 'one', required: false }
    ]
  },
  resultStructure: {
    id: 'result-structure',
    type: 'result',
    titleKey: 'workflow.nodes.resultStructure.title',
    descriptionKey: 'workflow.nodes.resultStructure.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['protein_structure@1']
  },
  resultMd: {
    id: 'result-md',
    type: 'result',
    titleKey: 'workflow.nodes.resultMd.title',
    descriptionKey: 'workflow.nodes.resultMd.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['md_trajectory@1']
  },
  resultFreeEnergy: {
    id: 'result-free-energy',
    type: 'result',
    titleKey: 'workflow.nodes.resultFreeEnergy.title',
    descriptionKey: 'workflow.nodes.resultFreeEnergy.description',
    position: { x: COL[2], y: ROW[1] },
    requiredInputTypes: ['molecule_table@1']
  },
  resultSummary: {
    id: 'result-summary',
    type: 'result',
    titleKey: 'workflow.nodes.resultSummary.title',
    descriptionKey: 'workflow.nodes.resultSummary.description',
    position: { x: COL[4], y: ROW[0] },
    requiredInputTypes: ['molecule_table@1', 'run_report@1']
  },
  resultPocket: {
    id: 'result-pocket',
    type: 'result',
    titleKey: 'workflow.nodes.resultPocket.title',
    descriptionKey: 'workflow.nodes.resultPocket.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['binding_pocket@1']
  },
  resultGeneratedLigand: {
    id: 'result-generated-ligand',
    type: 'result',
    titleKey: 'workflow.nodes.resultGeneratedLigand.title',
    descriptionKey: 'workflow.nodes.resultGeneratedLigand.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['ligand_structure@1']
  },
  resultDocking: {
    id: 'result-docking',
    type: 'result',
    titleKey: 'workflow.nodes.resultDocking.title',
    descriptionKey: 'workflow.nodes.resultDocking.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['molecule_table@1']
  },
  resultProperty: {
    id: 'result-property',
    type: 'result',
    titleKey: 'workflow.nodes.resultProperty.title',
    descriptionKey: 'workflow.nodes.resultProperty.description',
    position: { x: COL[2], y: ROW[0] },
    requiredInputTypes: ['run_report@1']
  },
  resultAdmet: {
    id: 'result-admet',
    type: 'result',
    titleKey: 'workflow.nodes.resultAdmet.title',
    descriptionKey: 'workflow.nodes.resultAdmet.description',
    position: { x: COL[5], y: ROW[0] },
    requiredInputTypes: ['run_report@1']
  }
} as const satisfies Record<string, WorkflowCanvasNode>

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
      : undefined
  }
}

function createEdge(
  id: string,
  source: string,
  target: string,
  artifactType: WorkflowCanvasEdge['artifactType']
): WorkflowCanvasEdge {
  return { id, source, target, artifactType }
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

export const AIDD_WORKFLOW_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'aidd-template',
  kind: 'aidd',
  nameKey: 'workflow.canvasPresets.presets.fullPipeline.name',
  descriptionKey: 'workflow.canvasPresets.presets.fullPipeline.description',
  nodeKeys: [
    'inputProtein',
    'pocketExploration',
    'moleculeGeneration',
    'docking',
    'propertyPrediction',
    'resultSummary'
  ],
  positions: {
    inputProtein: { x: COL[0], y: ROW[0] },
    pocketExploration: { x: COL[1], y: ROW[0] },
    moleculeGeneration: { x: COL[2], y: ROW[0] },
    docking: { x: COL[3], y: ROW[0] },
    propertyPrediction: { x: COL[3], y: ROW[1] },
    resultSummary: { x: COL[4], y: ROW[0] }
  },
  edges: [
    createEdge('edge-input-pocket', 'input-protein', 'tool-pocket-exploration', 'protein_structure@1'),
    createEdge('edge-input-generation', 'input-protein', 'tool-molecule-generation', 'protein_structure@1'),
    createEdge('edge-pocket-generation', 'tool-pocket-exploration', 'tool-molecule-generation', 'binding_pocket@1'),
    createEdge('edge-input-docking', 'input-protein', 'tool-docking', 'protein_structure@1'),
    createEdge('edge-generation-docking', 'tool-molecule-generation', 'tool-docking', 'ligand_structure@1'),
    createEdge('edge-generation-property', 'tool-molecule-generation', 'tool-property-prediction', 'molecule_table@1'),
    createEdge('edge-docking-result', 'tool-docking', 'result-summary', 'molecule_table@1'),
    createEdge('edge-property-result', 'tool-property-prediction', 'result-summary', 'run_report@1')
  ]
})

export const PROTEIN_TO_POCKET_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'protein-pocket-template',
  kind: 'pocket',
  nameKey: 'workflow.canvasPresets.presets.proteinToPocket.name',
  descriptionKey: 'workflow.canvasPresets.presets.proteinToPocket.description',
  nodeKeys: ['inputProtein', 'pocketExploration', 'resultPocket'],
  edges: [
    createEdge('edge-input-pocket-stage', 'input-protein', 'tool-pocket-exploration', 'protein_structure@1'),
    createEdge('edge-pocket-result-stage', 'tool-pocket-exploration', 'result-pocket', 'binding_pocket@1')
  ]
})

export const POCKET_TO_GENERATION_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'pocket-generation-template',
  kind: 'screening',
  nameKey: 'workflow.canvasPresets.presets.pocketToGeneration.name',
  descriptionKey: 'workflow.canvasPresets.presets.pocketToGeneration.description',
  nodeKeys: ['inputProtein', 'inputPocket', 'moleculeGeneration', 'resultGeneratedLigand'],
  positions: {
    inputProtein: { x: COL[0], y: ROW[0] },
    inputPocket: { x: COL[0], y: ROW[1] },
    moleculeGeneration: { x: COL[1], y: ROW[0] },
    resultGeneratedLigand: { x: COL[2], y: ROW[0] }
  },
  edges: [
    createEdge('edge-input-protein-generation', 'input-protein', 'tool-molecule-generation', 'protein_structure@1'),
    createEdge('edge-input-pocket-generation', 'input-pocket', 'tool-molecule-generation', 'binding_pocket@1'),
    createEdge('edge-generation-result-stage', 'tool-molecule-generation', 'result-generated-ligand', 'ligand_structure@1')
  ]
})

export const PROTEIN_LIGAND_TO_DOCKING_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'protein-ligand-docking-template',
  kind: 'docking',
  nameKey: 'workflow.canvasPresets.presets.proteinLigandToDocking.name',
  descriptionKey: 'workflow.canvasPresets.presets.proteinLigandToDocking.description',
  nodeKeys: ['inputProtein', 'inputGeneratedLigand', 'docking', 'resultDocking'],
  positions: {
    inputProtein: { x: COL[0], y: ROW[0] },
    inputGeneratedLigand: { x: COL[0], y: ROW[1] },
    docking: { x: COL[1], y: ROW[0] },
    resultDocking: { x: COL[2], y: ROW[0] }
  },
  edges: [
    createEdge('edge-protein-docking-stage', 'input-protein', 'tool-docking', 'protein_structure@1'),
    createEdge('edge-ligand-docking-stage', 'input-generated-ligand', 'tool-docking', 'ligand_structure@1'),
    createEdge('edge-docking-result-stage', 'tool-docking', 'result-docking', 'molecule_table@1')
  ]
})

export const GENERATION_TO_PROPERTY_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'generation-property-template',
  kind: 'screening',
  nameKey: 'workflow.canvasPresets.presets.generationToProperty.name',
  descriptionKey: 'workflow.canvasPresets.presets.generationToProperty.description',
  nodeKeys: ['inputMoleculeTable', 'propertyPrediction', 'resultProperty'],
  positions: {
    inputMoleculeTable: { x: COL[0], y: ROW[0] },
    propertyPrediction: { x: COL[1], y: ROW[0] },
    resultProperty: { x: COL[2], y: ROW[0] }
  },
  edges: [
    createEdge('edge-ligand-property-stage', 'input-molecule-table', 'tool-property-prediction', 'molecule_table@1'),
    createEdge('edge-property-result-stage', 'tool-property-prediction', 'result-property', 'run_report@1')
  ]
})

export const LIGAND_TO_ADMET_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'ligand-admet-template',
  kind: 'screening',
  nameKey: 'workflow.canvasPresets.presets.ligandToAdmet.name',
  descriptionKey: 'workflow.canvasPresets.presets.ligandToAdmet.description',
  nodeKeys: [
    'inputLigand',
    'ligandPreparation',
    'sdfToSmiles',
    'rdkitProperties',
    'molpPcAdmet',
    'resultAdmet'
  ],
  positions: {
    inputLigand: { x: COL[0], y: ROW[0] },
    ligandPreparation: { x: COL[1], y: ROW[0] },
    sdfToSmiles: { x: COL[2], y: ROW[0] },
    rdkitProperties: { x: COL[3], y: ROW[0] },
    molpPcAdmet: { x: COL[4], y: ROW[0] },
    resultAdmet: { x: COL[5], y: ROW[0] }
  },
  edges: [
    createEdge('edge-input-ligand-preparation', 'input-ligand', 'tool-ligand-preparation', 'ligand_structure@1'),
    createEdge('edge-ligand-smiles', 'tool-ligand-preparation', 'tool-sdf-to-smiles', 'ligand_structure@1'),
    createEdge('edge-smiles-rdkit', 'tool-sdf-to-smiles', 'tool-rdkit-properties', 'molecule_table@1'),
    createEdge('edge-rdkit-molp-pc', 'tool-rdkit-properties', 'tool-molp-pc-admet', 'molecule_table@1'),
    createEdge('edge-molp-pc-admet-result', 'tool-molp-pc-admet', 'result-admet', 'run_report@1')
  ]
})

export const TARGET_PREPARATION_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'target-preparation-template',
  kind: 'pocket',
  nameKey: 'workflow.canvasPresets.presets.targetPreparation.name',
  descriptionKey: 'workflow.canvasPresets.presets.targetPreparation.description',
  nodeKeys: ['inputProtein', 'proteinPreparation', 'resultStructure'],
  edges: [
    createEdge('edge-input-preparation', 'input-protein', 'tool-protein-preparation', 'protein_structure@1'),
    createEdge('edge-preparation-result', 'tool-protein-preparation', 'result-structure', 'protein_structure@1')
  ]
})

export const MD_FREE_ENERGY_CANVAS_PRESET: WorkflowCanvasPreset = createCanvasPreset({
  id: 'md-free-energy-template',
  kind: 'dynamics',
  nameKey: 'workflow.canvasPresets.presets.mdFreeEnergy.name',
  descriptionKey: 'workflow.canvasPresets.presets.mdFreeEnergy.description',
  nodeKeys: ['inputProtein', 'mdSimulation', 'freeEnergy', 'resultMd', 'resultFreeEnergy'],
  positions: {
    inputProtein: { x: COL[0], y: ROW[0] },
    mdSimulation: { x: COL[1], y: ROW[0] },
    freeEnergy: { x: COL[1], y: ROW[1] },
    resultMd: { x: COL[2], y: ROW[0] },
    resultFreeEnergy: { x: COL[2], y: ROW[1] }
  },
  edges: [
    createEdge('edge-input-md', 'input-protein', 'tool-md-simulation', 'protein_structure@1'),
    createEdge('edge-input-free-energy', 'input-protein', 'tool-free-energy', 'protein_structure@1'),
    createEdge('edge-md-result', 'tool-md-simulation', 'result-md', 'md_trajectory@1'),
    createEdge('edge-free-energy-result', 'tool-free-energy', 'result-free-energy', 'molecule_table@1')
  ]
})

export const WORKFLOW_CANVAS_PRESETS: readonly WorkflowCanvasPreset[] = [
  AIDD_WORKFLOW_CANVAS_PRESET,
  TARGET_PREPARATION_CANVAS_PRESET,
  PROTEIN_TO_POCKET_CANVAS_PRESET,
  POCKET_TO_GENERATION_CANVAS_PRESET,
  PROTEIN_LIGAND_TO_DOCKING_CANVAS_PRESET,
  GENERATION_TO_PROPERTY_CANVAS_PRESET,
  LIGAND_TO_ADMET_CANVAS_PRESET,
  MD_FREE_ENERGY_CANVAS_PRESET
]

export function getWorkflowCanvasPresetById(presetId: string): WorkflowCanvasPreset | null {
  return WORKFLOW_CANVAS_PRESETS.find((preset) => preset.id === presetId) ?? null
}
