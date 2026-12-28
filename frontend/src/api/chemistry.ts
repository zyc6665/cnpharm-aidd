import { post } from './request'
import type { ApiResponse } from '@/types/api'

export interface SubstructureSmartsResponse {
  smarts: string
  smiles: string | null
  selected_heavy_indices: number[]
  atom_count: number
  heavy_atom_count: number
}

/**
 * 调用后端 RDKit 接口，基于模板分子文件与原始 0 基选中原子下标生成规范重原子 SMARTS。
 */
export function extractSubstructureSmarts(
  file: File,
  selectedIndices: number[]
): Promise<ApiResponse<SubstructureSmartsResponse>> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('selected_indices', JSON.stringify(selectedIndices))
  return post<SubstructureSmartsResponse>('/chemistry/substructure-smarts', formData)
}
