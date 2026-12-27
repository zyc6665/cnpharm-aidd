import { describe, expect, it } from 'vitest'
import {
  TOOL_INPUT_SOURCE_LABEL_KEYS,
  buildToolInputSourceOptions,
  resolveActiveInputSource,
  toolSourceOption
} from './input-sources'

describe('input-sources', () => {
  it('maps every canonical mode to an i18n label key', () => {
    expect(TOOL_INPUT_SOURCE_LABEL_KEYS).toEqual({
      upload: 'tools.inputSource.upload',
      project: 'tools.inputSource.project',
      history: 'tools.inputSource.history',
      manual: 'tools.inputSource.manual'
    })
  })

  it('builds options in order, deduplicates values and drops empty entries', () => {
    const options = buildToolInputSourceOptions([
      'upload',
      { value: 'artifact', labelKey: 'tools.inputSource.history' },
      'upload',
      { value: '  ' },
      toolSourceOption('manual', 'smiles', { testId: 'predict-source-smiles' })
    ])
    expect(options).toEqual([
      { value: 'upload', labelKey: 'tools.inputSource.upload' },
      { value: 'artifact', labelKey: 'tools.inputSource.history' },
      {
        value: 'smiles',
        labelKey: 'tools.inputSource.manual',
        testId: 'predict-source-smiles'
      }
    ])
  })

  it('keeps the current source when supported and falls back to the first usable one otherwise', () => {
    const options = buildToolInputSourceOptions([
      { value: 'disabled', label: 'x', disabled: true },
      'upload',
      'project'
    ])
    expect(resolveActiveInputSource(options, 'project')).toEqual({ value: 'project', changed: false })
    expect(resolveActiveInputSource(options, 'smiles')).toEqual({ value: 'upload', changed: true })
    expect(resolveActiveInputSource(options, 'disabled')).toEqual({ value: 'upload', changed: true })
    expect(resolveActiveInputSource([], 'smiles')).toEqual({ value: '', changed: true })
  })
})
