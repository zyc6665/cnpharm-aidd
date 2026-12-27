/**
 * 项目内动作的权限判定（与后端 `app/services/rbac.py` 的 `PROJECT_ACTIONS` 同口径）。
 *
 * 后端契约（核对 `backend/app/tasks/service.py`、`backend/app/api/v1/targets.py`）：
 * - 提交任务 (`create_and_schedule_tool_task`) 要求 `action="run"` → runner / editor / owner；
 * - 结构/口袋预测写靶点结构要求 `action="write"` → editor / owner；
 * - 只有项目成员（`ProjectMember` 行）才算数：`listProjects` 在管理员没有成员行时会
 *   返回顶层 `role: "admin"`，但 `load_project_membership` 会按「项目不存在」拒绝，
 *   所以 `admin` 不能当作可运行角色；未知角色一律按拒绝处理（fail closed）。
 * - 后端提交不按 `Project.status` 拦截（归档项目默认不在 `listProjects` 结果里，
 *   因此会落到「无法确认项目」→ 禁用并可重试），前端不额外加严。
 */
import type { ProjectRole, ResearchProject } from '@/types/projects'

export type ProjectAction = 'read' | 'run' | 'write' | 'admin'

/** 与后端 `PROJECT_ROLE_RANK` 一致：viewer < runner < editor < owner。 */
export const PROJECT_ROLE_RANK: Readonly<Record<ProjectRole, number>> = {
  viewer: 1,
  runner: 2,
  editor: 3,
  owner: 4
}

/** 每个动作需要的最低角色等级（对应后端 `PROJECT_ACTIONS`）。 */
export const PROJECT_ACTION_MIN_RANK: Readonly<Record<ProjectAction, number>> = {
  read: PROJECT_ROLE_RANK.viewer,
  run: PROJECT_ROLE_RANK.runner,
  write: PROJECT_ROLE_RANK.editor,
  admin: PROJECT_ROLE_RANK.owner
}

export function isProjectRole(role: unknown): role is ProjectRole {
  return typeof role === 'string' && role in PROJECT_ROLE_RANK
}

/** 角色是否满足指定项目动作；未知角色/未知动作一律拒绝。 */
export function projectRoleAllows(role: unknown, action: ProjectAction): boolean {
  if (!isProjectRole(role)) return false
  const required = PROJECT_ACTION_MIN_RANK[action]
  if (required === undefined) return false
  return PROJECT_ROLE_RANK[role] >= required
}

export type ProjectAccessStatus =
  | 'not_required'
  | 'missing'
  | 'pending'
  | 'unknown'
  | 'forbidden'
  | 'allowed'

export interface ProjectAccessStateInput {
  projectId: string
  project: Pick<ResearchProject, 'id' | 'role' | 'status'> | null | undefined
  loading: boolean
  loadFailed: boolean
  loaded: boolean
  action?: ProjectAction
  /** 该表单是否必须选定项目（false 时无 projectId 视为无需校验，例如工具目录直开）。 */
  required?: boolean
}

export interface ProjectAccessState {
  status: ProjectAccessStatus
  allowed: boolean
  /** i18n key；允许时为 ''。 */
  reasonKey: string
  /** 权限不足/无法确认时是否可重试（重新拉取项目列表确认角色）。 */
  retryable: boolean
}

export const PROJECT_ACCESS_REASON_KEYS = {
  missing: 'tools.access.projectRequired',
  pending: 'tools.access.checking',
  unknown: 'tools.access.projectUnknown',
  forbiddenRun: 'tools.access.runForbidden',
  forbiddenWrite: 'tools.access.writeForbidden'
} as const

/**
 * 把「项目是否已选定 / 是否已确认角色 / 角色是否足够」收敛成一个确定状态。
 *
 * 关键约束（U42 审核口径）：
 * - 权限「重新校验中」→ pending（禁用提交 + 可重试），即使缓存里还保留旧角色；
 * - 列表刷新失败 → unknown（禁用提交 + 可重试），缓存的旧角色只能用于展示，不能授予权限；
 * - 项目不在当前列表 / 角色缺失或未知 → unknown；角色已知但不足 → forbidden；
 * - 只有本次校验成功拿到允许角色才 allowed；项目归属必须与 projectId 一致。
 */
export function resolveProjectAccessState(input: ProjectAccessStateInput): ProjectAccessState {
  const action = input.action ?? 'run'
  const required = input.required !== false
  const projectId = (input.projectId ?? '').trim()

  if (!projectId) {
    if (!required) {
      return { status: 'not_required', allowed: true, reasonKey: '', retryable: false }
    }
    return {
      status: 'missing',
      allowed: false,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.missing,
      retryable: false
    }
  }

  if (input.loading) {
    return {
      status: 'pending',
      allowed: false,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.pending,
      retryable: true
    }
  }

  if (input.loadFailed) {
    return {
      status: 'unknown',
      allowed: false,
      reasonKey: PROJECT_ACCESS_REASON_KEYS.unknown,
      retryable: true
    }
  }

  const project = input.project
  if (project && project.id === projectId) {
    const role = project.role
    if (!isProjectRole(role)) {
      return {
        status: 'unknown',
        allowed: false,
        reasonKey: PROJECT_ACCESS_REASON_KEYS.unknown,
        retryable: true
      }
    }
    if (!projectRoleAllows(role, action)) {
      return {
        status: 'forbidden',
        allowed: false,
        reasonKey:
          action === 'write'
            ? PROJECT_ACCESS_REASON_KEYS.forbiddenWrite
            : PROJECT_ACCESS_REASON_KEYS.forbiddenRun,
        retryable: true
      }
    }
    return { status: 'allowed', allowed: true, reasonKey: '', retryable: false }
  }

  // 没有确认到归属一致的项目记录：无权限/不存在/列表尚未成功加载都按「无法确认」处理。
  return {
    status: 'unknown',
    allowed: false,
    reasonKey: PROJECT_ACCESS_REASON_KEYS.unknown,
    retryable: true
  }
}
