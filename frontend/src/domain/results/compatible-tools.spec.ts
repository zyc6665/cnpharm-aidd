import { describe, expect, it, vi } from 'vitest'
import type { Tool } from '@/types/models'
import { normalizeWorkflowSemanticType } from '@/workflow/semantic-types'
import {
  artifactSemanticTypeCandidates,
  loadCompatibleToolRecommendations,
  matchToolsByArtifactTypes
} from './compatible-tools'

function makeTool(id: string, name: string, slots: Array<{ name: string; type: string }>): Tool {
  return {
    id,
    name,
    slug: id,
    tags: [],
    status: 'published',
    gpu_required: false,
    created_at: '2026-01-01T00:00:00Z',
    contract: {
      contract_version: 'v1',
      slug: id,
      name,
      status: 'published',
      executor: { type: 'k8s_job' },
      schema: { input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } },
      capability: { enabled: true, inputs: [], outputs: [], defaults: {} },
      artifacts: { inputs: slots.map(slot => ({ ...slot, required: true })) },
      validation: { status: 'valid', errors: [] }
    }
  } as Tool
}

describe('artifactSemanticTypeCandidates', () => {
  it('把三列类型收敛成 workflow 语义类型并去重', () => {
    expect(
      artifactSemanticTypeCandidates({
        standard_type: 'protein_pdb',
        semantic_type: 'protein_structure',
        artifact_type: 'protein_structure'
      })
    ).toEqual([normalizeWorkflowSemanticType('protein_pdb')])
  })
})

describe('matchToolsByArtifactTypes', () => {
  it('只保留契约输入槽类型匹配的工具槽位，且不产生未经校验的 ready', () => {
    const tools = [
      makeTool('fpocket', 'fpocket', [
        { name: 'protein_pdb', type: 'protein_pdb' },
        { name: 'pocket_pdb', type: 'pocket_pdb' }
      ]),
      makeTool('vina', 'vina', [{ name: 'ligand', type: 'ligand_structure' }])
    ]

    const items = matchToolsByArtifactTypes(
      tools,
      [normalizeWorkflowSemanticType('protein_pdb')],
      'v1'
    )

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      tool_id: 'fpocket',
      tool_slug: 'fpocket',
      input_slot: 'protein_pdb',
      status: null,
      artifact_version_id: 'v1'
    })
  })

  it('产物类型为空时不误报', () => {
    expect(matchToolsByArtifactTypes([makeTool('fpocket', 'fpocket', [{ name: 'p', type: 'protein_pdb' }])], [], null)).toEqual([])
  })
})

describe('loadCompatibleToolRecommendations', () => {
  const artifact = {
    id: 'a1',
    version_id: 'v1',
    artifact_type: 'protein_structure',
    standard_type: 'protein_pdb'
  }

  it('优先使用后端 G18 决策并规范化条目', async () => {
    const fetchServer = vi.fn().mockResolvedValue({
      artifact_id: 'a1',
      version_id: 'v1',
      version: 1,
      items: [
        {
          tool_id: 'tool-2',
          tool_slug: 'vina',
          tool_name: 'Vina',
          input_slot: 'protein_pdb',
          status: 'needs_preparation',
          reason: '缺少 ready 角色',
          suggested_tool_slug: 'protein-prep',
          selected_role: 'receptor',
          artifact_version_id: 'v1'
        }
      ]
    })

    const result = await loadCompatibleToolRecommendations(artifact, 'v1', { fetchServer })

    expect(fetchServer).toHaveBeenCalledWith('a1', 'v1')
    expect(result.source).toBe('server')
    expect(result.items[0]).toMatchObject({
      tool_slug: 'vina',
      status: 'needs_preparation',
      suggested_tool_slug: 'protein-prep'
    })
  })

  it('后端接口不可用时降级为类型初筛并标注来源', async () => {
    const fetchServer = vi.fn().mockRejectedValue({ response: { status: 404 } })
    const fetchTools = vi
      .fn()
      .mockResolvedValue([makeTool('fpocket', 'fpocket', [{ name: 'protein_pdb', type: 'protein_pdb' }])])

    const result = await loadCompatibleToolRecommendations(artifact, 'v1', { fetchServer, fetchTools })

    expect(result.source).toBe('type_only')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.status).toBeNull()
  })

  it('两条路径都失败时抛出错误，由页面展示可重试错误态', async () => {
    const fetchServer = vi.fn().mockRejectedValue(new Error('server down'))
    const fetchTools = vi.fn().mockRejectedValue(new Error('tools down'))

    await expect(
      loadCompatibleToolRecommendations(artifact, 'v1', { fetchServer, fetchTools })
    ).rejects.toThrow('tools down')
  })
})
