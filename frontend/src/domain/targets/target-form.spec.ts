import { describe, expect, it } from 'vitest'
import {
  buildProteinCreatePayload,
  buildTargetCreatePayload,
  hasTargetCreateErrors,
  validateProteinForm,
  validateTargetCreateForm
} from './target-form'

describe('靶点/蛋白录入校验', () => {
  it('只建靶点时空输入只提示靶点名称', () => {
    const errors = validateTargetCreateForm({
      targetName: '   ',
      includeProtein: false,
      proteinName: '',
      sequenceText: '',
      hasSequenceFile: false
    })
    expect(errors).toEqual({ targetName: 'required' })
    expect(hasTargetCreateErrors(errors)).toBe(true)
  })

  it('只建靶点且名称有效时不校验蛋白字段', () => {
    const errors = validateTargetCreateForm({
      targetName: 'EGFR',
      includeProtein: false,
      proteinName: '',
      sequenceText: '',
      hasSequenceFile: false
    })
    expect(errors).toEqual({})
    expect(hasTargetCreateErrors(errors)).toBe(false)
  })

  it('同时录入首条蛋白时分别校验名称与序列', () => {
    expect(
      validateTargetCreateForm({
        targetName: 'EGFR',
        includeProtein: true,
        proteinName: '',
        sequenceText: '',
        hasSequenceFile: false
      })
    ).toEqual({ proteinName: 'required', sequence: 'required' })
  })

  it('文本与文件同时提供时要求二选一', () => {
    expect(
      validateProteinForm({
        name: 'EGFR-L',
        sequenceText: 'ACDEFG',
        hasSequenceFile: true
      })
    ).toEqual({ sequence: 'exclusive' })
    expect(
      validateTargetCreateForm({
        targetName: 'EGFR',
        includeProtein: true,
        proteinName: 'EGFR-L',
        sequenceText: 'ACDEFG',
        hasSequenceFile: true
      })
    ).toEqual({ sequence: 'exclusive' })
  })

  it('文本或文件任一提供即认为序列有效', () => {
    expect(
      validateProteinForm({ name: 'P', sequenceText: 'ACDEFG', hasSequenceFile: false })
    ).toEqual({})
    expect(
      validateProteinForm({ name: 'P', sequenceText: '   ', hasSequenceFile: true })
    ).toEqual({})
  })
})

describe('录入载荷构造', () => {
  it('靶点载荷 trim 并保留选填字段（空值归一为 null）', () => {
    expect(
      buildTargetCreatePayload({
        name: '  EGFR ',
        uniprotId: ' P00533 ',
        geneName: ' ',
        description: ' receptor '
      })
    ).toEqual({
      name: 'EGFR',
      target_type: 'PROTEIN',
      uniprot_id: 'P00533',
      gene_name: null,
      description: 'receptor'
    })
  })

  it('文本优先构造 MANUAL 蛋白载荷', () => {
    expect(
      buildProteinCreatePayload({ name: ' P1 ', sequenceText: ' ACDE ', fileId: 'file-1' })
    ).toEqual({ name: 'P1', sequence: 'ACDE', source: 'MANUAL' })
  })

  it('无文本时构造 IMPORT 蛋白载荷并带 file_id', () => {
    expect(
      buildProteinCreatePayload({ name: 'P1', sequenceText: '   ', fileId: 'file-1' })
    ).toEqual({ name: 'P1', file_id: 'file-1', source: 'IMPORT' })
  })
})

describe('序列长度上限边界 (SEC-11)', () => {
  it('去空白后 100000 个字符允许提交', () => {
    expect(
      validateProteinForm({
        name: 'P1',
        sequenceText: 'A'.repeat(50000) + ' \n ' + 'c'.repeat(50000),
        hasSequenceFile: false
      })
    ).toEqual({})
  })

  it('去空白后 100001 个字符返回 too_long', () => {
    expect(
      validateProteinForm({
        name: 'P1',
        sequenceText: 'A'.repeat(100001),
        hasSequenceFile: false
      })
    ).toEqual({ sequence: 'too_long' })
  })

  it('仅空白输入仍按空输入提示 required', () => {
    expect(
      validateProteinForm({ name: 'P1', sequenceText: ' \n\t ', hasSequenceFile: false })
    ).toEqual({ sequence: 'required' })
  })
})
