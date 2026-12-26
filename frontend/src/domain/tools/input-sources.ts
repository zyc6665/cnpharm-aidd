/**
 * 工具输入来源的统一词汇与选项构造。
 *
 * 需求（U43）：按工具能力展示「本地上传 / 项目数据 / 历史结果 / 手动输入」，
 * 只显示当前工具确实支持的方式；表单只传自己支持的项，组件不自行猜测。
 *
 * 说明：各工具沿用的内部取值（如 `artifact` / `candidate` / `smiles`）保持不变，
 * 只通过 `mode` 统一映射到四类标准文案，避免为了换文案而重写业务判断。
 */
export type ToolInputSourceMode = 'upload' | 'project' | 'history' | 'manual'

export const TOOL_INPUT_SOURCE_MODES: readonly ToolInputSourceMode[] = [
  'upload',
  'project',
  'history',
  'manual'
]

export const TOOL_INPUT_SOURCE_LABEL_KEYS: Readonly<Record<ToolInputSourceMode, string>> = {
  upload: 'tools.inputSource.upload',
  project: 'tools.inputSource.project',
  history: 'tools.inputSource.history',
  manual: 'tools.inputSource.manual'
}

export interface ToolInputSourceOption {
  /** 表单内部使用的来源值（可为标准 mode 或既有取值）。 */
  value: string
  label?: string
  labelKey?: string
  /** 选项按钮的 data-testid（缺省由组件按 value 生成）。 */
  testId?: string
  disabled?: boolean
}

export function isToolInputSourceMode(value: unknown): value is ToolInputSourceMode {
  return typeof value === 'string' && (TOOL_INPUT_SOURCE_MODES as readonly string[]).includes(value)
}

/** 用统一文案为一个既有来源值构造选项。 */
export function toolSourceOption(
  mode: ToolInputSourceMode,
  value: string = mode,
  overrides: Partial<ToolInputSourceOption> = {}
): ToolInputSourceOption {
  return {
    value,
    labelKey: TOOL_INPUT_SOURCE_LABEL_KEYS[mode],
    ...overrides
  }
}

/**
 * 构造来源选项列表：保留传入顺序、按 value 去重、丢弃空值。
 * 调用方据此决定「只显示支持的方式」——不支持的来源根本不会出现在结果里。
 */
export function buildToolInputSourceOptions(
  entries: ReadonlyArray<ToolInputSourceOption | ToolInputSourceMode>
): ToolInputSourceOption[] {
  const next: ToolInputSourceOption[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const option = typeof entry === 'string' ? toolSourceOption(entry) : entry
    const value = typeof option.value === 'string' ? option.value.trim() : ''
    if (!value || seen.has(value)) continue
    seen.add(value)
    next.push({ ...option, value })
  }
  return next
}

/**
 * 当前来源不在支持列表里时回退到第一个支持的来源。
 * 返回 `changed` 让调用方决定是否同步自己的状态。
 */
export function resolveActiveInputSource(
  options: readonly ToolInputSourceOption[],
  current: string
): { value: string; changed: boolean } {
  if (options.some(option => option.value === current && !option.disabled)) {
    return { value: current, changed: false }
  }
  const first = options.find(option => !option.disabled) ?? options[0]
  if (!first) return { value: '', changed: Boolean(current) }
  return { value: first.value, changed: current !== first.value }
}
