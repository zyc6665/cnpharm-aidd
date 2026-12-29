import { ref, unref, type Ref } from 'vue'
import type { UploadFile } from 'ant-design-vue'
import type { TypedArtifact } from '@/types/artifacts'
import type {
  ArtifactFile,
  Task,
  TaskCreateParams,
  TaskRunPreparationPreview,
  ToolSchema,
} from '@/types/models'
import {
  buildToolRunTaskPayload,
  resolveToolRunSubmissionGate,
  type StandardArtifactInputSlot,
  type ToolRunResolvedFiles,
  type ToolRunUploadFile,
} from '@/domain/tools'
import { taskRunPreparationBlockedMessage } from '@/domain/tasks'
import { useOperationGuard } from './useOperationGuard'

type MaybeRef<T> = T | Ref<T>

export interface ToolDetailSubmissionApi {
  uploadFile: ToolRunUploadFile
  prepareTaskRun: (payload: TaskCreateParams) => Promise<TaskRunPreparationPreview>
  createTask: (payload: TaskCreateParams) => Promise<Task>
}

export interface ToolDetailSubmissionOptions {
  isLoggedIn: MaybeRef<boolean>
  toolId: MaybeRef<string | undefined>
  taskName: MaybeRef<string>
  projectId: MaybeRef<string | undefined>
  flattenedSchema: MaybeRef<ToolSchema | undefined>
  formState: Record<string, unknown>
  fileList: Record<string, UploadFile[] | undefined>
  selectedArtifacts: Record<string, ArtifactFile | undefined>
  resolvedFiles: ToolRunResolvedFiles
  standardInputSlots: MaybeRef<readonly StandardArtifactInputSlot[]>
  standardInputFileFieldBindings: MaybeRef<Record<string, string>>
  selectedStandardArtifacts: Record<string, TypedArtifact | undefined>
  selectedStandardVersionIds?: Record<string, string | undefined>
  standardInputFileList: Record<string, UploadFile[] | undefined>
  executorType: MaybeRef<string | undefined>
  missingRequiredStandardSlots: MaybeRef<readonly StandardArtifactInputSlot[]>
  api: ToolDetailSubmissionApi
  onRequireLogin: () => void
  onNoSchema: () => void
  onMissingStandardInputs: (slotNames: string[]) => void
  onBlocked: (message: string) => void
  onTaskCreated: (task: Task) => void
  /** 提交关键输入快照；每次 await 后比对，变化即作废本次提交（切项目/切来源/改文件）。 */
  getSnapshot?: () => string
}

export function useToolDetailSubmission(options: ToolDetailSubmissionOptions) {
  const submitting = ref(false)
  const guard = useOperationGuard()

  function cancel(): void {
    guard.invalidate()
    submitting.value = false
  }

  async function handleSubmit() {
    const opId = guard.begin()
    const initialSnapshot = options.getSnapshot?.()
    const stillCurrent = () =>
      guard.isCurrent(opId) &&
      (!options.getSnapshot || options.getSnapshot() === initialSnapshot)

    submitting.value = true
    try {
      const submissionGate = resolveToolRunSubmissionGate({
        isLoggedIn: unref(options.isLoggedIn),
        toolId: unref(options.toolId),
        schema: unref(options.flattenedSchema),
        missingRequiredStandardSlots: unref(options.missingRequiredStandardSlots),
      })

      if (submissionGate.status === 'requires_login') {
        options.onRequireLogin()
        return
      }

      if (submissionGate.status === 'missing_schema') {
        options.onNoSchema()
        return
      }

      if (submissionGate.status === 'missing_standard_inputs') {
        options.onMissingStandardInputs(submissionGate.slotNames)
        return
      }

      const taskPayload = await buildToolRunTaskPayload({
        toolId: submissionGate.toolId,
        taskName: unref(options.taskName),
        projectId: unref(options.projectId),
        flattenedSchema: submissionGate.schema,
        formState: options.formState,
        fileList: options.fileList,
        selectedArtifacts: options.selectedArtifacts,
        resolvedFiles: options.resolvedFiles,
        standardInputSlots: unref(options.standardInputSlots),
        standardInputFileFieldBindings: unref(options.standardInputFileFieldBindings),
        selectedStandardArtifacts: options.selectedStandardArtifacts,
        selectedStandardVersionIds: options.selectedStandardVersionIds,
        standardInputFileList: options.standardInputFileList,
        executorType: unref(options.executorType),
        uploadFile: options.api.uploadFile,
      })
      if (!stillCurrent()) return

      const preview = await options.api.prepareTaskRun(taskPayload)
      if (!stillCurrent()) return

      const blockedMessage = taskRunPreparationBlockedMessage(preview)
      if (blockedMessage) {
        options.onBlocked(blockedMessage)
        return
      }

      const task = await options.api.createTask(taskPayload)
      if (!stillCurrent()) return
      options.onTaskCreated(task)
    } catch {
      // 请求层统一提示错误
    } finally {
      if (guard.isCurrent(opId)) submitting.value = false
    }
  }

  return {
    submitting,
    handleSubmit,
    cancel,
  }
}
