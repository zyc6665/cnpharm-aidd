import { describe, expect, it } from 'vitest'
import {
  DE_NOVO_DESIGN_CANVAS_PRESET,
  FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET,
  LIBRARY_ADMET_SCREENING_CANVAS_PRESET
} from './canvas-presets'
import {
  buildPresetWithOverrides,
  inferSkippedNodeIdsFromCanvas,
  isVinaReceptorPrepHintNeeded,
  listPresetOptionalDirectInputs
} from './guided-step-overrides'

describe('guided-step-overrides', () => {
  it('跳过蛋白准备时将下游蛋白输入直接重连到 input-protein，并移除共晶母核边', () => {
    const next = buildPresetWithOverrides(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, {
      skippedNodeIds: ['tool-protein-preparation']
    })

    expect(next.nodes.some(node => node.id === 'tool-protein-preparation')).toBe(false)
    expect(next.edges.some(edge => edge.source === 'input-protein' && edge.target === 'tool-fragment-generation' && edge.targetSlot === 'protein_pdb')).toBe(true)
    expect(next.edges.some(edge => edge.source === 'input-protein' && edge.target === 'tool-template-docking' && edge.targetSlot === 'protein_pdb')).toBe(true)
    expect(next.edges.some(edge => edge.targetSlot === 'ref_ligand')).toBe(false)
    expect(next.edges.some(edge => edge.targetSlot === 'template_ligand')).toBe(false)
    expect(inferSkippedNodeIdsFromCanvas(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, next.nodes)).toEqual([
      'tool-protein-preparation'
    ])
  })

  it('在预设 1 中跳过口袋预测后暴露可选口袋，仅在传入 directInputTypes 时写入连线', () => {
    const withoutPocket = buildPresetWithOverrides(DE_NOVO_DESIGN_CANVAS_PRESET, {
      skippedNodeIds: ['tool-pocket-exploration']
    })
    expect(withoutPocket.nodes.some(node => node.id === 'tool-pocket-exploration')).toBe(false)
    expect(withoutPocket.nodes.some(node => node.id === 'input-pocket')).toBe(false)
    expect(withoutPocket.edges.some(edge => edge.targetSlot === 'pocket')).toBe(false)

    const optionals = listPresetOptionalDirectInputs(DE_NOVO_DESIGN_CANVAS_PRESET, ['tool-pocket-exploration'])
    expect(optionals.map(item => item.semanticType)).toEqual(['binding_pocket@1'])

    const withPocket = buildPresetWithOverrides(DE_NOVO_DESIGN_CANVAS_PRESET, {
      skippedNodeIds: ['tool-pocket-exploration'],
      directInputTypes: ['binding_pocket@1']
    })
    expect(withPocket.nodes.some(node => node.id === 'input-pocket')).toBe(true)
    expect(
      withPocket.edges.some(
        edge =>
          edge.source === 'input-pocket' &&
          edge.target === 'tool-molecule-generation' &&
          edge.targetSlot === 'pocket'
      )
    ).toBe(true)
    expect(
      withPocket.edges.some(
        edge =>
          edge.source === 'input-pocket' &&
          edge.target === 'tool-docking' &&
          edge.targetSlot === 'binding_pocket'
      )
    ).toBe(true)
  })

  it('预设 1 默认把口袋探索连到分子对接（binding_pocket）以避免缺少开盒中心', () => {
    expect(
      DE_NOVO_DESIGN_CANVAS_PRESET.edges.some(
        edge =>
          edge.source === 'tool-pocket-exploration' &&
          edge.target === 'tool-docking' &&
          edge.artifactType === 'binding_pocket@1' &&
          edge.targetSlot === 'binding_pocket'
      )
    ).toBe(true)
  })

  it('在预设 2 中提供参考配体时覆盖蛋白准备拆出的 ref_ligand 与 template_ligand', () => {
    const optionals = listPresetOptionalDirectInputs(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, [])
    expect(optionals.map(item => item.semanticType)).toEqual(['binding_pocket@1', 'ligand_structure@1'])

    const overridden = buildPresetWithOverrides(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, {
      directInputTypes: ['ligand_structure@1', 'binding_pocket@1']
    })
    expect(overridden.edges.find(edge => edge.target === 'tool-fragment-generation' && edge.targetSlot === 'ref_ligand')?.source).toBe('input-reference-ligand')
    expect(overridden.edges.find(edge => edge.target === 'tool-template-docking' && edge.targetSlot === 'template_ligand')?.source).toBe('input-reference-ligand')
    expect(overridden.edges.find(edge => edge.target === 'tool-fragment-generation' && edge.targetSlot === 'pocket')?.source).toBe('input-pocket')
  })

  it('在预设 3 中同时跳过 RDKit 筛选与 ADMET 时将分子库直接连到对接', () => {
    const next = buildPresetWithOverrides(LIBRARY_ADMET_SCREENING_CANVAS_PRESET, {
      skippedNodeIds: ['tool-rdkit-properties', 'tool-molp-pc-admet']
    })
    expect(next.nodes.some(node => node.id === 'tool-rdkit-properties')).toBe(false)
    expect(next.nodes.some(node => node.id === 'tool-molp-pc-admet')).toBe(false)
    expect(
      next.edges.some(
        edge =>
          edge.source === 'input-molecule-table' &&
          edge.target === 'tool-docking' &&
          edge.targetSlot === 'ligand_smiles'
      )
    ).toBe(true)
  })

  it('仅在跳过蛋白准备且下游选用 AutoDock Vina 时提示 receptor_pdbqt', () => {
    expect(isVinaReceptorPrepHintNeeded(DE_NOVO_DESIGN_CANVAS_PRESET, [], {})).toBe(false)
    expect(isVinaReceptorPrepHintNeeded(DE_NOVO_DESIGN_CANVAS_PRESET, ['tool-protein-preparation'], {})).toBe(true)
    expect(
      isVinaReceptorPrepHintNeeded(DE_NOVO_DESIGN_CANVAS_PRESET, ['tool-protein-preparation'], {
        'tool-docking': 'gnina-docking'
      })
    ).toBe(false)
    expect(
      isVinaReceptorPrepHintNeeded(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, ['tool-protein-preparation'], {})
    ).toBe(false)
    expect(
      isVinaReceptorPrepHintNeeded(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, ['tool-protein-preparation'], {
        'tool-template-docking': 'autodock-vina-docking'
      })
    ).toBe(true)
  })

  it('四个可跳过步骤全部跳过且仅填可选直传输入时，无孤立 input 节点残留', () => {
    const allSkipped = [
      'tool-protein-preparation',
      'tool-pocket-exploration',
      'tool-rdkit-properties',
      'tool-molp-pc-admet'
    ]
    const nextDeNovo = buildPresetWithOverrides(DE_NOVO_DESIGN_CANVAS_PRESET, {
      skippedNodeIds: allSkipped,
      directInputTypes: ['binding_pocket@1']
    })
    const deNovoSourceIds = new Set(nextDeNovo.edges.map(edge => edge.source))
    expect(nextDeNovo.nodes.filter(node => node.type === 'input').every(node => deNovoSourceIds.has(node.id))).toBe(true)
    expect(nextDeNovo.nodes.some(node => node.id === 'input-protein')).toBe(true)
    expect(nextDeNovo.nodes.some(node => node.id === 'input-pocket')).toBe(true)

    const nextFrag = buildPresetWithOverrides(FRAGMENT_TEMPLATE_DOCKING_CANVAS_PRESET, {
      skippedNodeIds: allSkipped,
      directInputTypes: ['binding_pocket@1', 'ligand_structure@1']
    })
    const fragSourceIds = new Set(nextFrag.edges.map(edge => edge.source))
    expect(nextFrag.nodes.filter(node => node.type === 'input').every(node => fragSourceIds.has(node.id))).toBe(true)
    expect(nextFrag.nodes.some(node => node.id === 'input-protein')).toBe(true)
    expect(nextFrag.nodes.some(node => node.id === 'input-pocket')).toBe(true)
    expect(nextFrag.nodes.some(node => node.id === 'input-reference-ligand')).toBe(true)
  })
})
