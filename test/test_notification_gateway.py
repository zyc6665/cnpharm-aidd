"""业务消息通知网关测试（Issue #386，附件1 §3.5.1）。

网关用 httpx.MockTransport 模拟；sleep 注入为记录函数，测试不真实等待。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings  # noqa: E402
from app.services import notification_gateway as gateway  # noqa: E402

GATEWAY_URL = "http://notify.internal.local/api/v1/events"
API_TOKEN = "notify-test-token-7d1e"


class RecordingLogger:
    def __init__(self) -> None:
        self.messages: list[str] = []

    def _record(self, msg, *args, **kwargs):
        self.messages.append(msg % args if args else str(msg))

    warning = _record
    info = _record
    debug = _record
    error = _record


class Recorder:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        item = self.responses.pop(0) if self.responses else 200
        if isinstance(item, Exception):
            raise item
        return httpx.Response(item, json={"ok": item < 400})


@pytest.fixture
def gateway_on(monkeypatch):
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_ENABLED", True)
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_URL", GATEWAY_URL)
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_API_TOKEN", API_TOKEN)
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_TIMEOUT_SECONDS", 0.5)
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_MAX_RETRIES", 2)


@pytest.fixture
def log(monkeypatch) -> RecordingLogger:
    recorder = RecordingLogger()
    monkeypatch.setattr(gateway, "logger", recorder)
    return recorder


def _event(**overrides) -> gateway.BusinessNotificationEvent:
    fields = dict(
        event_type="task.completed",
        resource_type="task",
        resource_id="task-1",
        status="completed",
        title="计算任务已完成",
        user_id="user-1",
    )
    fields.update(overrides)
    return gateway.BusinessNotificationEvent(**fields)


def _sleeps():
    calls: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        calls.append(seconds)

    return calls, fake_sleep


@pytest.mark.asyncio
async def test_disabled_by_default_makes_no_request():
    assert settings.NOTIFY_GATEWAY_ENABLED is False
    recorder = Recorder([200])
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.send_business_notification(_event(), client=client)
    assert result.skipped is True
    assert result.delivered is False
    assert recorder.requests == []


@pytest.mark.asyncio
async def test_enabled_without_url_is_skipped(gateway_on, monkeypatch, log):
    monkeypatch.setattr(settings, "NOTIFY_GATEWAY_URL", None)
    result = await gateway.send_business_notification(_event())
    assert result.skipped is True
    assert result.error == "not_configured"


@pytest.mark.asyncio
async def test_success_sends_payload_and_idempotency_headers(gateway_on):
    recorder = Recorder([200])
    calls, fake_sleep = _sleeps()
    event = _event()
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.send_business_notification(
            event, client=client, sleep=fake_sleep
        )
    assert result.delivered is True
    assert result.attempts == 1
    assert result.status_code == 200
    assert calls == []

    request = recorder.requests[0]
    assert str(request.url) == GATEWAY_URL
    assert request.headers["X-Event-Id"] == event.event_id
    assert request.headers["Authorization"] == f"Bearer {API_TOKEN}"
    body = json.loads(request.content)
    assert body["event_id"] == event.event_id
    assert body["event_type"] == "task.completed"
    assert body["resource_id"] == "task-1"
    assert body["source"] == gateway.EVENT_SOURCE
    assert body["occurred_at"]


@pytest.mark.asyncio
async def test_5xx_is_retried_with_backoff_and_same_event_id(gateway_on):
    recorder = Recorder([503, 502, 200])
    calls, fake_sleep = _sleeps()
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.send_business_notification(
            _event(), client=client, sleep=fake_sleep
        )
    assert result.delivered is True
    assert result.attempts == 3
    assert calls == [0.5, 1.0]
    event_ids = {req.headers["X-Event-Id"] for req in recorder.requests}
    assert len(event_ids) == 1


@pytest.mark.asyncio
async def test_4xx_is_not_retried(gateway_on, log):
    recorder = Recorder([400, 200])
    calls, fake_sleep = _sleeps()
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.send_business_notification(
            _event(), client=client, sleep=fake_sleep
        )
    assert result.delivered is False
    assert result.attempts == 1
    assert result.status_code == 400
    assert result.error == "http_400"
    assert len(recorder.requests) == 1
    assert calls == []


@pytest.mark.asyncio
async def test_network_errors_exhaust_retries_without_raising(gateway_on, log):
    recorder = Recorder([httpx.ConnectError("refused")] * 3)
    calls, fake_sleep = _sleeps()
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.send_business_notification(
            _event(), client=client, sleep=fake_sleep
        )
    assert result.delivered is False
    assert result.attempts == 3
    assert result.error == "network:ConnectError"
    assert calls == [0.5, 1.0]

    # 脱敏日志：只有网关主机名，不含 token、完整路径或用户数据。
    joined = "\n".join(log.messages)
    assert "notify.internal.local" in joined
    assert API_TOKEN not in joined
    assert "/api/v1/events" not in joined
    assert "user-1" not in joined


@pytest.mark.asyncio
async def test_unexpected_client_error_never_raises(gateway_on, log):
    class BrokenClient:
        async def post(self, *args, **kwargs):
            raise RuntimeError("boom with secret path /etc/x")

    result = await gateway.send_business_notification(
        _event(), client=BrokenClient(), sleep=_sleeps()[1]
    )
    assert result.delivered is False
    assert result.error == "unexpected:RuntimeError"
    assert "/etc/x" not in "\n".join(log.messages)


@pytest.mark.asyncio
async def test_notify_task_terminal_maps_timeout(gateway_on):
    recorder = Recorder([200])
    async with httpx.AsyncClient(transport=httpx.MockTransport(recorder.handler)) as client:
        result = await gateway.notify_task_terminal(
            "task-9", "timeout", user_id="u-9", project_id=None, client=client
        )
    assert result.delivered is True
    body = json.loads(recorder.requests[0].content)
    assert body["event_type"] == "task.timeout"
    assert body["status"] == "timeout"
    assert body["user_id"] == "u-9"
    assert body["project_id"] is None


@pytest.mark.asyncio
async def test_worker_helper_is_noop_when_disabled(monkeypatch):
    from app.worker import tasks as worker_tasks

    async def must_not_be_called(*args, **kwargs):
        raise AssertionError("关闭时不应调用通知网关")

    monkeypatch.setattr(gateway, "notify_task_terminal", must_not_be_called)
    await worker_tasks.notify_business_gateway(
        SimpleNamespace(id="t-1", user_id="u-1", project_id=None), "completed"
    )


@pytest.mark.asyncio
async def test_worker_helper_swallows_gateway_exceptions(gateway_on, monkeypatch):
    from app.worker import tasks as worker_tasks

    called: list[tuple] = []

    async def exploding(*args, **kwargs):
        called.append((args, kwargs))
        raise RuntimeError("gateway exploded")

    monkeypatch.setattr(gateway, "notify_task_terminal", exploding)
    await worker_tasks.notify_business_gateway(
        SimpleNamespace(id="t-2", user_id="u-2", project_id="p-2"), "failed"
    )
    assert called and called[0][0] == ("t-2", "failed")
