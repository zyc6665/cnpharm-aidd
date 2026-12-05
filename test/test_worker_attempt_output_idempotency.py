"""同 attempt 重投时产物落盘必须幂等（Q-06b）。

审核复现：worker 在「执行器已写文件、任务事务未提交」时丢失，消息重投后
同一 attempt 从 RUNNING 续接并再次执行。续接本身不再报错，但随机文件 ID 让
第二次执行又写了一份内容相同的文件，存储里留下两份、库里只有一条记录。

本用例走真实 worker 入口与 ``PythonScriptExecutor``：第一次在收完产物之后
模拟 worker 丢失，第二次重投同一 attempt，断言存储里只有一份产物、库中一条
``TaskOutput``，且任务正常收尾为 SUCCESS。
"""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings  # noqa: E402
from app.database import session  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.models import tasks as _task_models  # noqa: F401,E402
from app.models.files import File  # noqa: E402
from app.models.tasks import Task, TaskOutput, TaskStatus  # noqa: E402
from app.models.tools import Tool, ToolVersion  # noqa: E402
from app.tasks.executors.python_script import PythonScriptExecutor  # noqa: E402
from app.worker import tasks as worker  # noqa: E402


class SimulatedWorkerLoss(BaseException):
    """模拟 worker 进程在提交事务前消失。"""


@pytest_asyncio.fixture
async def db_session_factory():
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False, autoflush=False
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield session_factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_redelivered_attempt_reuses_output_file(
    db_session_factory, tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr(session, "async_session_factory", db_session_factory)
    monkeypatch.setattr(settings, "STORAGE_BACKEND", "local")
    monkeypatch.setenv("TASK_WORK_DIR", str(tmp_path / "task-work"))
    monkeypatch.setattr(
        "app.tasks.executors.base.get_file_path",
        lambda file_id, filename: tmp_path / "artifact-storage" / file_id / filename,
    )
    monkeypatch.setattr("app.tasks.worker_capability.load_worker_capability", lambda: None)
    for function in (
        "notify_task_status",
        "notify_task_log",
        "notify_task_complete",
        "harvest_task_runtime_logs",
        "write_back_domain_results",
    ):
        monkeypatch.setattr(worker, function, AsyncMock())

    async with db_session_factory() as db:
        tool = Tool(owner_id="review-owner", name="Review fixture", slug="redelivery-review")
        db.add(tool)
        await db.flush()
        version = ToolVersion(
            tool_id=tool.id,
            version="1.0.0",
            config={
                "type": "python_script",
                "script_content": (
                    "import sys\nfrom pathlib import Path\n"
                    "(Path(sys.argv[sys.argv.index('--output-dir') + 1]) / 'artifact.txt')"
                    ".write_text('same attempt output')\n"
                ),
            },
        )
        db.add(version)
        await db.flush()
        task = Task(
            user_id="review-owner",
            tool_id=tool.id,
            tool_version_id=version.id,
            status=TaskStatus.QUEUED.value,
            extra_data={"execution_attempt_id": "review-attempt"},
        )
        db.add(task)
        await db.commit()
        task_id, version_id = task.id, version.id

    original_collect = PythonScriptExecutor._collect_output_files
    collected: list[str] = []

    async def crash_after_first_write(self):
        ids = await original_collect(self)
        assert len(ids) == 1
        collected.extend(ids)
        if len(collected) == 1:
            raise SimulatedWorkerLoss()
        return ids

    monkeypatch.setattr(PythonScriptExecutor, "_collect_output_files", crash_after_first_write)

    with pytest.raises(SimulatedWorkerLoss):
        await worker._execute_tool_task_impl_inner(task_id, version_id, "review-attempt")

    async with db_session_factory() as db:
        assert (await db.get(Task, task_id)).status == TaskStatus.RUNNING.value

    # 重投同一 attempt：从 RUNNING 续接，不能留下第二份物理产物。
    outcome = await worker._execute_tool_task_impl_inner(task_id, version_id, "review-attempt")
    assert outcome["success"] is True

    async with db_session_factory() as db:
        assert (await db.get(Task, task_id)).status == TaskStatus.SUCCESS.value
        outputs = (
            await db.scalars(select(TaskOutput).where(TaskOutput.task_id == task_id))
        ).all()
        file_rows = (await db.scalars(select(File))).all()

    physical_files = list((tmp_path / "artifact-storage").glob("*/artifact.txt"))
    assert len(outputs) == 1
    assert len(file_rows) == 1
    assert len(physical_files) == 1
    assert physical_files[0].read_text() == "same attempt output"
