"""管理端工具版本示例 API 测试（#312 B 批）。"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from fastapi import Header, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = PROJECT_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import app.files.storage_path as storage_path_module  # noqa: E402
from app.auth.dependencies import (  # noqa: E402
    get_admin_user,
    get_current_user,
    get_current_user_optional,
)
from app.config import settings  # noqa: E402
from app.database.base import Base  # noqa: E402
from app.database.session import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.tools import Tool, ToolStatus, ToolVersion  # noqa: E402
from app.models.users import User, UserRole, UserStatus  # noqa: E402
from app.storage.factory import get_storage_backend  # noqa: E402


MANIFEST = {
    "api_version": "aidd.platform/tool-package",
    "kind": "ToolPackage",
    "metadata": {"slug": "example-tool", "name": "Example Tool", "version": "1.0.0"},
    "artifacts": {
        "inputs": [
            {"name": "protein_pdb", "type": "protein_structure@1", "required": True},
        ],
        "outputs": [],
    },
    "parameters_schema": {
        "type": "object",
        "properties": {"ph": {"type": "number"}},
        "additionalProperties": False,
    },
}


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    storage_root = tmp_path / "storage"
    # 固定本地后端，避免外部 STORAGE_BACKEND=minio 让单测连真实对象存储。
    monkeypatch.setattr(settings, "STORAGE_BACKEND", "local")
    monkeypatch.setattr(storage_path_module, "STORAGE_PATH", storage_root)
    monkeypatch.setattr(settings, "STORAGE_PATH", str(storage_root))
    get_storage_backend.cache_clear()
    yield
    get_storage_backend.cache_clear()


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with session_factory() as session:
        yield session
    await engine.dispose()


@pytest_asyncio.fixture
async def admin_user(db_session: AsyncSession) -> User:
    user = User(
        email="admin@example.com",
        password_hash="hashed-password",
        username="admin",
        role=UserRole.ADMIN.value,
        status=UserStatus.ACTIVE.value,
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)
    return user


@pytest_asyncio.fixture
async def tool(db_session: AsyncSession, admin_user: User) -> Tool:
    tool = Tool(
        owner_id=admin_user.id,
        name="Example Tool",
        slug="example-tool",
        status=ToolStatus.PUBLISHED.value,
        is_public=True,
    )
    db_session.add(tool)
    await db_session.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="1.0.0",
        config={"type": "k8s_job", "tool_package_manifest": MANIFEST},
    )
    db_session.add(version)
    await db_session.flush()
    tool.current_version_id = version.id
    await db_session.commit()
    await db_session.refresh(tool)
    return tool


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession, admin_user: User):
    async def override_get_db():
        yield db_session

    def _admin(authorization: str | None = Header(default=None)) -> User:
        if authorization == "Bearer admin-token":
            return admin_user
        raise HTTPException(status_code=401, detail="未提供认证凭证")

    async def override_optional(
        authorization: str | None = Header(default=None),
    ) -> User | None:
        if authorization == "Bearer admin-token":
            return admin_user
        return None

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_admin_user] = _admin
    app.dependency_overrides[get_current_user] = _admin
    app.dependency_overrides[get_current_user_optional] = override_optional

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        yield client

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_admin_example_flow_is_visible_and_applicable(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    tool: Tool,
) -> None:
    auth = {"Authorization": "Bearer admin-token"}
    version_id = tool.current_version_id

    created = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples",
        json={"name": "default", "params": {"ph": 7.4}},
        headers=auth,
    )
    assert created.status_code == 200, created.text
    example_id = created.json()["data"]["id"]
    assert created.json()["data"]["usable"] is False

    uploaded = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}/files",
        params={"field": "protein_pdb"},
        files={"file": ("protein.pdb", b"ATOM      1  N\n", "chemical/x-pdb")},
        headers=auth,
    )
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()["data"]["usable"] is True

    detail = await api_client.get(f"/api/v1/tools/{tool.id}/example")
    assert detail.status_code == 200, detail.text
    data = detail.json()["data"]
    assert data["name"] == "default"
    assert data["params"] == {"ph": 7.4}
    assert data["input_files"][0]["field"] == "protein_pdb"
    assert data["input_files"][0]["exists"] is True

    applied = await api_client.post(
        f"/api/v1/tools/{tool.id}/example/apply", headers=auth
    )
    assert applied.status_code == 200, applied.text
    assert "protein_pdb" in applied.json()["data"]["files"]

    deleted = await api_client.delete(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}",
        headers=auth,
    )
    assert deleted.status_code == 200, deleted.text

    detail_after = await api_client.get(f"/api/v1/tools/{tool.id}/example")
    assert detail_after.status_code == 200
    assert detail_after.json()["data"] is None


@pytest.mark.asyncio
async def test_admin_example_writes_require_admin_and_valid_slot(
    api_client: httpx.AsyncClient,
    tool: Tool,
) -> None:
    version_id = tool.current_version_id

    unauthenticated = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples",
        json={"name": "default", "params": {}},
    )
    assert unauthenticated.status_code == 401

    auth = {"Authorization": "Bearer admin-token"}
    created = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples",
        json={"name": "default", "params": {"ph": 7.4}},
        headers=auth,
    )
    assert created.status_code == 200, created.text
    example_id = created.json()["data"]["id"]

    bad_slot = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}/files",
        params={"field": "unknown_slot"},
        files={"file": ("x.pdb", b"ATOM", "chemical/x-pdb")},
        headers=auth,
    )
    assert bad_slot.status_code == 422, bad_slot.text


@pytest.mark.asyncio
async def test_example_schema_is_resolved_for_target_version(
    api_client: httpx.AsyncClient,
    tool: Tool,
) -> None:
    auth = {"Authorization": "Bearer admin-token"}
    response = await api_client.get(
        f"/api/v1/tools/{tool.id}/versions/{tool.current_version_id}/examples/schema",
        headers=auth,
    )
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["slots"] == [{"name": "protein_pdb", "required": True}]
    assert data["parameters_schema"]["properties"]["ph"]["type"] == "number"


@pytest.mark.asyncio
async def test_admin_example_writes_audit_records(
    api_client: httpx.AsyncClient,
    db_session: AsyncSession,
    tool: Tool,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """创建/上传/删除示例都要留管理端审计（#404）。"""
    from app.api.v1 import tools_admin as tools_admin_module
    from app.common.enums import AUDIT_ACTION, RESOURCE_TYPE

    class _Recorder:
        def __init__(self) -> None:
            self.calls: list[dict] = []

        def log_admin_operation(self, **kwargs) -> None:
            self.calls.append(kwargs)

    recorder = _Recorder()
    monkeypatch.setattr(tools_admin_module, "get_audit_logger", lambda: recorder)

    auth = {"Authorization": "Bearer admin-token"}
    version_id = tool.current_version_id

    created = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples",
        json={"name": "audited", "params": {"ph": 7.4}},
        headers=auth,
    )
    assert created.status_code == 200, created.text
    example_id = created.json()["data"]["id"]

    uploaded = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}/files",
        params={"field": "protein_pdb"},
        files={"file": ("protein.pdb", b"ATOM      1  N\n", "chemical/x-pdb")},
        headers=auth,
    )
    assert uploaded.status_code == 200, uploaded.text

    # 同槽位再传一次：旧文件退役，审计里要能看到它。
    replaced = await api_client.post(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}/files",
        params={"field": "protein_pdb"},
        files={"file": ("protein2.pdb", b"ATOM      2  N\n", "chemical/x-pdb")},
        headers=auth,
    )
    assert replaced.status_code == 200, replaced.text

    deleted = await api_client.delete(
        f"/api/v1/tools/{tool.id}/versions/{version_id}/examples/{example_id}",
        headers=auth,
    )
    assert deleted.status_code == 200, deleted.text

    assert [call["action"] for call in recorder.calls] == [
        AUDIT_ACTION.ADMIN_TOOL_CREATE,
        AUDIT_ACTION.ADMIN_TOOL_UPDATE,
        AUDIT_ACTION.ADMIN_TOOL_UPDATE,
        AUDIT_ACTION.DELETE,
    ]
    for call in recorder.calls:
        assert call["target_type"] == RESOURCE_TYPE.TOOL
        assert call["target_id"] == tool.id
        assert call["changes"]["example_id"] == example_id
        assert call["changes"]["version_id"] == version_id

    # 替换上传要交代旧文件 id；删除要带 filename 便于人工核对。
    assert len(recorder.calls[2]["changes"]["retired_files"]) == 1
    retired_entries = recorder.calls[3]["changes"]["retired_files"]
    assert len(retired_entries) == 1
    assert retired_entries[0]["filename"] == "protein2.pdb"
