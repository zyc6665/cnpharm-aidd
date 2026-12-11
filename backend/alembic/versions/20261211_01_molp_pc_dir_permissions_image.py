"""MolP-PC 镜像升级到 1.1.3：模型目录补齐 other-x，兼容 drop ALL capabilities

Revision ID: 20261211_01
Revises: 20261210_02
Create Date: 2026-12-11

背景：
``compute-molp-pc`` 1.1.2（``sha256:af67484d...``）的模型包把
``/opt/sciminer/MolP-PC`` 打成 ``0744``（属主 uid 1037），文件本身是 ``755``。
D-04 之后任务 Pod 的容器安全上下文固定 ``capabilities.drop = ALL``，
root 失去 ``CAP_DAC_OVERRIDE``，目录缺少 other-x 后连 ``stat`` 都会被拒：

    /opt/sciminer/platform_adaptor/platform_run_v2.sh: line 98:
    /opt/sciminer/MolP-PC/platform_run.sh: Permission denied

任何用户、任何输入都会在模型启动前失败，与「使用示例」无关。

``1.1.3`` 镜像（``sha256:32f23db9...``，已推入内网 registry
``10.202.2.228:30500/aidd/compute-molp-pc``）在构建时执行
``chmod -R a+rX /opt/sciminer/MolP-PC``，目录变为 ``755``，在不放宽安全上下文的前提下
恢复可执行。本迁移只把镜像引用与版本号原地升级，不改参数 schema。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json

import sqlalchemy as sa
from alembic import op

revision = "20261211_01"
down_revision = "20261210_02"
branch_labels = None
depends_on = None

SLUG = "molp-pc-property-prediction"
PREV_VERSION = "1.1.2"
NEW_VERSION = "1.1.3"
OLD_DIGEST = "sha256:af67484df115437db543f48934d106531dd07c5f319fb0497274b7aa764beb06"
NEW_DIGEST = "sha256:32f23db9ded65750cb313c57096ee2d19731f77f97cb224ed4e7984be3c569ea"

OLD_CHANGELOG = "分子表表头大小写不敏感：接受平台规范化的 smiles 小写列并就地归一为 SMILES"
NEW_CHANGELOG = "修复模型目录权限（1.1.3）：drop ALL capabilities 下 platform_run.sh 不再 Permission denied"


def _as_json_text(value) -> str:
    """将数据库取出的 json/text 字段统一转为 JSON 字符串。"""
    if value is None:
        return "{}"
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _has_tables(bind) -> bool:
    names = set(sa.inspect(bind).get_table_names())
    return {"tools", "tool_versions"}.issubset(names)


def _replace_digest_in_config(config_text: str, source: str, target: str) -> tuple[str, bool]:
    """只替换已知镜像引用字段里的 digest，不碰描述等自由文本。"""
    try:
        config = json.loads(config_text)
    except (TypeError, ValueError):
        return config_text, False
    if not isinstance(config, dict):
        return config_text, False

    changed = False

    def swap(value):
        nonlocal changed
        if isinstance(value, str) and source in value:
            changed = True
            return value.replace(source, target)
        return value

    if "image" in config:
        config["image"] = swap(config["image"])

    manifest = config.get("tool_package_manifest")
    if isinstance(manifest, dict):
        runtime = manifest.get("runtime")
        if isinstance(runtime, dict):
            artifacts = runtime.get("artifacts")
            if isinstance(artifacts, dict):
                for slot in ("primary", "fallback"):
                    entry = artifacts.get(slot)
                    if isinstance(entry, dict):
                        for key in ("image", "image_digest"):
                            if key in entry:
                                entry[key] = swap(entry[key])
        variants = manifest.get("variants")
        if isinstance(variants, list):
            for variant in variants:
                if isinstance(variant, dict):
                    for key in ("image", "image_digest"):
                        if key in variant:
                            variant[key] = swap(variant[key])

    if not changed:
        return config_text, False
    return json.dumps(config, ensure_ascii=False), True


def _rewrite(bind, *, forward: bool) -> None:
    row = bind.execute(
        sa.text(
            "SELECT v.id, v.version, v.config FROM tools t "
            "JOIN tool_versions v ON v.id = t.current_version_id "
            "WHERE t.slug = :slug"
        ),
        {"slug": SLUG},
    ).first()
    if not row:
        return

    version_id = str(row[0])
    current_version = str(row[1] or "")
    expected = PREV_VERSION if forward else NEW_VERSION
    if current_version != expected:
        # 只升不降：库里已是更高版本（或不是预期起点）时不动，避免把版本号倒回。
        print(
            f"[20261211_01] skip {SLUG}: version={current_version!r}, expected={expected!r}"
        )
        return

    source, target = (OLD_DIGEST, NEW_DIGEST) if forward else (NEW_DIGEST, OLD_DIGEST)
    config, changed = _replace_digest_in_config(_as_json_text(row[2]), source, target)
    if not changed:
        return

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    config_expr = "CAST(:config AS json)" if bind.dialect.name == "postgresql" else ":config"
    bind.execute(
        sa.text(
            f"UPDATE tool_versions SET version = :version, changelog = :changelog, "
            f"config = {config_expr}, updated_at = :now WHERE id = :id"
        ),
        {
            "id": version_id,
            "version": NEW_VERSION if forward else PREV_VERSION,
            "changelog": NEW_CHANGELOG if forward else OLD_CHANGELOG,
            "config": config,
            "now": now,
        },
    )


def upgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite(bind, forward=True)


def downgrade() -> None:
    bind = op.get_bind()
    if not _has_tables(bind):
        return
    _rewrite(bind, forward=False)
