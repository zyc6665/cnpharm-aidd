import { getStandardInputAccept } from '@/domain/tools'
import type { WorkflowArtifactSemanticType } from './artifact-types'
import type {
  WorkflowCanvasEdge,
  WorkflowCanvasNode,
  WorkflowCanvasPreset
} from './canvas-types'
import { DIRECT_REFERENCE_LIGAND_SLOT_NAMES } from './workflow-definitions'

export const SKIPPABLE_PRESET_NODE_IDS = [
  'tool-protein-preparation',
  'tool-pocket-exploration',
  'tool-rdkit-properties',
  'tool-molp-pc-admet'
] as const

export type SkippablePresetNodeId = (typeof SKIPPABLE_PRESET_NODE_IDS)[number]

export const OPTIONAL_DIRECT_INPUT_NODE_IDS: Readonly<Record<'binding_pocket@1' | 'ligand_structure@1', string>> = {
  'binding_pocket@1': 'input-pocket',
  'ligand_structure@1': 'input-reference-ligand'
}

export interface GuidedOptionalDirectInput {
  key: 'binding_pocket@1' | 'ligand_structure@1'
  semanticType: 'binding_pocket@1' | 'ligand_structure@1'
  labelKey: string
  accept?: string
  optional: true
  hintKey: string
}

const DIRECT_REFERENCE_LIGAND_SLOTS = new Set<string>(DIRECT_REFERENCE_LIGAND_SLOT_NAMES)

function cloneNode(node: WorkflowCanvasNode): WorkflowCanvasNode {
  return {
    ...node,
    position: { ...node.position },
    toolSlugs: node.toolSlugs ? [...node.toolSlugs] : undefined,
    requiredInputTypes: node.requiredInputTypes ? [...node.requiredInputTypes] : undefined,
    producedOutputTypes: node.producedOutputTypes ? [...node.producedOutputTypes] : undefined,
    inputArtifactSlots: node.inputArtifactSlots?.map(slot => ({ ...slot })),
    outputArtifactSlots: node.outputArtifactSlots?.map(slot => ({ ...slot })),
    defaultParameters: node.defaultParameters
      ? Object.fromEntries(
          Object.entries(node.defaultParameters).map(([key, value]) => [
            key,
            Array.isArray(value) ? [...value] : value
          ])
        )
      : undefined
  }
}

function cloneEdge(edge: WorkflowCanvasEdge): WorkflowCanvasEdge {
  return { ...edge }
}

function dedupeEdges(edges: WorkflowCanvasEdge[]): WorkflowCanvasEdge[] {
  const seen = new Set<string>()
  const result: WorkflowCanvasEdge[] = []
  for (const edge of edges) {
    const signature = `${edge.source}::${edge.target}::${edge.artifactType ?? ''}::${edge.targetSlot ?? ''}::${edge.branch ?? ''}`
    if (seen.has(signature)) continue
    seen.add(signature)
    result.push(edge)
  }
  return result
}

function ensureInputNode(
  nodes: WorkflowCanvasNode[],
  id: string,
  titleKey: string,
  descriptionKey: string,
  semanticType: WorkflowArtifactSemanticType,
  position: { x: number; y: number }
): void {
  if (nodes.some(node => node.id === id)) return
  nodes.unshift({
    id,
    type: 'input',
    titleKey,
    descriptionKey,
    position,
    producedOutputTypes: [semanticType]
  })
}

export function isSkippablePresetNode(nodeId: string): boolean {
  return (SKIPPABLE_PRESET_NODE_IDS as readonly string[]).includes(nodeId)
}

export function inferSkippedNodeIdsFromCanvas(
  basePreset: WorkflowCanvasPreset,
  currentNodes: readonly WorkflowCanvasNode[]
): string[] {
  const presentIds = new Set(currentNodes.map(node => node.id))
  return basePreset.nodes
    .filter(node => isSkippablePresetNode(node.id) && !presentIds.has(node.id))
    .map(node => node.id)
}

export function listPresetOptionalDirectInputs(
  basePreset: WorkflowCanvasPreset,
  skippedNodeIds: ReadonlySet<string> | readonly string[]
): GuidedOptionalDirectInput[] {
  const skipped = skippedNodeIds instanceof Set ? skippedNodeIds : new Set(skippedNodeIds)
  const remainingNodes = basePreset.nodes.filter(node => !skipped.has(node.id))
  const hasActivePocketPrediction = remainingNodes.some(node => node.id === 'tool-pocket-exploration')
  const hasActiveProteinPrep = remainingNodes.some(node => node.id === 'tool-protein-preparation')
  const inputs: GuidedOptionalDirectInput[] = []

  const needsOptionalPocket =
    !hasActivePocketPrediction &&
    remainingNodes.some(node =>
      node.inputArtifactSlots?.some(
        slot => slot.type === 'binding_pocket@1' && slot.required === false
      )
    )
  if (needsOptionalPocket) {
    inputs.push({
      key: 'binding_pocket@1',
      semanticType: 'binding_pocket@1',
      labelKey: 'workflow.guidedRun.optionalPocketLabel',
      accept: getStandardInputAccept({ name: 'pocket', type: 'binding_pocket@1', required: false }),
      optional: true,
      hintKey: 'workflow.guidedRun.optionalPocketHint'
    })
  }

  const needsOptionalRefLigand = remainingNodes.some(node =>
    node.inputArtifactSlots?.some(
      slot =>
        slot.type === 'ligand_structure@1' &&
        slot.required === false &&
        DIRECT_REFERENCE_LIGAND_SLOTS.has(slot.name)
    )
  )
  if (needsOptionalRefLigand) {
    inputs.push({
      key: 'ligand_structure@1',
      semanticType: 'ligand_structure@1',
      labelKey: 'workflow.guidedRun.optionalRefLigandLabel',
      accept: getStandardInputAccept({ name: 'ref_ligand', type: 'ligand_structure@1', required: false }),
      optional: true,
      hintKey: hasActiveProteinPrep
        ? 'workflow.guidedRun.optionalRefLigandOverrideHint'
        : 'workflow.guidedRun.optionalRefLigandHint'
    })
  }

  return inputs
}

export function isVinaReceptorPrepHintNeeded(
  basePreset: WorkflowCanvasPreset,
  skippedNodeIds: ReadonlySet<string> | readonly string[],
  selectedToolByNode: Readonly<Record<string, string | undefined>>
): boolean {
  const skipped = skippedNodeIds instanceof Set ? skippedNodeIds : new Set(skippedNodeIds)
  if (!basePreset.nodes.some(node => node.id === 'tool-protein-preparation')) return false
  if (!skipped.has('tool-protein-preparation')) return false

  return basePreset.nodes.some(node => {
    if (skipped.has(node.id)) return false
    if (node.id !== 'tool-docking' && node.id !== 'tool-template-docking') return false
    const resolvedSlug =
      selectedToolByNode[node.id] ?? node.recommendedToolSlug ?? node.toolSlugs?.[0]
    return resolvedSlug === 'autodock-vina-docking'
  })
}

export function buildPresetWithOverrides(
  basePreset: WorkflowCanvasPreset,
  options: {
    skippedNodeIds?: ReadonlySet<string> | readonly string[]
    directInputTypes?: ReadonlySet<string> | readonly string[]
  } = {}
): WorkflowCanvasPreset {
  const skipped =
    options.skippedNodeIds instanceof Set
      ? options.skippedNodeIds
      : new Set(options.skippedNodeIds ?? [])
  const directTypes =
    options.directInputTypes instanceof Set
      ? options.directInputTypes
      : new Set(options.directInputTypes ?? [])

  let nodes = basePreset.nodes.map(cloneNode)
  let edges = basePreset.edges.map(cloneEdge)

  const bypassProteinPrep = skipped.has('tool-protein-preparation')
  if (bypassProteinPrep && nodes.some(node => node.id === 'tool-protein-preparation')) {
    ensureInputNode(
      nodes,
      'input-protein',
      'workflow.nodes.inputProtein.title',
      'workflow.nodes.inputProtein.description',
      'protein_structure@1',
      { x: 40, y: 60 }
    )
    const nextEdges: WorkflowCanvasEdge[] = []
    for (const edge of edges) {
      if (edge.target === 'tool-protein-preparation') continue
      if (edge.source === 'tool-protein-preparation') {
        if (edge.artifactType === 'protein_structure@1') {
          nextEdges.push({
            ...edge,
            id: `${edge.id}-bypass-prep`,
            source: 'input-protein'
          })
        }
        // 共晶母核需由蛋白准备拆出，跳过时交由 Step 1 的可选参考配体输入决定。
        continue
      }
      nextEdges.push(edge)
    }
    edges = nextEdges
    nodes = nodes.filter(node => node.id !== 'tool-protein-preparation')
  }

  if (skipped.has('tool-pocket-exploration') && nodes.some(node => node.id === 'tool-pocket-exploration')) {
    edges = edges.filter(
      edge => edge.source !== 'tool-pocket-exploration' && edge.target !== 'tool-pocket-exploration'
    )
    nodes = nodes.filter(node => node.id !== 'tool-pocket-exploration')
  }

  if (skipped.has('tool-rdkit-properties') && nodes.some(node => node.id === 'tool-rdkit-properties')) {
    const upstreamEdge = edges.find(
      edge => edge.target === 'tool-rdkit-properties' && edge.artifactType === 'molecule_table@1'
    )
    const nextEdges: WorkflowCanvasEdge[] = []
    for (const edge of edges) {
      if (edge.target === 'tool-rdkit-properties') continue
      if (edge.source === 'tool-rdkit-properties') {
        if (upstreamEdge && edge.artifactType === 'molecule_table@1') {
          nextEdges.push({
            ...edge,
            id: `${edge.id}-bypass-rdkit`,
            source: upstreamEdge.source
          })
        }
        continue
      }
      nextEdges.push(edge)
    }
    edges = nextEdges
    nodes = nodes.filter(node => node.id !== 'tool-rdkit-properties')
  }

  if (skipped.has('tool-molp-pc-admet') && nodes.some(node => node.id === 'tool-molp-pc-admet')) {
    const upstreamEdge = edges.find(
      edge => edge.target === 'tool-molp-pc-admet' && edge.artifactType === 'molecule_table@1'
    )
    const upstreamNode = upstreamEdge
      ? nodes.find(node => node.id === upstreamEdge.source)
      : undefined
    const nextEdges: WorkflowCanvasEdge[] = []
    for (const edge of edges) {
      if (edge.target === 'tool-molp-pc-admet') continue
      if (edge.source === 'tool-molp-pc-admet') {
        if (upstreamEdge && edge.artifactType === 'molecule_table@1') {
          nextEdges.push({
            ...edge,
            id: `${edge.id}-bypass-admet`,
            source: upstreamEdge.source
          })
        } else if (
          edge.target === 'result-summary' &&
          edge.artifactType === 'run_report@1' &&
          upstreamNode?.type === 'tool' &&
          upstreamNode.producedOutputTypes?.includes('run_report@1')
        ) {
          nextEdges.push({
            ...edge,
            id: `${edge.id}-bypass-admet-report`,
            source: upstreamNode.id
          })
        }
        continue
      }
      nextEdges.push(edge)
    }
    edges = nextEdges
    nodes = nodes.filter(node => node.id !== 'tool-molp-pc-admet')
  }

  if (directTypes.has('binding_pocket@1')) {
    const pocketTargets = nodes.filter(node =>
      node.inputArtifactSlots?.some(
        slot => slot.type === 'binding_pocket@1' && slot.required === false
      )
    )
    const hasPocketNode = nodes.some(node => node.id === 'tool-pocket-exploration')
    if (!hasPocketNode && pocketTargets.length > 0) {
      ensureInputNode(
        nodes,
        OPTIONAL_DIRECT_INPUT_NODE_IDS['binding_pocket@1'],
        'workflow.guidedRun.optionalPocketLabel',
        'workflow.guidedRun.optionalPocketHint',
        'binding_pocket@1',
        { x: 40, y: 480 }
      )
      for (const target of pocketTargets) {
        const slot = target.inputArtifactSlots?.find(
          item => item.type === 'binding_pocket@1' && item.required === false
        )
        if (!slot) continue
        edges = edges.filter(
          edge => !(edge.target === target.id && edge.targetSlot === slot.name)
        )
        edges.push({
          id: `edge-direct-pocket-${target.id}-${slot.name}`,
          source: OPTIONAL_DIRECT_INPUT_NODE_IDS['binding_pocket@1'],
          target: target.id,
          artifactType: 'binding_pocket@1',
          targetSlot: slot.name
        })
      }
    }
  }

  if (directTypes.has('ligand_structure@1')) {
    const refLigandTargets = nodes.flatMap(node =>
      (node.inputArtifactSlots ?? [])
        .filter(
          slot =>
            slot.type === 'ligand_structure@1' &&
            slot.required === false &&
            DIRECT_REFERENCE_LIGAND_SLOTS.has(slot.name)
        )
        .map(slot => ({ node, slot }))
    )
    if (refLigandTargets.length > 0) {
      ensureInputNode(
        nodes,
        OPTIONAL_DIRECT_INPUT_NODE_IDS['ligand_structure@1'],
        'workflow.guidedRun.optionalRefLigandLabel',
        'workflow.guidedRun.optionalRefLigandHint',
        'ligand_structure@1',
        { x: 40, y: 760 }
      )
      for (const { node: target, slot } of refLigandTargets) {
        edges = edges.filter(
          edge => !(edge.target === target.id && edge.targetSlot === slot.name)
        )
        edges.push({
          id: `edge-direct-ref-ligand-${target.id}-${slot.name}`,
          source: OPTIONAL_DIRECT_INPUT_NODE_IDS['ligand_structure@1'],
          target: target.id,
          artifactType: 'ligand_structure@1',
          targetSlot: slot.name
        })
      }
    }
  }

  edges = dedupeEdges(edges)

  const usedSourceIds = new Set(edges.map(edge => edge.source))
  nodes = nodes.filter(node => node.type !== 'input' || usedSourceIds.has(node.id))

  return {
    ...basePreset,
    nodes,
    edges
  }
}
