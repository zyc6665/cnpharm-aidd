"""Background reconciliation for non-terminal workflow runs."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import math
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.cache import get_cache
from app.common.time import utcnow
from app.config import settings, use_direct_task_execution
from app.database.session import async_session_factory
from app.models.tasks import Task, TaskStatus
from app.models.tools import Tool
from app.models.users import User
from app.models.workflows import WorkflowRun
from app.tasks.direct_runner import direct_task_runner
from app.tasks.resource_lease import release_task_resource_reservation
from app.tasks.service import create_and_schedule_tool_task
from app.tasks.state_machine import TaskStateMachine
from app.services.workflow_run_timeout import workflow_run_timeout_decision
from app.services.workflow_runs import sync_workflow_run


logger = logging.getLogger(__name__)

NON_TERMINAL_WORKFLOW_RUN_STATUSES = ("pending", "waiting_task")
WORKFLOW_RECONCILE_LOCK_KEY = "workflow:reconcile:lock"

# 总墙钟上限（P3-1）：活动锚点会随每次子任务创建/节点重试前移，只按「距上次
# 活动」判超时，一个不断重试或不断派生新子任务的 run 永远不会失败。再加一道
# 绝对上限：max(有效超时 × 2, TASK_TIMEOUT_MAX_SECONDS)。下限取单个任务的
# 平台上限（7 天），避免 12h 兜底图被过早判死；2 倍覆盖「多个 72h 节点串行」
# 与 loop 多轮这类合法长任务。
ANCHOR_DRIFT_HARD_CAP_MULTIPLIER = 2.0

ScheduleTaskFn = Callable[..., Awaitable[object]]


def _naive_utc(value: datetime | None) -> datetime | None:
    """统一成无时区 UTC，避免 aware/naive 混算抛 TypeError（库里是 naive）。"""
    if value is None:
        return None
    if value.tzinfo is not None:
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


# Q-07d：结构性畸形 definition 每轮巡检都会命中同一条 run，不能每轮都刷
# warning。按 (run_id, reason) 记录已告警过的组合：首次 warning，之后降为
# debug；超过上限按 FIFO 淘汰，避免长跑进程中无限增长。
_TIMEOUT_FALLBACK_LOG_LIMIT = 1024
_timeout_fallback_logged: OrderedDict[tuple[str, str], None] = OrderedDict()


def _log_timeout_fallback(
    run_id: str,
    reason: str,
    *,
    timeout_seconds: int,
) -> None:
    """记录一次超时推导兜底；同一 run 的同一原因只告警一次。"""
    key = (run_id, reason)
    if key in _timeout_fallback_logged:
        _timeout_fallback_logged.move_to_end(key)
        logger.debug(
            "Workflow run %s timeout derivation still fell back to %ss: %s",
            run_id,
            timeout_seconds,
            reason,
        )
        return
    _timeout_fallback_logged[key] = None
    if len(_timeout_fallback_logged) > _TIMEOUT_FALLBACK_LOG_LIMIT:
        _timeout_fallback_logged.popitem(last=False)
    logger.warning(
        "Workflow run %s timeout derivation fell back to %ss "
        "because the definition is not derivable: %s",
        run_id,
        timeout_seconds,
        reason,
    )


def _expire_timed_out_run(
    run: WorkflowRun,
    *,
    timeout_seconds: int | None = None,
    anchor: datetime | None = None,
    tool_timeout_minutes: dict[str, int] | None = None,
) -> bool:
    """把超过有效超时的非终结 run 置为 failure。

    有效超时由 ``workflow_run_timeout_decision`` 按画布关键路径推导（Q-07），
    调用方每轮只算一次并传入；不传时按 run 自身 definition 推导。

    超时锚点不能只看 ``run.created_at``：``prepare_workflow_node_retry`` 重试
    单个节点时会把 run 重置回 pending，但保留原 ``created_at``（见
    ``workflow_run_retry.py``）。若仍以创建时间计时，一个「跑了很久后才重试」
    的 run 会在下一轮巡检被立刻判死。因此调用方传入最近活动时间
    ``max(run.created_at, 该 run 名下子任务 created_at 的最大值)``——重试会
    产生新的子任务，锚点自然前移，无需新增列/迁移。

    除了「距上次活动」的判据，还有一道总墙钟上限（``created_at`` 起算的
    ``ANCHOR_DRIFT_HARD_CAP_MULTIPLIER × 有效超时``，且不低于单个任务的平台
    上限）：锚点会被重试/新子任务不断前移，没有绝对上限的 run 永远不会失败。

    只对 ``reconcile_waiting_workflow_runs`` 选出的非终结 run 调用。返回 True
    表示本次已把该 run 收敛为 failure（调用方据此计入 processed 并跳过同步）。
    """
    if timeout_seconds is not None:
        effective_timeout = int(timeout_seconds)
    else:
        effective_timeout, fallback_reason = workflow_run_timeout_decision(
            run.definition,
            tool_timeout_minutes=tool_timeout_minutes,
        )
        if fallback_reason:
            _log_timeout_fallback(
                str(run.id),
                fallback_reason,
                timeout_seconds=effective_timeout,
            )
    if effective_timeout <= 0:
        return False
    now = utcnow()
    created_at = _naive_utc(run.created_at)
    started_at = _naive_utc(anchor if anchor is not None else run.created_at)
    if started_at is None:
        return False

    activity_expired = now - started_at >= timedelta(seconds=effective_timeout)
    hard_cap_seconds = max(
        int(effective_timeout * ANCHOR_DRIFT_HARD_CAP_MULTIPLIER),
        int(getattr(settings, "TASK_TIMEOUT_MAX_SECONDS", 0) or 0),
    )
    wall_clock_expired = (
        created_at is not None
        and now - created_at >= timedelta(seconds=hard_cap_seconds)
    )
    if not (activity_expired or wall_clock_expired):
        return False

    run.status = "failure"
    if activity_expired:
        run.error_message = (
            "Workflow run timed out: last activity at "
            f"{started_at.isoformat()} exceeded "
            f"effective timeout {effective_timeout}s "
            f"(WORKFLOW_RUN_TIMEOUT_SECONDS={int(settings.WORKFLOW_RUN_TIMEOUT_SECONDS)})"
        )
    else:
        run.error_message = (
            "Workflow run timed out: wall-clock lifetime since "
            f"{created_at.isoformat()} exceeded hard cap {hard_cap_seconds}s "
            f"(effective timeout {effective_timeout}s; retries kept moving "
            "the activity anchor)"
        )
    run.finished_at = now
    return True


async def _latest_child_task_created_at(
    db: AsyncSession,
    *,
    run_id: str,
) -> datetime | None:
    """返回该 run 名下子任务的最新创建时间；没有子任务时返回 None。"""
    result = await db.execute(
        select(func.max(Task.created_at)).where(Task.workflow_run_id == run_id)
    )
    return result.scalar_one_or_none()


def _terminate_child_task_execution(task: Task, *, was_running: bool) -> None:
    """尽力终止子任务的执行体（P1-2）。

    ``mark_timeout`` 只改数据库状态，不会让 worker/容器停下来：

    - RUNNING：必须 ``revoke_task(terminate=True, signal="SIGTERM")`` 撤掉活跃
      子进程，否则 GPU 作业继续跑、配额却已归还 → 后续调度超卖。direct 执行
      模式没有 broker 消息，按 ``cancellation.py`` 的语义交给 direct runner。
    - QUEUED：消息还在 broker 里，``terminate=False`` 撤销即可，避免 worker
      之后把这条消息取走。

    这是尽力而为的同步调用（broker IO），失败只记日志：父 run 仍必须收口。
    """
    if use_direct_task_execution():
        try:
            direct_task_runner.cancel_task(str(task.id))
        except Exception:  # noqa: BLE001 - direct runner 不可用时交给 stale 回收
            logger.exception(
                "Failed to cancel direct execution of timed-out child task %s",
                task.id,
            )
        return

    celery_task_id = task.celery_task_id
    if not celery_task_id:
        if was_running:
            logger.warning(
                "Timed-out child task %s is RUNNING but has no celery_task_id; "
                "cannot terminate its worker process",
                task.id,
            )
        return
    try:
        from app.tasks.queue_manager import TaskQueueManager

        try:
            TaskQueueManager.revoke_task(
                celery_task_id,
                terminate=was_running,
                signal="SIGTERM",
            )
        except TypeError:
            # 兼容只有单参数签名的轻量测试替身/旧集成。
            TaskQueueManager.revoke_task(celery_task_id)
    except Exception:  # noqa: BLE001 - broker 不可用时交给 stale 回收
        logger.exception(
            "Failed to revoke %s child task %s for timed-out workflow run",
            "running" if was_running else "queued",
            task.id,
        )


async def _timeout_open_child_tasks(
    db: AsyncSession,
    *,
    run_id: str,
    timeout_seconds: int,
) -> int:
    """把超时 run 下仍开着的子任务（RUNNING / QUEUED）显式置为 TIMEOUT。

    父 run 落 failure 前先做这一步，避免「父 run 已失败、子任务继续烧算力」：

    - RUNNING：worker 已经在算，置 TIMEOUT、``terminate=True`` 终止执行体，
      **不归还租约**——worker 退出前仍持有它，提前归还会让配额超卖；
    - QUEUED：消息还在 broker 里，不处理的话 worker 照样会取走执行。
      置 TIMEOUT、``terminate=False`` 撤销消息并归还租约。

    单个子任务失败只记日志：子任务收敛失败不能反过来阻止父 run 收口。
    """
    result = await db.execute(
        select(Task)
        .where(
            Task.workflow_run_id == run_id,
            Task.status.in_(
                (TaskStatus.RUNNING.value, TaskStatus.QUEUED.value)
            ),
        )
        .with_for_update()
    )
    timed_out = 0
    for task in result.scalars().all():
        was_running = task.status == TaskStatus.RUNNING.value
        try:
            TaskStateMachine.mark_timeout(
                task,
                error_message=(
                    f"Workflow run timed out after {timeout_seconds}s"
                ),
                progress_message="工作流超时",
            )
        except Exception:  # noqa: BLE001 - 状态已被并发改写时跳过该行
            logger.exception(
                "Failed to mark child task %s of timed-out workflow run %s as TIMEOUT",
                task.id,
                run_id,
            )
            continue
        # 只改数据库状态不会停掉 worker：RUNNING 必须 terminate 活跃子进程，
        # QUEUED 撤销 broker 消息。尽力而为，失败不影响收口。
        _terminate_child_task_execution(task, was_running=was_running)
        if was_running:
            # 与 cancellation.py 一致：running worker 可能仍持有租约到执行器
            # finally 退出，这里归还会让后续调度超卖。交给执行器退出时释放。
            logger.info(
                "Keep resource reservation of timed-out RUNNING child task %s "
                "until its worker exits (workflow run %s)",
                task.id,
                run_id,
            )
        else:
            # 与排队超时巡检一致：只有状态机接受超时后才归还租约，避免把已被
            # worker 接管的任务配额提前释放。
            try:
                await release_task_resource_reservation(
                    task,
                    reason="workflow_run_timeout",
                )
            except Exception:  # noqa: BLE001 - 租约归还失败交给 stale 回收
                logger.exception(
                    "Failed to release resource reservation for timed-out child task %s",
                    task.id,
                )
        timed_out += 1
    return timed_out


def _definition_budget_nodes(definition: Any) -> Iterator[dict[str, Any]]:
    """遍历参与预算推导的节点（顶层 + loop body），对脏数据保持沉默。"""
    if not isinstance(definition, dict):
        return
    nodes = definition.get("nodes")
    if not isinstance(nodes, list):
        return
    for node in nodes:
        if not isinstance(node, dict):
            continue
        yield node
        body = node.get("body")
        if isinstance(body, list):
            for child in body:
                if isinstance(child, dict):
                    yield child


def _tool_timeout_minutes_from_version(tool: Tool) -> int | None:
    """从工具的当前版本配置取真实执行时限（分钟），按平台上限截断。"""
    config = getattr(getattr(tool, "current_version", None), "config", None)
    minutes: int | None = None
    if isinstance(config, dict):
        profile = config.get("resource_profile")
        if isinstance(profile, dict):
            value = profile.get("timeout_minutes")
            if (
                isinstance(value, (int, float))
                and not isinstance(value, bool)
                and value > 0
            ):
                minutes = int(math.ceil(float(value)))
    if minutes is None:
        timeout_sec = getattr(tool, "timeout_sec", None)
        if (
            isinstance(timeout_sec, (int, float))
            and not isinstance(timeout_sec, bool)
            and timeout_sec > 0
        ):
            minutes = int(math.ceil(float(timeout_sec) / 60.0))
    if minutes is None:
        return None
    max_seconds = int(getattr(settings, "TASK_TIMEOUT_MAX_SECONDS", 0) or 0)
    if max_seconds > 0:
        minutes = min(minutes, max(1, max_seconds // 60))
    return max(1, minutes)


async def _tool_timeout_minutes_index(
    db: AsyncSession,
    definition: Any,
) -> dict[str, int]:
    """加载定义里各工具的真实时限（分钟），供超时推导覆盖平台工具表。

    自定义/用户工具不在 ``platform_tool_seeding.TOOL_TIMEOUT_MINUTES`` 里，
    若按默认 60 分钟估，长任务会退回 12h floor（Q-07 返修 P2-3）。这里按
    slug/tool_id 批量查库，取 ``resource_profile.timeout_minutes``（缺失时
    退回 ``tools.timeout_sec``），并按 ``TASK_TIMEOUT_MAX_SECONDS`` 截断。

    查询失败不阻断巡检：返回空索引，推导退回平台工具表。
    """
    slugs: set[str] = set()
    tool_ids: set[str] = set()
    for node in _definition_budget_nodes(definition):
        slug = str(node.get("tool_slug") or "").strip()
        if slug:
            slugs.add(slug)
        tool_id = str(node.get("tool_id") or "").strip()
        if tool_id:
            tool_ids.add(tool_id)
    if not slugs and not tool_ids:
        return {}

    conditions = []
    if slugs:
        conditions.append(Tool.slug.in_(sorted(slugs)))
    if tool_ids:
        conditions.append(Tool.id.in_(sorted(tool_ids)))
    try:
        result = await db.execute(
            select(Tool)
            .options(selectinload(Tool.current_version))
            .where(or_(*conditions))
        )
        tools = list(result.scalars().all())
    except Exception:  # noqa: BLE001 - 超时推导不能因工具查询失败而中断巡检
        logger.exception(
            "Failed to load tool timeouts for workflow timeout derivation"
        )
        return {}

    index: dict[str, int] = {}
    for tool in tools:
        minutes = _tool_timeout_minutes_from_version(tool)
        if minutes is None:
            continue
        if tool.slug:
            index[str(tool.slug)] = minutes
        index[str(tool.id)] = minutes
    return index


async def reconcile_waiting_workflow_runs(
    db: AsyncSession,
    *,
    batch_size: int,
    schedule_task_fn: ScheduleTaskFn,
) -> int:
    processed = 0
    processed_run_ids: set[str] = set()

    # Claim one run per transaction boundary. Downstream scheduling helpers
    # commit their session, so selecting a whole batch up front would release
    # locks for not-yet-processed rows and allow another instance to race.
    while processed < max(int(batch_size), 0):
        result = await db.execute(
            select(WorkflowRun)
            .where(
                WorkflowRun.status.in_(NON_TERMINAL_WORKFLOW_RUN_STATUSES),
                WorkflowRun.id.not_in(processed_run_ids),
            )
            .order_by(WorkflowRun.created_at.asc(), WorkflowRun.id.asc())
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        run = result.scalar_one_or_none()
        if run is None:
            break
        # Capture scalar identity before any downstream call: a failure path may
        # roll the session back, and reading an expired ORM attribute afterwards
        # raises MissingGreenlet in the async session.
        run_id = str(run.id)
        owner_id = str(run.owner_id)
        processed_run_ids.add(run_id)

        # 超时判定 + 子任务收口整段都必须在逐 run 的异常保护内：工具时限查询、
        # 子任务活动时间查询、子任务收口任何一步抛错都不能中断整批巡检
        # （与下面的 sync_workflow_run 保护语义一致，P2-1）。
        expired = False
        try:
            tool_timeout_minutes = await _tool_timeout_minutes_index(
                db, run.definition
            )
            effective_timeout, fallback_reason = workflow_run_timeout_decision(
                run.definition,
                tool_timeout_minutes=tool_timeout_minutes,
            )
            if fallback_reason:
                _log_timeout_fallback(
                    run_id,
                    fallback_reason,
                    timeout_seconds=effective_timeout,
                )
            # 锚点 = max(run.created_at, 子任务最新 created_at)。节点级重试会把
            # run 重置为 pending 却保留 created_at，只按 run 创建时间计时会让
            # 重试后的 run 立刻被判超时；重试新建的子任务会自然把锚点前移
            # （总墙钟上限另由 _expire_timed_out_run 兜住）。
            latest_child_created_at = await _latest_child_task_created_at(
                db, run_id=run_id
            )
            anchor = max(
                (
                    value
                    for value in (
                        _naive_utc(run.created_at),
                        _naive_utc(latest_child_created_at),
                    )
                    if value
                ),
                default=None,
            )
            if _expire_timed_out_run(
                run, timeout_seconds=effective_timeout, anchor=anchor
            ):
                # 先收口子任务再落父 run：父 run 一旦 terminal，巡检就不再回来
                # 处理这条 run，留下的 RUNNING/QUEUED 子任务会继续烧算力。
                timed_out_tasks = await _timeout_open_child_tasks(
                    db,
                    run_id=run_id,
                    timeout_seconds=effective_timeout,
                )
                logger.warning(
                    "Mark workflow run %s as failure: %s (timed out %d child task(s))",
                    run_id,
                    run.error_message,
                    timed_out_tasks,
                )
                await db.commit()
                expired = True
        except Exception:
            logger.exception("Failed to reconcile workflow run %s", run_id)
            await db.rollback()
            expired = False
            processed += 1
            continue
        if expired:
            processed += 1
            continue

        owner = await db.get(User, owner_id)
        if not owner:
            logger.warning("Skip workflow run %s because owner %s is missing", run_id, owner_id)
            await db.commit()
            continue

        try:
            await sync_workflow_run(
                db,
                current_user=owner,
                run_id=run_id,
                schedule_task_fn=schedule_task_fn,
            )
        except Exception:
            # One broken run must not stall reconciliation for every run behind
            # it: log, release the claim, count it as visited, and retry on the
            # next interval.
            logger.exception("Failed to reconcile workflow run %s", run_id)
            await db.rollback()
        processed += 1

    return processed


async def reconcile_all_waiting_workflow_runs(
    *,
    batch_size: int | None = None,
) -> int:
    cache = get_cache()
    lock_token = uuid4().hex
    lock_ttl = max(int(settings.WORKFLOW_RECONCILE_LOCK_TTL_SECONDS), 1)
    acquired = await cache.set(
        WORKFLOW_RECONCILE_LOCK_KEY,
        lock_token,
        ex=lock_ttl,
        nx=True,
    )
    if not acquired:
        logger.debug("Skip workflow reconciliation because another instance owns the lock")
        return 0

    renewal_task = asyncio.create_task(
        _renew_workflow_lock(cache, lock_token, lock_ttl),
        name="workflow-reconcile-lock-renewal",
    )
    reconcile_task = asyncio.create_task(
        _reconcile_workflow_runs(batch_size=batch_size),
        name="workflow-reconcile-work",
    )
    try:
        done, _ = await asyncio.wait(
            {reconcile_task, renewal_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        if reconcile_task in done:
            return await reconcile_task

        renewal_error = renewal_task.exception()
        if renewal_error is not None:
            raise RuntimeError("Workflow reconcile lock renewal failed") from renewal_error
        raise RuntimeError("Workflow reconcile lock was lost")
    finally:
        if not reconcile_task.done():
            reconcile_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await reconcile_task
        renewal_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await renewal_task
        await cache.delete_if_value(WORKFLOW_RECONCILE_LOCK_KEY, lock_token)


async def _reconcile_workflow_runs(*, batch_size: int | None) -> int:
    async with async_session_factory() as session:
        return await reconcile_waiting_workflow_runs(
            session,
            batch_size=batch_size or settings.WORKFLOW_RECONCILE_BATCH_SIZE,
            schedule_task_fn=create_and_schedule_tool_task,
        )


async def _renew_workflow_lock(cache, lock_token: str, lock_ttl: int) -> None:
    interval = max(lock_ttl / 3, 1.0)
    while True:
        await asyncio.sleep(interval)
        renewed = await cache.expire_if_value(
            WORKFLOW_RECONCILE_LOCK_KEY,
            lock_token,
            lock_ttl,
        )
        if not renewed:
            logger.warning("Workflow reconcile lock was lost during renewal")
            return


class WorkflowReconcileLoop:
    """Periodically reconcile workflow runs whose tasks may have advanced."""

    def __init__(
        self,
        *,
        reconcile: Callable[[], Awaitable[object]],
        interval_seconds: float,
    ) -> None:
        self._reconcile = reconcile
        self._interval_seconds = interval_seconds
        self._task: asyncio.Task | None = None
        self._stop_event: asyncio.Event | None = None

    @property
    def is_running(self) -> bool:
        return bool(self._task and not self._task.done())

    def start(self) -> None:
        if self.is_running:
            return
        self._stop_event = asyncio.Event()
        self._task = asyncio.create_task(self._run(), name="workflow-reconcile-loop")

    async def stop(self) -> None:
        if not self._task:
            return
        if self._stop_event:
            self._stop_event.set()
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task

    async def _run(self) -> None:
        assert self._stop_event is not None
        while not self._stop_event.is_set():
            try:
                await self._reconcile()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Workflow background reconciliation failed")
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._interval_seconds)
            except TimeoutError:
                continue


workflow_reconcile_loop = WorkflowReconcileLoop(
    reconcile=reconcile_all_waiting_workflow_runs,
    interval_seconds=float(settings.WORKFLOW_RECONCILE_INTERVAL_SECONDS),
)


__all__ = [
    "NON_TERMINAL_WORKFLOW_RUN_STATUSES",
    "WORKFLOW_RECONCILE_LOCK_KEY",
    "WorkflowReconcileLoop",
    "reconcile_all_waiting_workflow_runs",
    "reconcile_waiting_workflow_runs",
    "workflow_reconcile_loop",
]
