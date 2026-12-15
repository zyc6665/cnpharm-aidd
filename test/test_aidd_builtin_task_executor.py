"""Historical builtin versions must fail before execution."""

from types import SimpleNamespace

import pytest

from app.tasks.executor import TaskExecutor, TaskExecutionError
from app.tasks.executors.factory import supported_executor_types


def test_task_executor_rejects_retired_builtin() -> None:
    task = SimpleNamespace(id="task-1")
    version = SimpleNamespace(config={"type": "builtin", "builtin_slug": "builtin-sdf-to-pdb"})

    assert "builtin" not in supported_executor_types()
    with pytest.raises(TaskExecutionError, match="内置执行器已下线"):
        TaskExecutor(task, version)._get_executor()
