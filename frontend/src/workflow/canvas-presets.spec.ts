import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { getWorkflowCanvasPresetById, WORKFLOW_CANVAS_PRESETS } from './canvas-presets'

const workflowDir = dirname(fileURLToPath(import.meta.url))

function readWorkflowFile(filename: string): string {
  return readFileSync(resolve(workflowDir, filename), 'utf8')
}

/**
 * 直接读后端两处来源：
 * - `platform_tool_seeding.py` 的 `REQUIRED_TOOL_SLUGS`：部署时一定会被 seed 的模型工具；
 * - `capabilities.py` 里 `builtin-*` 的内置工具。
 * 画布预置里出现的每个 slug 都必须落在这两个集合里，否则用户点「使用该模板」
 * 会得到一个「未找到工具」的空节点——这类问题在类型层面完全看不出来。
 */
function readDeployedToolSlugs(): Set<string> {
  const root = resolve(process.cwd(), '..', 'backend', 'app')
  const seeding = readFileSync(resolve(root, 'services', 'platform_tool_seeding.py'), 'utf8')
  const block = /REQUIRED_TOOL_SLUGS[^=]*=\s*\(([\s\S]*?)\)/.exec(seeding)?.[1] ?? ''
  const slugs = new Set<string>()
  for (const match of block.matchAll(/"([a-z0-9-]+)"/g)) {
    slugs.add(match[1] ?? '')
  }
  const capabilities = readFileSync(resolve(root, 'tools', 'capabilities.py'), 'utf8')
  for (const match of capabilities.matchAll(/^\s{4}"([a-z0-9-]+)":\s*ToolCapability\(/gm)) {
    slugs.add(match[1] ?? '')
  }
  return slugs
}

describe('workflow canvas presets reference deployed tools', () => {
  it('预置模板里的每个工具 slug 都是后端真实部署的', () => {
    const deployed = readDeployedToolSlugs()
    expect(deployed.size).toBeGreaterThan(5)

    const unknown: string[] = []
    for (const preset of WORKFLOW_CANVAS_PRESETS) {
      for (const node of preset.nodes) {
        for (const slug of node.toolSlugs ?? []) {
          if (!deployed.has(slug)) {
            unknown.push(`${preset.id}/${node.id}: ${slug}`)
          }
        }
      }
    }

    expect(unknown).toEqual([])
  })

  it('每个预置模板的边都指向模板内的节点', () => {
    const dangling: string[] = []
    for (const preset of WORKFLOW_CANVAS_PRESETS) {
      const ids = new Set(preset.nodes.map((node) => node.id))
      for (const edge of preset.edges) {
        if (!ids.has(edge.source) || !ids.has(edge.target)) {
          dangling.push(`${preset.id}: ${edge.id} (${edge.source} -> ${edge.target})`)
        }
      }
    }
    expect(dangling).toEqual([])
  })

  it('仅保留 3 条主预置模板并带可编辑默认参数', () => {
    const ids = WORKFLOW_CANVAS_PRESETS.map((preset) => preset.id)
    expect(ids).toEqual([
      'aidd-template',
      'fragment-template-docking-template',
      'library-admet-screening-template',
    ])

    const fragmentPreset = WORKFLOW_CANVAS_PRESETS[1]!
    const templateDockingNode = fragmentPreset.nodes.find((n) => n.id === 'tool-template-docking')
    expect(templateDockingNode?.recommendedToolSlug).toBe('gnina-docking')
    expect(templateDockingNode?.defaultParameters).toMatchObject({
      mode: 'template_dock',
      max_core_rmsd: 2.0,
      template_num_confs: 10,
    })

    const libraryPreset = WORKFLOW_CANVAS_PRESETS[2]!
    const rdkitNode = libraryPreset.nodes.find((n) => n.id === 'tool-rdkit-properties')
    expect(rdkitNode?.defaultParameters).toMatchObject({
      enable_filter: true,
      max_mw: 500,
      max_logp: 5,
    })
  })

  it('预设节点默认参数键都存在于后端工具契约中', () => {
    const backendRoot = resolve(process.cwd(), '..', 'backend', 'app')
    const gninaYaml = readFileSync(
      resolve(backendRoot, 'tool_templates', 'drug_discovery', 'gnina-docking.yaml'),
      'utf8'
    )
    const inputSchemaBlock = /input_schema:\s*[\s\S]*?properties:\n([\s\S]*?)\n  required:/.exec(gninaYaml)?.[1] ?? ''
    const gninaKeys = new Set(
      [...inputSchemaBlock.matchAll(/^    ([a-z0-9_]+):$/gm)].map((match) => match[1] ?? '')
    )

    const toolchainPy = readFileSync(
      resolve(backendRoot, 'services', 'toolchain_tool_definitions.py'),
      'utf8'
    )
    const readToolchainKeys = (slug: string): Set<string> => {
      const idx = toolchainPy.indexOf(`'slug': '${slug}'`)
      const schemaStart = idx >= 0 ? toolchainPy.indexOf("'parameters_schema':", idx) : -1
      const propsStart = schemaStart >= 0 ? toolchainPy.indexOf("'properties': {", schemaStart) : -1
      const slice = propsStart >= 0 ? toolchainPy.slice(propsStart, propsStart + 8000) : ''
      const endMatch = /\n\s*'(?:required|additionalProperties)':/.exec(slice)
      const propsBody = endMatch ? slice.slice(0, endMatch.index) : slice
      return new Set([...propsBody.matchAll(/'([a-z0-9_]+)': \{'type':/g)].map((item) => item[1] ?? ''))
    }

    const legacyPy = readFileSync(
      resolve(backendRoot, 'tasks', 'legacy_standardization.py'),
      'utf8'
    )
    const schemaBySlug: Record<string, Set<string>> = {
      'gnina-docking': gninaKeys,
      'protein-preparation': readToolchainKeys('protein-preparation'),
      'rdkit-properties': readToolchainKeys('rdkit-properties'),
      'molp-pc-property-prediction': new Set(
        legacyPy.includes('"task_groups"') ? ['task_groups'] : []
      ),
    }

    const unknownParams: string[] = []
    for (const preset of WORKFLOW_CANVAS_PRESETS) {
      for (const node of preset.nodes) {
        if (!node.defaultParameters || !node.recommendedToolSlug) continue
        const allowedKeys = schemaBySlug[node.recommendedToolSlug]
        if (!allowedKeys || allowedKeys.size === 0) {
          unknownParams.push(`${preset.id}/${node.id}: missing schema for ${node.recommendedToolSlug}`)
          continue
        }
        for (const key of Object.keys(node.defaultParameters)) {
          if (!allowedKeys.has(key)) {
            unknownParams.push(`${preset.id}/${node.id} (${node.recommendedToolSlug}): ${key}`)
          }
        }
      }
    }

    expect(unknownParams).toEqual([])
  })

  it('旧版预设 ID 通过映射兼容解析，不直接跌落到自由画布', () => {
    expect(WORKFLOW_CANVAS_PRESETS).toHaveLength(3)
    expect(getWorkflowCanvasPresetById('target-preparation-template')?.id).toBe('aidd-template')
    expect(getWorkflowCanvasPresetById('protein-pocket-template')?.id).toBe('aidd-template')
    expect(getWorkflowCanvasPresetById('pocket-generation-template')?.id).toBe('aidd-template')
    expect(getWorkflowCanvasPresetById('generation-property-template')?.id).toBe('aidd-template')
    expect(getWorkflowCanvasPresetById('protein-ligand-docking-template')?.id).toBe('fragment-template-docking-template')
    expect(getWorkflowCanvasPresetById('ligand-admet-template')?.id).toBe('library-admet-screening-template')
    expect(getWorkflowCanvasPresetById('non-existent-preset')).toBeNull()
  })

  it('每个预置模板的节点卡片（420x340）互不重叠', () => {
    const overlaps: string[] = []
    for (const preset of WORKFLOW_CANVAS_PRESETS) {
      for (let i = 0; i < preset.nodes.length; i += 1) {
        for (let j = i + 1; j < preset.nodes.length; j += 1) {
          const a = preset.nodes[i]!
          const b = preset.nodes[j]!
          const overlapX = Math.abs(a.position.x - b.position.x) < 420
          const overlapY = Math.abs(a.position.y - b.position.y) < 340
          if (overlapX && overlapY) {
            overlaps.push(`${preset.id}: ${a.id}(${a.position.x},${a.position.y}) <-> ${b.id}(${b.position.x},${b.position.y})`)
          }
        }
      }
    }
    expect(overlaps).toEqual([])
  })

  it('每个预置模板的工具节点都声明了标准输入输出槽位', () => {
    const missing: string[] = []
    for (const preset of WORKFLOW_CANVAS_PRESETS) {
      for (const node of preset.nodes) {
        if (node.type !== 'tool') continue
        if (!node.inputArtifactSlots?.length || !node.outputArtifactSlots?.length) {
          missing.push(`${preset.id}/${node.id}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})

function readSrcFile(pathFromWorkflowDir: string): string {
  return readFileSync(resolve(workflowDir, pathFromWorkflowDir), 'utf8')
}

describe('workflow canvas preset naming', () => {
  it('uses canvas preset names instead of the removed workflow template domain', () => {
    const workflowFiles = readdirSync(workflowDir)
    const typeSource = readWorkflowFile('canvas-types.ts')
    const presetSource = readWorkflowFile('canvas-presets.ts')

    expect(workflowFiles).toContain('canvas-types.ts')
    expect(workflowFiles).toContain('canvas-presets.ts')
    expect(workflowFiles).toContain('canvas-artifacts.ts')
    expect(workflowFiles).toContain('canvas-runner.ts')
    expect(workflowFiles).toContain('canvas-state.ts')
    expect(workflowFiles).not.toContain('template-types.ts')
    expect(workflowFiles).not.toContain('templates.ts')
    expect(workflowFiles).not.toContain('template-artifacts.ts')
    expect(workflowFiles).not.toContain('template-runner.ts')
    expect(workflowFiles).not.toContain('template-state.ts')

    expect(typeSource).toContain('export type WorkflowCanvasPresetKind')
    expect(typeSource).toContain('export interface WorkflowCanvasPreset')
    expect(typeSource).not.toContain('WorkflowTemplate')

    expect(presetSource).toContain('WORKFLOW_CANVAS_PRESETS')
    expect(presetSource).toContain('FREE_WORKFLOW_CANVAS_PRESET')
    expect(presetSource).toContain('getWorkflowCanvasPresetById')
    expect(presetSource).not.toContain('WORKFLOW_TEMPLATES')
    expect(presetSource).not.toContain('FREE_WORKFLOW_TEMPLATE')
    expect(presetSource).not.toContain('getWorkflowTemplateById')
  })

  it('uses canvas preset naming in workflow UI modules', () => {
    const componentFiles = readdirSync(resolve(workflowDir, '../components/workflow'))
    const viewSource = readSrcFile('../views/workflow/index.vue')
    const composableSource = readSrcFile('../composables/useWorkflowCanvas.ts')
    const zhLocaleSource = readSrcFile('../locales/zh-CN/index.ts')
    const enLocaleSource = readSrcFile('../locales/en-US/index.ts')

    expect(componentFiles).toContain('WorkflowCanvasBoard.vue')
    expect(componentFiles).not.toContain('WorkflowTemplateCanvas.vue')
    expect(componentFiles).not.toContain('WorkflowTemplateToolbar.vue')

    expect(viewSource).toContain('WorkflowCanvasBoard')
    expect(viewSource).not.toContain('WorkflowTemplateCanvas')
    expect(viewSource).not.toContain('workflow-template')

    expect(composableSource).toContain('activeCanvasPreset')
    expect(composableSource).toContain('editableCanvasPreset')
    expect(composableSource).toContain('canvasPresetOptions')
    expect(composableSource).toContain('handleCanvasPresetChange')
    expect(composableSource).not.toContain('activeTemplate')
    expect(composableSource).not.toContain('editableTemplate')
    expect(composableSource).not.toContain('templateOptions')
    expect(composableSource).not.toContain('handleTemplateChange')

    expect(zhLocaleSource).toContain('canvasPresets:')
    expect(enLocaleSource).toContain('canvasPresets:')
    expect(zhLocaleSource).not.toContain('templates:')
    expect(enLocaleSource).not.toContain('templates:')
  })
})
