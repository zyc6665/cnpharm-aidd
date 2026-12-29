import { test } from 'vitest'
import assert from 'node:assert/strict'

import {
  DE_NOVO_DESIGN_CANVAS_PRESET,
  FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET,
  LIBRARY_ADMET_SCREENING_CANVAS_PRESET,
  WORKFLOW_CANVAS_PRESETS,
  getWorkflowCanvasPresetById
} from '../src/workflow/canvas-presets.ts'

test('de novo design workflow preset defines a connected node graph', () => {
  assert.equal(DE_NOVO_DESIGN_CANVAS_PRESET.id, 'aidd-template')
  assert.equal(DE_NOVO_DESIGN_CANVAS_PRESET.nodes.length >= 6, true)

  const nodeTypes = new Set(DE_NOVO_DESIGN_CANVAS_PRESET.nodes.map(node => node.type))
  assert.equal(nodeTypes.has('input'), true)
  assert.equal(nodeTypes.has('tool'), true)
  assert.equal(nodeTypes.has('result'), true)

  const nodeIds = new Set(DE_NOVO_DESIGN_CANVAS_PRESET.nodes.map(node => node.id))
  for (const edge of DE_NOVO_DESIGN_CANVAS_PRESET.edges) {
    assert.equal(nodeIds.has(edge.source), true, `missing source node ${edge.source}`)
    assert.equal(nodeIds.has(edge.target), true, `missing target node ${edge.target}`)
  }

  assert.equal(DE_NOVO_DESIGN_CANVAS_PRESET.nodes.some(node => node.position.x > 0), true)
  assert.equal(DE_NOVO_DESIGN_CANVAS_PRESET.nodes.some(node => node.position.y > 0), true)
})

test('workflow presets resolve directly and via legacy id mapping', () => {
  assert.equal(WORKFLOW_CANVAS_PRESETS.length, 3)
  assert.equal(WORKFLOW_CANVAS_PRESETS.includes(DE_NOVO_DESIGN_CANVAS_PRESET), true)
  assert.equal(WORKFLOW_CANVAS_PRESETS.includes(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET), true)
  assert.equal(WORKFLOW_CANVAS_PRESETS.includes(LIBRARY_ADMET_SCREENING_CANVAS_PRESET), true)

  assert.equal(getWorkflowCanvasPresetById('aidd-template'), DE_NOVO_DESIGN_CANVAS_PRESET)
  assert.equal(
    getWorkflowCanvasPresetById('fragment-template-docking-template'),
    FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET
  )
  assert.equal(
    getWorkflowCanvasPresetById('library-admet-screening-template'),
    LIBRARY_ADMET_SCREENING_CANVAS_PRESET
  )
  assert.equal(getWorkflowCanvasPresetById('protein-pocket-template'), DE_NOVO_DESIGN_CANVAS_PRESET)
  assert.equal(
    getWorkflowCanvasPresetById('protein-ligand-docking-template'),
    FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET
  )
  assert.equal(getWorkflowCanvasPresetById('ligand-admet-template'), LIBRARY_ADMET_SCREENING_CANVAS_PRESET)
  assert.equal(getWorkflowCanvasPresetById('missing-template'), null)
})

test('fragment template docking preset disambiguates ligand_sdf and template_ligand target slots', () => {
  const dockingEdges = FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET.edges.filter(
    edge => edge.target === 'tool-template-docking'
  )
  assert.equal(
    dockingEdges.find(edge => edge.targetSlot === 'template_ligand')?.source,
    'tool-protein-preparation'
  )
  assert.equal(
    dockingEdges.find(edge => edge.targetSlot === 'ligand_sdf')?.source,
    'tool-fragment-generation'
  )
})

test('library ADMET screening preset stays fully offline', () => {
  assert.equal(LIBRARY_ADMET_SCREENING_CANVAS_PRESET.id, 'library-admet-screening-template')

  const nodesById = new Map(LIBRARY_ADMET_SCREENING_CANVAS_PRESET.nodes.map((node) => [node.id, node]))
  assert.equal(nodesById.get('input-molecule-table')?.type, 'input')
  assert.equal(nodesById.get('tool-rdkit-properties')?.recommendedToolSlug, 'rdkit-properties')
  assert.equal(nodesById.get('tool-molp-pc-admet')?.recommendedToolSlug, 'molp-pc-property-prediction')
  assert.equal(nodesById.get('tool-docking')?.recommendedToolSlug, 'autodock-vina-docking')

  assert.deepEqual(
    LIBRARY_ADMET_SCREENING_CANVAS_PRESET.edges.map((edge) => [edge.source, edge.target, edge.artifactType]),
    [
      ['input-molecule-table', 'tool-rdkit-properties', 'molecule_table@1'],
      ['tool-rdkit-properties', 'tool-molp-pc-admet', 'molecule_table@1'],
      ['input-protein', 'tool-protein-preparation', 'protein_structure@1'],
      ['tool-protein-preparation', 'tool-docking', 'protein_structure@1'],
      ['tool-molp-pc-admet', 'tool-docking', 'molecule_table@1'],
      ['tool-docking', 'result-summary', 'molecule_table@1'],
      ['tool-molp-pc-admet', 'result-summary', 'run_report@1']
    ]
  )
})
