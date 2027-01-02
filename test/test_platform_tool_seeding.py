"""启动期平台工具 seeding 测试（app/services/platform_tool_seeding.py）。

覆盖任务要求的 4 个断言点：
1. 库里没有 active admin → 返回 skipped=["no-owner"] 且不抛异常、库无变化；
2. 有 admin → 建出全部缺失工具，再调一次 created 为空、工具数不变（幂等）；
3. 工具已存在但版本落后 → 走 UPDATE 还原，而不是重复 INSERT 新行；
4. SEED_PLATFORM_TOOLS_ON_STARTUP=False → 启动期不执行。
"""

from __future__ import annotations

from datetime import datetime, timezone
import importlib.util
import json
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest
import pytest_asyncio
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.models  # noqa: F401 - 注册全部 ORM 模型，保证 create_all 建全表
from app.config import settings
from app.database.base import Base
from app.models.tools import Tool, ToolVersion
from app.models.users import User, UserRole, UserStatus
from app.services.platform_tool_seeding import (
    REQUIRED_TOOL_SLUGS,
    ToolchainSeedingConfigError,
    _is_local_database_url,
    build_platform_tool_specs,
    seed_platform_tools,
    seed_platform_tools_on_startup,
    validate_remote_toolchain_seeding_config,
)


# 显式列出扩展后应种出的全部 slug（防止 REQUIRED_TOOL_SLUGS 自身写错时测试自我印证）。
EXPECTED_TOOL_SLUGS = frozenset(
    {
        "lvpocket-pocket-prediction",
        "molp-pc-property-prediction",
        "msign-affinity-prediction",
        "pocket2mol-pocket-ligand-generation",
        "autodock-vina-docking",
        "boltz2-structure-prediction",
        "boltz2-affinity-prediction",
        "therapainter-peptide-prediction",
        "gromacs-md",
        "gmx-mmpbsa",
        "lddm-pocket-ligand-generation",
        "gnina-docking",
        "pocketxmol-pocket-ligand-generation",
        "pocketxmol-peptide-design",
        "ligand-preparation",
        "protein-preparation",
        "rdkit-conformer",
        "rdkit-properties",
        "sdf-to-pdb",
        "sdf-to-smiles-csv",
        "vina-docking",
    }
)


@pytest_asyncio.fixture
async def seed_db(tmp_path):
    """文件型 SQLite 隔离库（同 test_artifact_gc.py 的做法，避免跨 loop 连接问题）。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'seed.db'}")
    factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with factory() as session:
        yield session, factory
    await engine.dispose()


async def _add_admin(db) -> User:
    user = User(
        email="seed-admin@example.com",
        password_hash="hashed",
        display_name="seed-admin",
        role=UserRole.ADMIN.value,
        status=UserStatus.ACTIVE.value,
    )
    db.add(user)
    await db.commit()
    return user


async def _count(db, model) -> int:
    return (await db.execute(select(func.count()).select_from(model))).scalar_one()


@pytest.mark.asyncio
async def test_no_admin_returns_skipped_without_raising(seed_db, monkeypatch):
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)

    before = await _count(db, Tool)
    assert before == 0

    result = await seed_platform_tools(db)
    await db.commit()

    assert result == {"created": [], "existing": [], "skipped": ["no-owner"]}
    assert await _count(db, Tool) == 0


@pytest.mark.asyncio
async def test_seeds_missing_tools_then_is_idempotent(seed_db, monkeypatch):
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)

    # REQUIRED_TOOL_SLUGS 本身要等于这份显式清单（扩展后应为 10 个）。
    assert set(REQUIRED_TOOL_SLUGS) == EXPECTED_TOOL_SLUGS

    first = await seed_platform_tools(db)
    await db.commit()
    assert set(first["created"]) == EXPECTED_TOOL_SLUGS
    assert first["existing"] == []

    count_after_first = await _count(db, Tool)
    assert count_after_first == len(EXPECTED_TOOL_SLUGS)
    # 必备工具全部以 published 状态落库
    rows = (await db.execute(select(Tool.slug, Tool.status, Tool.is_public))).all()
    assert {slug for slug, _, _ in rows} == EXPECTED_TOOL_SLUGS
    from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_MODELS

    toolchain_slugs = {model["slug"] for model in TOOLCHAIN_TOOL_MODELS}
    for slug, status, is_public in rows:
        if slug in toolchain_slugs:
            # 未注入 AIDD_TOOLCHAIN_IMAGE：占位镜像不对外公开
            assert (status, is_public) == ("draft", False), slug
        else:
            assert status == "published", slug

    second = await seed_platform_tools(db)
    await db.commit()
    assert second["created"] == []
    assert set(second["existing"]) == EXPECTED_TOOL_SLUGS
    assert await _count(db, Tool) == count_after_first


@pytest.mark.asyncio
async def test_outdated_tool_is_updated_not_duplicated(seed_db, monkeypatch):
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)
    await seed_platform_tools(db)
    await db.commit()

    slug = "msign-affinity-prediction"
    tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
    version_id = tool.current_version_id
    version = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == version_id))
    ).scalar_one()
    # 人为把版本与契约改旧，模拟「已存在但落后」的库
    version.version = "0.9.0"
    version.config = {"type": "legacy"}
    await db.commit()

    count_before = await _count(db, Tool)
    result = await seed_platform_tools(db)
    await db.commit()

    assert result["created"] == []
    assert slug in result["existing"]
    assert await _count(db, Tool) == count_before  # 没有新增行

    await db.refresh(version)
    assert version.version == "1.2.0"
    assert version.config.get("type") == "k8s_job"
    assert "tool_package_manifest" in version.config


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("slug", "expected_version"),
    [
        # 20261210_01：Vina 1.2.0（支持参考配体 3D 药效团过滤）
        ("autodock-vina-docking", "1.2.0"),
        # 20261127_01：镜像 1.1.0（蛋白-小分子复合物 MD + ProLIF/MDTraj 相互作用分析）
        ("gromacs-md", "1.1.0"),
        ("boltz2-affinity-prediction", "1.0.0"),
    ],
)
async def test_outdated_new_tool_is_updated_not_duplicated(
    seed_db, monkeypatch, slug, expected_version
):
    """新增工具（含 gromacs 多工具迁移中的一条）版本落后时也走原地 UPDATE。"""
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)
    await seed_platform_tools(db)
    await db.commit()

    tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
    version = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == tool.current_version_id))
    ).scalar_one()
    version.version = "0.9.0"
    version.config = {"type": "legacy"}
    await db.commit()

    count_before = await _count(db, Tool)
    result = await seed_platform_tools(db)
    await db.commit()

    assert result["created"] == []
    assert slug in result["existing"]
    assert await _count(db, Tool) == count_before  # 没有新增行

    await db.refresh(version)
    assert version.version == expected_version
    assert version.config.get("type") == "k8s_job"
    assert "tool_package_manifest" in version.config


@pytest.mark.asyncio
async def test_startup_flag_false_skips_execution(seed_db, monkeypatch):
    db, factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    monkeypatch.setattr(settings, "SEED_PLATFORM_TOOLS_ON_STARTUP", False)
    # 让启动入口若能跑到也会命中这个隔离库；断言不执行即无任何工具落库。
    monkeypatch.setattr("app.database.session.async_session_factory", factory)

    await _add_admin(db)

    result = await seed_platform_tools_on_startup()
    assert result is None
    assert await _count(db, Tool) == 0


def _load_molp_113_migration():
    migration_path = (
        Path(__file__).resolve().parents[1]
        / "backend"
        / "alembic"
        / "versions"
        / "20261211_01_molp_pc_dir_permissions_image.py"
    )
    spec = importlib.util.spec_from_file_location("_molp_digest_guard", migration_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _assert_molp_digest(config: dict, digest: str) -> None:
    assert config["image"].endswith(f"@{digest}")
    manifest = config["tool_package_manifest"]
    for slot in ("primary", "fallback"):
        entry = manifest["runtime"]["artifacts"][slot]
        assert entry["image_digest"] == digest
        assert entry["image"].endswith(f"@{digest}")
    for variant in manifest.get("variants") or []:
        if variant.get("image"):
            assert variant["image"].endswith(f"@{digest}")


def test_seeded_molp_pc_pins_dir_permissions_113_digest() -> None:
    module = _load_molp_113_migration()
    specs = {item.slug: item for item in build_platform_tool_specs()}
    tool_spec = specs[module.SLUG]
    config = tool_spec.config

    assert tool_spec.version == module.NEW_VERSION
    assert tool_spec.changelog == module.NEW_CHANGELOG
    _assert_molp_digest(config, module.NEW_DIGEST)
    assert module.OLD_DIGEST not in json.dumps(config)


def test_molp_pc_smiles_header_migration_round_trip(tmp_path) -> None:
    curr_mod = _load_molp_113_migration()
    db_path = tmp_path / "molp_mig.db"
    engine = sa.create_engine(f"sqlite:///{db_path}")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    seeded_config = {
        "image": f"10.202.2.228:30500/aidd/compute-molp-pc@{curr_mod.OLD_DIGEST}",
        "description": f"built from {curr_mod.OLD_DIGEST}",
        "tool_package_manifest": {
            "runtime": {
                "artifacts": {
                    "primary": {
                        "image": f"10.202.2.228:30500/aidd/compute-molp-pc@{curr_mod.OLD_DIGEST}",
                        "image_digest": curr_mod.OLD_DIGEST,
                    },
                    "fallback": {
                        "image": f"10.202.2.228:30500/aidd/compute-molp-pc@{curr_mod.OLD_DIGEST}",
                        "image_digest": curr_mod.OLD_DIGEST,
                    },
                }
            },
            "variants": [
                {
                    "name": "nvidia-cuda",
                    "image": f"10.202.2.228:30500/aidd/compute-molp-pc@{curr_mod.OLD_DIGEST}",
                }
            ],
        },
    }

    with engine.begin() as conn:
        conn.execute(
            sa.text("CREATE TABLE tools (id TEXT PRIMARY KEY, slug TEXT NOT NULL, current_version_id TEXT)")
        )
        conn.execute(
            sa.text(
                "CREATE TABLE tool_versions "
                "(id TEXT PRIMARY KEY, version TEXT, changelog TEXT, config TEXT, updated_at DATETIME)"
            )
        )
        conn.execute(
            sa.text("INSERT INTO tools (id, slug, current_version_id) VALUES ('t1', :slug, 'v1')"),
            {"slug": curr_mod.SLUG},
        )
        conn.execute(
            sa.text(
                "INSERT INTO tool_versions (id, version, changelog, config, updated_at) "
                "VALUES ('v1', :ver, :cl, :cfg, :now)"
            ),
            {
                "ver": curr_mod.PREV_VERSION,
                "cl": curr_mod.OLD_CHANGELOG,
                "cfg": json.dumps(seeded_config),
                "now": now,
            },
        )

        orig_op = curr_mod.op
        curr_mod.op = Operations(MigrationContext.configure(conn))
        try:
            curr_mod.upgrade()
            row_up = conn.execute(
                sa.text("SELECT version, changelog, config, updated_at FROM tool_versions WHERE id='v1'")
            ).one()
            config_up = json.loads(row_up[2])
            assert row_up[0] == curr_mod.NEW_VERSION
            assert row_up[1] == curr_mod.NEW_CHANGELOG
            _assert_molp_digest(config_up, curr_mod.NEW_DIGEST)
            assert config_up["description"] == f"built from {curr_mod.OLD_DIGEST}"

            # 幂等验证：二次 upgrade 不重复改写
            curr_mod.upgrade()
            row_up2 = conn.execute(
                sa.text("SELECT version, changelog, config, updated_at FROM tool_versions WHERE id='v1'")
            ).one()
            assert tuple(row_up2) == tuple(row_up)

            curr_mod.downgrade()
            row_down = conn.execute(
                sa.text("SELECT version, changelog, config FROM tool_versions WHERE id='v1'")
            ).one()
            config_down = json.loads(row_down[2])
            assert row_down[0] == curr_mod.PREV_VERSION
            assert row_down[1] == curr_mod.OLD_CHANGELOG
            _assert_molp_digest(config_down, curr_mod.OLD_DIGEST)
            assert config_down["description"] == f"built from {curr_mod.OLD_DIGEST}"
        finally:
            curr_mod.op = orig_op

    engine.dispose()


def test_molp_pc_dir_permissions_migration_skips_newer_version(tmp_path) -> None:
    """库里已是更高版本时只升不降：迁移不得把版本号倒回 1.1.3。"""
    curr_mod = _load_molp_113_migration()
    db_path = tmp_path / "molp_guard.db"
    engine = sa.create_engine(f"sqlite:///{db_path}")
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    with engine.begin() as conn:
        conn.execute(
            sa.text("CREATE TABLE tools (id TEXT PRIMARY KEY, slug TEXT NOT NULL, current_version_id TEXT)")
        )
        conn.execute(
            sa.text(
                "CREATE TABLE tool_versions "
                "(id TEXT PRIMARY KEY, version TEXT, changelog TEXT, config TEXT, updated_at DATETIME)"
            )
        )
        conn.execute(
            sa.text("INSERT INTO tools (id, slug, current_version_id) VALUES ('t1', :slug, 'v1')"),
            {"slug": curr_mod.SLUG},
        )
        conn.execute(
            sa.text(
                "INSERT INTO tool_versions (id, version, changelog, config, updated_at) "
                "VALUES ('v1', '9.9.9', 'newer-branch-adaptor', :cfg, :now)"
            ),
            {"cfg": json.dumps({"image": f"registry/{curr_mod.NEW_DIGEST}"}), "now": now},
        )

        orig_op = curr_mod.op
        curr_mod.op = Operations(MigrationContext.configure(conn))
        try:
            curr_mod.upgrade()
            row = conn.execute(
                sa.text("SELECT version, changelog, config FROM tool_versions WHERE id='v1'")
            ).one()
            assert row[0] == "9.9.9"
            assert row[1] == "newer-branch-adaptor"
            assert json.loads(row[2])["image"] == f"registry/{curr_mod.NEW_DIGEST}"
        finally:
            curr_mod.op = orig_op

    engine.dispose()


@pytest.mark.asyncio
async def test_newer_db_tool_version_is_not_downgraded(seed_db, monkeypatch):
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)
    await seed_platform_tools(db)
    await db.commit()

    slug = "pocket2mol-pocket-ligand-generation"
    tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
    version = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == tool.current_version_id))
    ).scalar_one()

    newer_digest = f"sha256:{'9' * 64}"
    updated_config = json.loads(json.dumps(version.config))
    updated_config["image"] = f"10.202.2.228:30500/aidd/compute-pocket2mol@{newer_digest}"
    version.version = "9.9.9"
    version.changelog = "newer-branch-adaptor"
    version.config = updated_config
    await db.commit()

    count_before = await _count(db, Tool)
    result = await seed_platform_tools(db)
    await db.commit()

    assert result["created"] == []
    assert slug in result["existing"]
    assert await _count(db, Tool) == count_before

    await db.refresh(version)
    assert version.version == "9.9.9"
    assert version.changelog == "newer-branch-adaptor"
    assert version.config["image"].endswith(f"@{newer_digest}")


@pytest.mark.asyncio
async def test_newer_version_with_broken_legacy_config_is_still_repaired(seed_db, monkeypatch):
    db, _factory = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)
    await seed_platform_tools(db)
    await db.commit()

    slug = "molp-pc-property-prediction"
    tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
    version = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == tool.current_version_id))
    ).scalar_one()

    version.version = "9.9.9"
    version.config = {"type": "legacy"}
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert slug in result["existing"]
    await db.refresh(version)
    assert version.version == "1.1.3"
    assert version.config.get("type") == "k8s_job"
    assert "tool_package_manifest" in version.config


def test_toolchain_models_stay_private_until_image_is_injected(monkeypatch) -> None:
    from app.services.platform_tool_seeding import _load_head_models
    from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_MODELS

    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    models = _load_head_models()
    for model in TOOLCHAIN_TOOL_MODELS:
        seeded = models[model["slug"]]
        assert seeded["_seed_status"] == "draft", model["slug"]
        assert seeded["_seed_is_public"] is False, model["slug"]

    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.202.2.228:30500/aidd/toolchain@sha256:" + "c" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    models = _load_head_models()
    for model in TOOLCHAIN_TOOL_MODELS:
        seeded = models[model["slug"]]
        assert seeded["_seed_status"] == "published", model["slug"]
        assert seeded["_seed_is_public"] is True, model["slug"]


def test_vina_toolchain_timeout_is_240_minutes(monkeypatch) -> None:
    from app.services.platform_tool_seeding import _load_head_models

    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    seeded = _load_head_models()["vina-docking"]
    assert seeded["timeout_sec"] == 240 * 60
    assert seeded["config"]["resource_profile"]["timeout_minutes"] == 240


@pytest.mark.asyncio
async def test_toolchain_tools_transition_from_draft_to_published_on_image_injection(
    seed_db, monkeypatch
) -> None:
    db, _ = seed_db
    admin = await _add_admin(db)

    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    await seed_platform_tools(db)
    rows = (await db.execute(select(Tool.slug, Tool.status, Tool.is_public).where(Tool.slug == "vina-docking"))).all()
    assert rows and rows[0][1:] == ("draft", False)

    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    rows = (await db.execute(select(Tool.slug, Tool.status, Tool.is_public).where(Tool.slug == "vina-docking"))).all()
    assert rows and rows[0][1:] == ("published", True)


@pytest.mark.asyncio
async def test_retires_old_builtin_even_when_replacement_is_draft(seed_db, monkeypatch) -> None:
    """旧内置执行器已删除；替代镜像未就绪也必须下架，避免目录可选但提交 422。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    db.add(
        Tool(
            slug="builtin-sdf-to-pdb",
            name="old",
            status="published",
            is_public=True,
            owner_id=admin.id,
        )
    )
    await db.commit()
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    await seed_platform_tools(db)
    row = (await db.execute(select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb"))).one()
    assert tuple(row) == ("deprecated", False)

    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    row = (await db.execute(select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb"))).one()
    assert tuple(row) == ("deprecated", False)


def test_load_existing_config_accepts_dict_json_and_invalid_values() -> None:
    """PostgreSQL/asyncpg 的 JSON 列直接返回 dict，SQLite 返回 str，两者都要认。"""
    from app.services.platform_tool_seeding import _load_existing_config

    def fake_bind(value):
        return SimpleNamespace(
            execute=lambda statement, params: SimpleNamespace(
                first=lambda: None if value is None else (value,)
            )
        )

    assert _load_existing_config(fake_bind({"seed_managed": True}), "v1") == {
        "seed_managed": True
    }
    assert _load_existing_config(fake_bind(json.dumps({"seed_managed": True})), "v1") == {
        "seed_managed": True
    }
    assert _load_existing_config(fake_bind(None), "v1") == {}
    assert _load_existing_config(fake_bind("not-json"), "v1") == {}
    assert _load_existing_config(fake_bind(["not", "dict"]), "v1") == {}
    assert _load_existing_config(fake_bind({"seed_managed": True}), None) == {}


@pytest.mark.asyncio
async def test_up_to_date_toolchain_still_retires_old_builtin(seed_db, monkeypatch) -> None:
    """播种跳过更新（_is_up_to_date 分支）时，替代工具已发布仍要下架旧 builtin。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    await db.commit()

    db.add(
        Tool(
            slug="builtin-sdf-to-pdb",
            name="old",
            status="published",
            is_public=True,
            owner_id=admin.id,
        )
    )
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert "sdf-to-pdb" in result["existing"]
    assert "builtin-sdf-to-pdb" in result["retired"]
    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("deprecated", False)


@pytest.mark.asyncio
async def test_draft_spec_keeps_published_toolchain_ready_for_retirement(
    seed_db, monkeypatch
) -> None:
    """镜像注入被移除后 spec 退回 draft，但库里替代工具已发布，旧 builtin 仍应下架。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    await db.commit()

    db.add(
        Tool(
            slug="builtin-sdf-to-pdb",
            name="old",
            status="published",
            is_public=True,
            owner_id=admin.id,
        )
    )
    await db.commit()
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)

    result = await seed_platform_tools(db)
    await db.commit()

    assert "sdf-to-pdb" in result["existing"]
    assert "builtin-sdf-to-pdb" in result["retired"]
    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("deprecated", False)


@pytest.mark.asyncio
async def test_existing_toolchain_slug_owned_by_other_is_skipped(seed_db, monkeypatch) -> None:
    """同 slug 但非 seed 管理的工具（config 无 seed_managed）不被覆盖。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)

    tool = Tool(
        slug="ligand-preparation",
        name="custom",
        status="published",
        is_public=True,
        owner_id=admin.id,
    )
    db.add(tool)
    await db.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="0.1.0",
        config={"type": "k8s_job", "custom": True},
        is_active=True,
    )
    db.add(version)
    await db.flush()
    tool.current_version_id = version.id
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert "ligand-preparation:slug-owned-by-other" in result["skipped"]
    await db.refresh(version)
    assert version.config == {"type": "k8s_job", "custom": True}


@pytest.mark.asyncio
async def test_draft_spec_demotes_stale_published_toolchain(
    seed_db, monkeypatch
) -> None:
    """镜像缺失时不能继续公开指向旧 digest 的 toolchain 工具。"""
    db, _ = seed_db
    await _add_admin(db)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    await db.commit()

    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    await seed_platform_tools(db)
    await db.commit()

    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("draft", False)


@pytest.mark.asyncio
async def test_retire_skips_slug_switched_to_runnable_executor(seed_db, monkeypatch) -> None:
    """同名工具已切到 k8s_job 时不能被旧 slug 下架逻辑误伤。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)

    tool = Tool(
        slug="builtin-sdf-to-pdb",
        name="migrated",
        status="published",
        is_public=True,
        owner_id=admin.id,
    )
    db.add(tool)
    await db.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="2.0.0",
        config={"type": "k8s_job", "image": "registry.example/sdf:1"},
        is_active=True,
    )
    db.add(version)
    await db.flush()
    tool.current_version_id = version.id
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert "builtin-sdf-to-pdb" not in result["retired"]
    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("published", True)


@pytest.mark.asyncio
async def test_retire_normalizes_null_is_public(seed_db, monkeypatch) -> None:
    """已是 deprecated 但 is_public 为 NULL 的旧行，播种后归一为 false。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    await db.commit()

    db.add(
        Tool(
            slug="builtin-sdf-to-pdb",
            name="old",
            status="published",
            is_public=True,
            owner_id=admin.id,
        )
    )
    await db.commit()
    await db.execute(
        sa.text(
            "UPDATE tools SET status = 'deprecated', is_public = NULL WHERE slug = 'builtin-sdf-to-pdb'"
        )
    )
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert "builtin-sdf-to-pdb" in result["retired"]
    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("deprecated", False)


def test_each_toolchain_manifest_validates_as_standard_package() -> None:
    from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_MODELS
    from app.tool_packages.schemas import ToolPackageManifest
    from app.tool_packages.validator import validate_tool_package

    import copy

    digest = "sha256:" + "b" * 64
    for model in TOOLCHAIN_TOOL_MODELS:
        manifest = copy.deepcopy(model["config"]["tool_package_manifest"])
        runtime = manifest["runtime"]
        for key in ("primary", "fallback"):
            runtime["artifacts"][key]["image"] = "10.0.0.1:5000/aidd/toolchain@" + digest
            runtime["artifacts"][key]["image_digest"] = digest
        for variant in manifest["variants"]:
            variant["image"] = "10.0.0.1:5000/aidd/toolchain@" + digest
        parsed = ToolPackageManifest.model_validate(manifest)
        result = validate_tool_package(parsed)
        assert result.is_valid, f"{model['slug']}: {result.errors}"


@pytest.mark.asyncio
async def test_draft_spec_demotes_stale_published_toolchain_logs_warning(
    seed_db, monkeypatch, caplog
) -> None:
    """#435：已发布 toolchain 工具因镜像未配置/未验证被降级时，必须打印含 slug 与原因的 WARNING 日志。"""
    import logging

    db, _ = seed_db
    await _add_admin(db)
    image = "10.0.0.1:5000/aidd/toolchain@sha256:" + "c" * 64
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", image)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    await seed_platform_tools(db)
    await db.commit()

    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "false")
    with caplog.at_level(logging.WARNING, logger="app.services.platform_tool_seeding"):
        await seed_platform_tools(db)
        await db.commit()

    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "vina-docking")
        )
    ).one()
    assert tuple(row) == ("draft", False)
    warning_messages = [rec.getMessage() for rec in caplog.records if rec.levelno == logging.WARNING]
    assert any(
        "vina-docking" in msg and "AIDD_TOOLCHAIN_IMAGE_VERIFIED" in msg
        for msg in warning_messages
    ), f"未找到包含 slug 与原因的降级告警日志: {warning_messages}"


@pytest.mark.asyncio
async def test_legacy_builtin_retire_switch_false_preserves_restored_builtin_after_restart(
    seed_db, monkeypatch, caplog
) -> None:
    """#435：设置 AIDD_LEGACY_BUILTIN_RETIRE=false 后，回滚恢复的 builtin 旧行重启播种不再被下架。"""
    import logging

    db, _ = seed_db
    admin = await _add_admin(db)
    tool = Tool(
        slug="builtin-sdf-to-pdb",
        name="旧内置 SDF 转 PDB",
        status="published",
        is_public=True,
        owner_id=admin.id,
    )
    db.add(tool)
    await db.flush()
    version = ToolVersion(
        tool_id=tool.id,
        version="1.0.0",
        config={"type": "builtin", "builtin_slug": "builtin-sdf-to-pdb"},
        is_active=True,
    )
    db.add(version)
    await db.flush()
    tool.current_version_id = version.id
    await db.commit()

    monkeypatch.setenv("AIDD_LEGACY_BUILTIN_RETIRE", "false")
    with caplog.at_level(logging.WARNING, logger="app.services.platform_tool_seeding"):
        result = await seed_platform_tools(db)
        await db.commit()

    assert result["retired"] == []
    row = (
        await db.execute(
            select(Tool.status, Tool.is_public).where(Tool.slug == "builtin-sdf-to-pdb")
        )
    ).one()
    assert tuple(row) == ("published", True)
    assert any(
        "AIDD_LEGACY_BUILTIN_RETIRE=false" in rec.getMessage()
        for rec in caplog.records
        if rec.levelno == logging.WARNING
    )


@pytest.mark.asyncio
async def test_lddm_and_gnina_seed_as_published_with_valid_package_manifests(
    seed_db, monkeypatch
) -> None:
    """LDDM 与 GNINA 启动期直接幂等落库为 published，且契约与超时符合平台约定。"""
    from app.services.platform_tool_seeding import timeout_minutes_for
    from app.tool_packages.schemas import ToolPackageManifest
    from app.tool_packages.validator import validate_tool_package

    db, _ = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)

    await seed_platform_tools(db)
    await db.commit()

    expected = {
        "lddm-pocket-ligand-generation": ("1.0.2", 720, "molecule_generation"),
        "gnina-docking": ("1.0.0", 240, "docking"),
        "pocketxmol-pocket-ligand-generation": ("1.0.0", 720, "molecule_generation"),
        "pocketxmol-peptide-design": ("1.0.0", 720, "peptide_design"),
    }
    for slug, (exp_ver, exp_timeout, exp_cat) in expected.items():
        tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
        assert tool.status == "published"
        assert tool.is_public is True
        assert tool.category == exp_cat
        assert tool.current_version_id is not None
        ver = (
            await db.execute(
                select(ToolVersion).where(ToolVersion.id == tool.current_version_id)
            )
        ).scalar_one()
        assert ver.version == exp_ver
        assert ver.is_active is True
        assert timeout_minutes_for(slug) == exp_timeout
        assert ver.config["image"].startswith("10.202.2.228:30500/aidd/compute-")
        assert "@sha256:" in ver.config["image"]
        assert "registry.example" not in json.dumps(ver.config)
        manifest = ver.config["tool_package_manifest"]
        assert manifest["runtime"]["artifacts"]["primary"]["image"] == ver.config["image"]
        for variant in manifest["variants"]:
            assert variant["image"] == ver.config["image"]
        parsed = ToolPackageManifest.model_validate(manifest)
        validation = validate_tool_package(parsed)
        assert validation.is_valid, f"{slug} manifest invalid: {validation.errors}"


def test_extended_model_manifests_match_example_tool_yaml() -> None:
    """P2-1：确保静态播种定义与 example/{lddm,gnina,pocketxmol}/tool-package/tool.yaml 保持同步。"""
    import yaml
    from app.services.extended_model_tool_definitions import (
        _GNINA_MANIFEST,
        _LDDM_MANIFEST,
        _POCKETXMOL_PEPTIDE_MANIFEST,
        _POCKETXMOL_SMALLMOL_MANIFEST,
    )

    repo_root = Path(__file__).resolve().parents[1]
    lddm_yaml = yaml.safe_load(
        (repo_root / "example/lddm/tool-package/tool.yaml").read_text(encoding="utf-8")
    )
    gnina_yaml = yaml.safe_load(
        (repo_root / "example/gnina/tool-package/tool.yaml").read_text(encoding="utf-8")
    )
    pocketxmol_smallmol_yaml = yaml.safe_load(
        (repo_root / "example/pocketxmol/smallmol/tool-package/tool.yaml").read_text(
            encoding="utf-8"
        )
    )
    pocketxmol_peptide_yaml = yaml.safe_load(
        (repo_root / "example/pocketxmol/peptide/tool-package/tool.yaml").read_text(
            encoding="utf-8"
        )
    )
    assert _LDDM_MANIFEST == lddm_yaml
    assert _GNINA_MANIFEST == gnina_yaml
    assert _POCKETXMOL_SMALLMOL_MANIFEST == pocketxmol_smallmol_yaml
    assert _POCKETXMOL_PEPTIDE_MANIFEST == pocketxmol_peptide_yaml


@pytest.mark.asyncio
async def test_pocketxmol_tools_seed_with_digest_and_manifests(
    seed_db, monkeypatch
) -> None:
    """PocketXMol 两个 ToolPackage 启动期落库为 published，镜像 digest 对齐内网 registry。"""
    db, _ = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    await _add_admin(db)

    await seed_platform_tools(db)
    await db.commit()

    digest = "sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730"
    for slug, family in (
        ("pocketxmol-pocket-ligand-generation", "molecule_generation"),
        ("pocketxmol-peptide-design", "peptide_design"),
    ):
        tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
        assert tool.status == "published"
        assert tool.is_public is True
        assert tool.category == family
        ver = (
            await db.execute(
                select(ToolVersion).where(ToolVersion.id == tool.current_version_id)
            )
        ).scalar_one()
        assert ver.version == "1.0.0"
        expected_image = f"10.202.2.228:30500/aidd/compute-pocketxmol@{digest}"
        assert ver.config["image"] == expected_image
        assert ver.config["timeout_sec"] == 720 * 60
        manifest = ver.config["tool_package_manifest"]
        assert manifest["runtime"]["artifacts"]["primary"]["image"] == expected_image
        assert manifest["runtime"]["artifacts"]["primary"]["image_digest"] == digest
        for variant in manifest["variants"]:
            assert variant["image"] == expected_image
        assert "registry.example" not in json.dumps(ver.config)


@pytest.mark.asyncio
async def test_existing_k8s_gpu_lddm_is_preserved_and_not_overwritten(
    seed_db, monkeypatch
) -> None:
    """P1-2：存量库中通过 ToolPackage 升级到 1.0.2-k8s-gpu 的 LDDM 不得被启动期播种覆写。"""
    db, _ = seed_db
    monkeypatch.setattr(settings, "AIDD_SYSTEM_USER_ID", None)
    admin = await _add_admin(db)

    existing_config = {
        "type": "k8s_job",
        "image": "10.202.2.228:30500/aidd/compute-lddm@sha256:0ae09214d11704dd097ced85e0269484420032cb8fc0ed42ac45b0ba8d8bdb16",
        "variant": "nvidia-cuda",
        "resource_profile": "gpu-large",
        "runtime": {
            "entrypoint": ["/usr/bin/tini", "--", "/opt/aidd/platform_adaptor/entrypoint.sh"],
        },
        "tool_package_source": {
            "package_slug": "lddm-pocket-ligand-generation",
            "package_version": "1.0.2",
        },
        "tool_package_manifest": {
            "api_version": "aidd.platform/tool-package",
            "kind": "ToolPackage",
            "metadata": {"slug": "lddm-pocket-ligand-generation", "version": "1.0.2"},
        },
    }
    tool = Tool(
        slug="lddm-pocket-ligand-generation",
        name="LDDM 口袋条件分子生成",
        status="published",
        is_public=True,
        owner_id=admin.id,
    )
    db.add(tool)
    await db.flush()
    ver = ToolVersion(
        tool_id=tool.id,
        version="1.0.2-k8s-gpu",
        changelog="迁移 20261201_02 升级后的存量版本",
        config=existing_config,
        is_active=True,
    )
    db.add(ver)
    await db.flush()
    tool.current_version_id = ver.id
    await db.commit()

    result = await seed_platform_tools(db)
    await db.commit()

    assert "lddm-pocket-ligand-generation" in result["existing"]
    refreshed = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == ver.id))
    ).scalar_one()
    assert refreshed.version == "1.0.2-k8s-gpu"
    assert refreshed.changelog == "迁移 20261201_02 升级后的存量版本"
    assert refreshed.config["variant"] == "nvidia-cuda"
    assert refreshed.config["resource_profile"] == "gpu-large"
    assert refreshed.config["runtime"]["entrypoint"] == existing_config["runtime"]["entrypoint"]
    assert refreshed.config["tool_package_source"] == existing_config["tool_package_source"]


@pytest.mark.asyncio
async def test_draft_toolchain_refreshes_schema_in_place_without_creating_new_version(
    seed_db, monkeypatch
) -> None:
    """draft 状态的 toolchain 工具在代码契约更新后应原地刷新 schema，且不新建版本行。"""
    db, _ = seed_db
    admin = await _add_admin(db)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)

    tool = Tool(
        slug="rdkit-properties",
        name="RDKit 描述符计算",
        status="draft",
        is_public=False,
        owner_id=admin.id,
    )
    db.add(tool)
    await db.flush()
    stale_ver = ToolVersion(
        tool_id=tool.id,
        version="1.0.0+oldstale",
        changelog="stale draft",
        config={"type": "k8s_job", "seed_managed": True, "tool_package_manifest": {"parameters_schema": {"type": "object", "properties": {}}}},
        is_active=True,
    )
    db.add(stale_ver)
    await db.flush()
    tool.current_version_id = stale_ver.id
    await db.commit()

    tool_id = tool.id
    stale_ver_id = stale_ver.id
    await seed_platform_tools(db)
    await db.commit()
    db.expire_all()

    versions = list(
        (await db.execute(select(ToolVersion).where(ToolVersion.tool_id == tool_id))).scalars().all()
    )
    assert len(versions) == 1
    assert versions[0].id == stale_ver_id
    refreshed_props = (
        versions[0].config.get("tool_package_manifest", {}).get("parameters_schema", {}).get("properties", {})
    )
    assert "enable_filter" in refreshed_props
    assert "max_mw" in refreshed_props
    refreshed_tool = (await db.execute(select(Tool).where(Tool.id == tool_id))).scalar_one()
    assert refreshed_tool.status == "draft"
    assert refreshed_tool.is_public is False


# --------------------------------------------------------------------------- #
# #704 远端/共享库启动强拦截（fail-fast）与防占位符覆写
# --------------------------------------------------------------------------- #
_VALID_TOOLCHAIN_IMAGE = "10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 64
_REMOTE_DB_URL = "postgresql+asyncpg://aidd:s3cr3t-pw@10.0.0.5:5432/aidd"
_REMOTE_DB_HOST = "10.0.0.5"


def _clear_toolchain_env(monkeypatch) -> None:
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", raising=False)
    monkeypatch.delenv("AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE", raising=False)


def _use_remote_db(monkeypatch, database_url: str = _REMOTE_DB_URL, environment: str = "production") -> None:
    monkeypatch.setattr(settings, "SEED_PLATFORM_TOOLS_ON_STARTUP", True)
    monkeypatch.setattr(settings, "DATABASE_URL", database_url)
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)


@pytest.mark.parametrize(
    ("database_url", "expected_host"),
    [
        (_REMOTE_DB_URL, "10.0.0.5"),
        ("postgresql://aidd:s3cr3t-pw@shared-db.internal:5433/aidd", "shared-db.internal"),
        ("dm+dmPython://aidd:s3cr3t-pw@10.0.0.6:5236/aidd", "10.0.0.6"),
    ],
)
def test_remote_db_without_toolchain_image_fails_fast(
    monkeypatch, database_url, expected_host
):
    """远端/域名/DM8 库 + 缺 AIDD_TOOLCHAIN_IMAGE → 抛配置错误且不泄露口令。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch, database_url=database_url, environment="development")

    with pytest.raises(ToolchainSeedingConfigError) as exc_info:
        validate_remote_toolchain_seeding_config()

    message = str(exc_info.value)
    assert expected_host in message
    assert "5432" in message or "5433" in message or "5236" in message
    assert "AIDD_TOOLCHAIN_IMAGE 未配置或仍为占位符" in message
    assert "AIDD_TOOLCHAIN_IMAGE_VERIFIED=true" in message
    assert "SEED_PLATFORM_TOOLS_ON_STARTUP=false" in message
    assert "AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE=true" in message
    # 脱敏：绝不能泄露口令与完整连接串
    assert "s3cr3t-pw" not in message
    assert database_url not in message


def test_remote_db_with_valid_digest_but_unverified_fails_fast(monkeypatch):
    """远端库 + 合法 digest 但 AIDD_TOOLCHAIN_IMAGE_VERIFIED=false → 抛配置错误。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", _VALID_TOOLCHAIN_IMAGE)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "false")

    with pytest.raises(ToolchainSeedingConfigError) as exc_info:
        validate_remote_toolchain_seeding_config()

    message = str(exc_info.value)
    assert _REMOTE_DB_HOST in message
    assert "AIDD_TOOLCHAIN_IMAGE_VERIFIED 未设为 true" in message


@pytest.mark.parametrize(
    ("image", "expected_reason"),
    [
        ("10.0.0.1:5000/aidd/toolchain:1.1.0", "不是合法的 @sha256 摘要格式"),
        ("10.0.0.1:5000/aidd/toolchain@sha256:" + "a" * 63, "不是合法的 @sha256 摘要格式"),
        ("__TOOLCHAIN_IMAGE__", "未配置或仍为占位符"),
    ],
)
def test_remote_db_with_invalid_image_even_if_verified_fails_fast(
    monkeypatch, image, expected_reason
):
    """远端库 + 非合法 @sha256 镜像（即使 VERIFIED=true）→ 抛配置错误。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", image)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")

    with pytest.raises(ToolchainSeedingConfigError) as exc_info:
        validate_remote_toolchain_seeding_config()

    assert expected_reason in str(exc_info.value)


def test_remote_db_with_seeding_disabled_is_allowed(monkeypatch):
    """远端库但 SEED_PLATFORM_TOOLS_ON_STARTUP=false → 放行。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch)
    monkeypatch.setattr(settings, "SEED_PLATFORM_TOOLS_ON_STARTUP", False)

    validate_remote_toolchain_seeding_config()


def test_remote_db_with_verified_valid_image_is_allowed(monkeypatch):
    """远端库 + 合法 @sha256 镜像 + VERIFIED=true → 放行。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", _VALID_TOOLCHAIN_IMAGE)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")

    validate_remote_toolchain_seeding_config()


def test_remote_db_allow_remote_demote_escape_hatch_logs_warning(monkeypatch, caplog):
    """远端库 + AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE=true → 打 WARNING 放行。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch)
    monkeypatch.setenv("AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE", "true")

    with caplog.at_level(logging.WARNING, logger="app.services.platform_tool_seeding"):
        validate_remote_toolchain_seeding_config()

    warnings = [rec.getMessage() for rec in caplog.records if rec.levelno == logging.WARNING]
    assert any("AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE" in msg for msg in warnings)


@pytest.mark.parametrize(
    ("database_url", "environment", "expected"),
    [
        ("sqlite+aiosqlite:///:memory:", "production", True),
        ("sqlite+aiosqlite:///./storage/scitool.db", "production", True),
        ("postgresql+asyncpg://u:p@localhost:5432/aidd", "production", True),
        ("postgresql+asyncpg://u:p@127.0.0.1:5432/aidd", "production", True),
        ("postgresql+asyncpg://u:p@[::1]:5432/aidd", "production", True),
        ("postgresql+asyncpg://u:p@0.0.0.0:5432/aidd", "production", True),
        ("postgresql+asyncpg://u:p@host.docker.internal:5432/aidd", "production", True),
        ("postgresql+asyncpg://u:p@postgres:5432/aidd", "development", True),
        ("postgresql+asyncpg://u:p@db:5432/aidd", "development", True),
        ("postgresql+asyncpg://u:p@postgresql:5432/aidd", "development", True),
        # 非 development 环境下 compose 服务名仍按远端/集群库处理
        ("postgresql+asyncpg://u:p@postgres:5432/aidd", "production", False),
        ("postgresql+asyncpg://u:p@postgres:5432/aidd", "staging", False),
        ("postgresql+asyncpg://u:p@10.202.2.228:30432/aidd", "development", False),
        ("postgresql+asyncpg://u:p@pg.cluster.local:5432/aidd", "development", False),
        ("dm+dmPython://u:p@127.0.0.1:5236/aidd", "production", True),
        ("dm+dmPython://u:p@10.0.0.5:5236/aidd", "development", False),
        # 无法规范解析（不支持的驱动）→ 保守按远端处理
        ("postgresql+psycopg2://u:p@127.0.0.1:5432/aidd", "development", False),
    ],
)
def test_is_local_database_url(database_url, environment, expected):
    assert _is_local_database_url(database_url, environment) is expected


@pytest.mark.parametrize(
    ("database_url", "environment"),
    [
        ("sqlite+aiosqlite:///:memory:", "production"),
        ("sqlite+aiosqlite:///./storage/scitool.db", "production"),
        ("postgresql+asyncpg://u:p@localhost:5432/aidd", "production"),
        ("postgresql+asyncpg://u:p@127.0.0.1:5432/aidd", "production"),
        ("postgresql+asyncpg://u:p@[::1]:5432/aidd", "production"),
        ("postgresql+asyncpg://u:p@host.docker.internal:5432/aidd", "production"),
        ("postgresql+asyncpg://u:p@postgres:5432/aidd", "development"),
        ("postgresql+asyncpg://u:p@db:5432/aidd", "development"),
        ("postgresql+asyncpg://u:p@postgresql:5432/aidd", "development"),
    ],
)
def test_local_db_allows_unverified_toolchain_seeding(monkeypatch, database_url, environment):
    """本机库（SQLite/回环/development compose 服务名）无镜像也放行。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch, database_url=database_url, environment=environment)

    validate_remote_toolchain_seeding_config()


def test_production_postgres_host_is_still_intercepted(monkeypatch):
    """production 下 host=postgres 仍按远端/集群库拦截。"""
    _clear_toolchain_env(monkeypatch)
    _use_remote_db(
        monkeypatch,
        database_url="postgresql+asyncpg://u:p@postgres:5432/aidd",
        environment="production",
    )

    with pytest.raises(ToolchainSeedingConfigError):
        validate_remote_toolchain_seeding_config()


@pytest.mark.asyncio
async def test_lifespan_rejects_remote_db_before_init_db(monkeypatch):
    """lifespan 在 init_db 之前 fail-fast，不写共享库。"""
    import app.main as main_module

    _clear_toolchain_env(monkeypatch)
    _use_remote_db(monkeypatch, database_url=_REMOTE_DB_URL, environment="production")

    calls = {"init_db": 0, "seed": 0}

    async def _fake_init_db():
        calls["init_db"] += 1

    async def _fake_seed():
        calls["seed"] += 1
        return None

    monkeypatch.setattr(main_module, "init_db", _fake_init_db)
    monkeypatch.setattr(main_module, "seed_platform_tools_on_startup", _fake_seed)

    with pytest.raises(ToolchainSeedingConfigError) as exc_info:
        async with main_module.lifespan(SimpleNamespace()):
            pass

    assert _REMOTE_DB_HOST in str(exc_info.value)
    assert calls == {"init_db": 0, "seed": 0}


@pytest.mark.asyncio
async def test_lifespan_reraises_toolchain_config_error_from_seeding(monkeypatch):
    """lifespan 的 try/except Exception 不得吞掉 ToolchainSeedingConfigError。"""
    import app.main as main_module

    async def _fake_init_db():
        return None

    async def _raise_config_error():
        raise ToolchainSeedingConfigError("remote db guard boom")

    monkeypatch.setattr(main_module, "init_db", _fake_init_db)
    monkeypatch.setattr(main_module, "validate_remote_toolchain_seeding_config", lambda: None)
    monkeypatch.setattr(main_module, "seed_platform_tools_on_startup", _raise_config_error)

    with pytest.raises(ToolchainSeedingConfigError, match="remote db guard boom"):
        async with main_module.lifespan(SimpleNamespace()):
            pass


@pytest.mark.asyncio
async def test_draft_spec_does_not_overwrite_real_digest_version_row(
    seed_db, monkeypatch, caplog
):
    """#704：已固化真实 digest 的版本行不得被含占位符的 draft spec 原地覆写。"""
    db, _ = seed_db
    await _add_admin(db)
    image = "10.0.0.1:5000/aidd/toolchain@sha256:" + "d" * 64
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE", image)
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "true")
    monkeypatch.delenv("AIDD_TOOLCHAIN_ALLOW_REMOTE_DEMOTE", raising=False)

    await seed_platform_tools(db)
    await db.commit()

    slug = "vina-docking"
    tool = (await db.execute(select(Tool).where(Tool.slug == slug))).scalar_one()
    version_id = tool.current_version_id
    version = (
        await db.execute(select(ToolVersion).where(ToolVersion.id == version_id))
    ).scalar_one()
    assert (tool.status, tool.is_public) == ("published", True)
    assert version.config["image"] == image

    # 未验证状态再次播种：已发布工具降级为 draft，但版本 config 仍保留真实 digest
    monkeypatch.setenv("AIDD_TOOLCHAIN_IMAGE_VERIFIED", "false")
    await seed_platform_tools(db)
    await db.commit()
    await db.refresh(tool)
    await db.refresh(version)
    assert (tool.status, tool.is_public) == ("draft", False)
    assert version.config["image"] == image

    # 第三次在未验证状态播种：不得用 __TOOLCHAIN_IMAGE__ 占位符覆写版本 config
    with caplog.at_level(logging.WARNING, logger="app.services.platform_tool_seeding"):
        await seed_platform_tools(db)
        await db.commit()
    await db.refresh(version)

    assert version.config["image"] == image
    assert "@sha256:" in version.config["image"]
    serialized = json.dumps(version.config, ensure_ascii=False)
    assert "__TOOLCHAIN_IMAGE__" not in serialized
    manifest = version.config.get("tool_package_manifest") or {}
    artifacts = (manifest.get("runtime") or {}).get("artifacts") or {}
    for slot in ("primary", "fallback"):
        entry = artifacts.get(slot) or {}
        assert entry.get("image") == image
        assert entry.get("image_digest", "").startswith("sha256:")

    versions = list(
        (await db.execute(select(ToolVersion).where(ToolVersion.tool_id == tool.id))).scalars().all()
    )
    assert len(versions) == 1
    warnings = [rec.getMessage() for rec in caplog.records if rec.levelno == logging.WARNING]
    assert any(slug in msg and "跳过占位符覆写" in msg for msg in warnings)
