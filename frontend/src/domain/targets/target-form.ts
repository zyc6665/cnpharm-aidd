import type { ProteinCreateInput, TargetCreateInput } from '@/types/targets'

export type RequiredFieldError = 'required'
export type SequenceFieldError = 'required' | 'exclusive' | 'too_long'

/** 与《10》SEC-11 对齐的序列长度上限（按去空白后的规范化序列计算）。 */
export const MAX_PROTEIN_SEQUENCE_LENGTH = 100_000

export function normalizeProteinSequence(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase()
}

export function proteinSequenceLength(value: string): number {
  return normalizeProteinSequence(value).length
}

export interface ProteinFormErrors {
  name?: RequiredFieldError
  sequence?: SequenceFieldError
}

export interface TargetCreateFormErrors {
  targetName?: RequiredFieldError
  proteinName?: RequiredFieldError
  sequence?: SequenceFieldError
}

export interface ProteinFormValidationInput {
  name: string
  sequenceText: string
  hasSequenceFile: boolean
}

export interface TargetCreateFormValidationInput {
  targetName: string
  includeProtein: boolean
  proteinName: string
  sequenceText: string
  hasSequenceFile: boolean
}

export function validateProteinForm(input: ProteinFormValidationInput): ProteinFormErrors {
  const errors: ProteinFormErrors = {}
  if (!input.name.trim()) {
    errors.name = 'required'
  }
  const normalizedLength = proteinSequenceLength(input.sequenceText)
  const hasText = normalizedLength > 0
  if (hasText && input.hasSequenceFile) {
    // 两种输入方式同时提供时不替用户做主：必须显式清空文本或移除文件。
    errors.sequence = 'exclusive'
  } else if (!hasText && !input.hasSequenceFile) {
    errors.sequence = 'required'
  } else if (normalizedLength > MAX_PROTEIN_SEQUENCE_LENGTH) {
    errors.sequence = 'too_long'
  }
  return errors
}

export function validateTargetCreateForm(
  input: TargetCreateFormValidationInput
): TargetCreateFormErrors {
  const errors: TargetCreateFormErrors = {}
  if (!input.targetName.trim()) {
    errors.targetName = 'required'
  }
  if (input.includeProtein) {
    const proteinErrors = validateProteinForm({
      name: input.proteinName,
      sequenceText: input.sequenceText,
      hasSequenceFile: input.hasSequenceFile
    })
    if (proteinErrors.name) {
      errors.proteinName = proteinErrors.name
    }
    if (proteinErrors.sequence) {
      errors.sequence = proteinErrors.sequence
    }
  }
  return errors
}

export function hasTargetCreateErrors(errors: TargetCreateFormErrors): boolean {
  return Boolean(errors.targetName || errors.proteinName || errors.sequence)
}

export function buildTargetCreatePayload(values: {
  name: string
  uniprotId: string
  geneName: string
  description: string
}): TargetCreateInput {
  return {
    name: values.name.trim(),
    target_type: 'PROTEIN',
    uniprot_id: values.uniprotId.trim() || null,
    gene_name: values.geneName.trim() || null,
    description: values.description.trim() || null
  }
}

export function buildProteinCreatePayload(values: {
  name: string
  sequenceText: string
  fileId?: string | null
}): ProteinCreateInput {
  const name = values.name.trim()
  const sequence = values.sequenceText.trim()
  if (sequence) {
    return { name, sequence, source: 'MANUAL' }
  }
  return { name, file_id: values.fileId ?? undefined, source: 'IMPORT' }
}
