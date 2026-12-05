"""Background reconciliation for non-terminal workflow runs."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import get_cache
from app.common.time import utcnow
from app.config import settings
from app.database.session import async_session_factory
from app.models.tasks import Task, TaskStatus
from app.models.users import User
from app.models.workflows import WorkflowRun
from app.tasks.resource_lease import release_task_resource_reservation
from app.tasks.service import create_and_schedule_tool_task
from app.tasks.state_machine import TaskStateMachine
from app.services.workflow_run_timeout import workflow_run_timeout_decision
from app.services.workflow_runs import sync_workflow_run


logger = logging.getLogger(__name__)

NON_TERMINAL_WORKFLOW_RUN_STATUSES = ("pending", "waiting_task")
WORKFLOW_RECONCILE_LOCK_KEY = "workflow:reconcile:lock"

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

    只对 ``reconcile_waiting_workflow_runs`` 选出的非终结 run 调用。返回 True
    表示本次已把该 run 收敛为 failure（调用方据此计入 processed 并跳过同步）。
    """
    if timeout_seconds is not None:
        effective_timeout = int(timeout_seconds)
    else:
        effective_timeout, fallback_reason = workflow_run_timeout_decision(
            run.definition
        )
        if fallback_reason:
            _log_timeout_fallback(
                str(run.id),
                fallback_reason,
                timeout_seconds=effective_timeout,
            )
    if effective_timeout <= 0:
        return False
    started_at = _naive_utc(anchor if anchor is not None else run.created_at)
    if started_at is None:
        return False
    now = utcnow()
    if now - started_at < timedelta(seconds=effective_timeout):
        return False
    run.status = "failure"
    run.error_message = (
        "Workflow run timed out: last activity at "
        f"{started_at.isoformat()} exceeded "
        f"effective timeout {effective_timeout}s "
        f"(WORKFLOW_RUN_TIMEOUT_SECONDS={int(settings.WORKFLOW_RUN_TIMEOUT_SECONDS)})"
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


async def _timeout_open_child_tasks(
    db: AsyncSession,
    *,
    run_id: str,
    timeout_seconds: int,
) -> int:
    """把超时 run 下仍开着的子任务（RUNNING / QUEUED）显式置为 TIMEOUT。

    父 run 落 failure 前先做这一步，避免「父 run 已失败、子任务继续烧算力」：

    - RUNNING：worker 已经在算，置 TIMEOUT 并释放租约；
    - QUEUED：消息还在 broker 里，不处理的话 worker 照样会取走执行。
      除置 TIMEOUT、释放租约外，还尽力 revoke 对应 broker 消息。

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
        was_queued = task.status == TaskStatus.QUEUED.value
        celery_task_id = task.celery_task_id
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
        # 排队中的消息必须在 broker 侧撤销，否则 worker 仍会取走这条消息、
        # 白白占用一个并发槽（worker 侧可见任务已 TIMEOUT 后自行退出，
        # 但消息消费与算力调度已经发生）。尽力而为，失败不影响收口。
        if was_queued and celery_task_id:
            try:
                from app.tasks.queue_manager import TaskQueueManager

                TaskQueueManager.revoke_task(celery_task_id, terminate=False)
            except Exception:  # noqa: BLE001 - broker 不可用时交给 stale 回收
                logger.exception(
                    "Failed to revoke queued child task %s message for timed-out "
                    "workflow run %s",
                    task.id,
                    run_id,
                )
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

        effective_timeout, fallback_reason = workflow_run_timeout_decision(
            run.definition
        )
        if fallback_reason:
            _log_timeout_fallback(
                run_id,
                fallback_reason,
                timeout_seconds=effective_timeout,
            )
        # 锚点 = max(run.created_at, 子任务最新 created_at)。节点级重试会把
        # run 重置为 pending 却保留 created_at，只按 run 创建时间计时会让重试
        # 后的 run 立刻被判超时；重试新建的子任务会自然把锚点前移。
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
