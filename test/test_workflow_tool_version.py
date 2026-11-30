"""Workflow tool version resolution tests."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.common.exceptions import ValidationException  # noqa: E402
from app.services.workflow_tool_version import load_resolved_tool_version  # noqa: E402


class _FakeResult:
    def __init__(self, version):
        self._version = version

    def scalar_one_or_none(self):
        return self._version


class _FakeDb:
    def __init__(self, version):
        self._version = version
        self.calls = 0

    async def execute(self, statement):
        self.calls += 1
        return _FakeResult(self._version)


@pytest.mark.asyncio
async def test_load_resolved_tool_version_returns_live_version_without_query():
    current = SimpleNamespace(id="version-2", version="2.0.0")
    tool = SimpleNamespace(
        current_version_id="version-2",
        current_version=current,
    )

    resolved = await load_resolved_tool_version(
        None, tool=tool, resolved_version_id="version-2"
    )

    assert resolved is current


@pytest.mark.asyncio
async def test_load_resolved_tool_version_loads_pinned_snapshot():
    current = SimpleNamespace(id="version-2", version="2.0.0")
    pinned = SimpleNamespace(id="version-1", version="1.0.0")
    tool = SimpleNamespace(
        current_version_id="version-2",
        current_version=current,
    )
    db = _FakeDb(pinned)

    resolved = await load_resolved_tool_version(
        db, tool=tool, resolved_version_id="version-1"
    )

    assert resolved is pinned
    assert db.calls == 1


@pytest.mark.asyncio
async def test_load_resolved_tool_version_rejects_missing_pinned_snapshot():
    tool = SimpleNamespace(
        current_version_id="version-2",
        current_version=SimpleNamespace(id="version-2", version="2.0.0"),
    )

    with pytest.raises(ValidationException, match="不存在"):
        await load_resolved_tool_version(
            _FakeDb(None), tool=tool, resolved_version_id="version-deleted"
        )
