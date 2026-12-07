"""Patent / existing-molecule exclusion lists service (MOL-02-7 / G2).

本模块承载排除清单的全部领域用例，API 层只负责 HTTP 语义：

- 清单 CRUD（项目 RBAC、乐观锁、显式 ``null`` 拒绝、软删除）；
- 条目批量导入（SMILES / ``compound_id`` / 原始结构文本，RDKit 解析成功时
  补全 canonical SMILES 与 InChIKey，非法 SMILES 按行号汇总为 422）；
- 条目分页与删除；
- :func:`filter_smiles_by_exclusion_list`：按清单配置的指纹类型（ECFP4 /
  MACCS）与 Tanimoto 相似度剔除候选 SMILES，条目级阈值覆盖清单默认阈值。

跨方言口径：查询只用通用 SQL；不使用 ``SELECT DISTINCT``（达梦 DM8 默认
拒绝对 CLOB 列做 DISTINCT），分页与计数都直接走 ``COUNT`` + ``ORDER BY``。
"""

from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy import update as sa_update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.chemistry.molecule_properties import (
    describe_smiles,
    fingerprints_of,
    tanimoto_from_bytes,
)
from app.common.exceptions import (
    ConflictException,
    NotFoundException,
    ValidationException,
)
from app.common.search import LIKE_ESCAPE, like_pattern
from app.common.time import isoformat_utc, utcnow
from app.database.errors import is_unique_violation_error
from app.models.compounds import Compound
from app.models.exclusions import (
    FINGERPRINT_TYPE_ECFP4,
    ExclusionItem,
    ExclusionList,
    generate_exclusion_item_id,
    generate_exclusion_list_id,
)
from app.models.projects import Project
from app.models.users import User, UserRole
from app.schemas.exclusions import (
    ExclusionItemCreate,
    ExclusionListCreate,
    ExclusionListUpdate,
)
from app.services.project_access import load_project_membership, require_project_role

WRITE_ROLES = ("owner", "editor")


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def is_admin(user: Any) -> bool:
    return getattr(user, "role", None) == UserRole.ADMIN.value


def _user_id(user: Any) -> str | None:
    value = getattr(user, "id", None)
    return str(value) if value is not None else None


def _as_float(value: Any) -> float | None:
    return None if value is None else float(value)


def _as_threshold(value: float) -> Decimal:
    """把请求里的 float 阈值转成 ``Numeric(5, 4)`` 口径的 Decimal。"""
    return Decimal(str(value))


def _expunge_if_present(db: AsyncSession, instance: Any) -> None:
    """SAVEPOINT 回滚后把失败的 ORM 实例从 session 摘掉，避免重复插入。"""
    if instance in db:
        db.expunge(instance)


async def _require_project_write_access(
    db: AsyncSession, *, project_id: str, user: Any
) -> None:
    await require_project_role(
        db,
        project_id=project_id,
        user=user,
        allowed_roles=WRITE_ROLES,
    )


async def _lock_project(db: AsyncSession, *, project_id: str) -> None:
    """在 SAVEPOINT 内锁住 ``projects`` 行，与项目删除串行化。

    ``delete_project`` 会先锁同一个 ``projects`` 行再清理项目附属行；这里锁到
    项目后，项目删除不可能在本次清单/条目写入 commit 之前把清单清掉。反过来，
    若删除已提交，这里读不到项目直接 404，而不是写完后才被外键拒绝。
    """
    locked = await db.scalar(
        select(Project.id).where(Project.id == project_id).with_for_update()
    )
    if locked is None:
        raise NotFoundException("研究项目不存在")


# ---------------------------------------------------------------------------
# Serialization
# ---------------------------------------------------------------------------


def serialize_exclusion_list(
    record: ExclusionList, *, item_count: int | None = None
) -> dict[str, Any]:
    data = {
        "exclusion_list_id": record.exclusion_list_id,
        "project_id": record.project_id,
        "list_name": record.list_name,
        "description": record.description,
        "source_type": record.source_type,
        "similarity_threshold": _as_float(record.similarity_threshold),
        "fingerprint_type": record.fingerprint_type,
        "status": record.status,
        "created_at": isoformat_utc(record.created_at),
        "created_by": record.created_by,
        "deleted_at": isoformat_utc(record.deleted_at),
        "version": record.version,
    }
    if item_count is not None:
        data["item_count"] = int(item_count)
    return data


def serialize_exclusion_item(item: ExclusionItem) -> dict[str, Any]:
    return {
        "exclusion_item_id": item.exclusion_item_id,
        "exclusion_list_id": item.exclusion_list_id,
        "compound_id": item.compound_id,
        "structure_text": item.structure_text,
        "inchikey": item.inchikey,
        "similarity_threshold": _as_float(item.similarity_threshold),
        "note": item.note,
        "created_at": isoformat_utc(item.created_at),
    }


# ---------------------------------------------------------------------------
# Loading / access
# ---------------------------------------------------------------------------


async def load_exclusion_list(
    db: AsyncSession,
    exclusion_list_id: str,
    *,
    user: Any = None,
    include_deleted: bool = False,
    populate_existing: bool = False,
) -> ExclusionList:
    """按主键加载清单。

    - 默认过滤软删除行（``deleted_at IS NULL``），软删除后表现为 404；
    - 传 ``user`` 时要求当前仍是该清单所属项目的成员（管理员例外），
      非成员与不存在的清单统一 404，避免探测。
    """
    conditions = [ExclusionList.exclusion_list_id == exclusion_list_id]
    if not include_deleted:
        conditions.append(ExclusionList.deleted_at.is_(None))
    statement = select(ExclusionList).where(*conditions)
    if populate_existing:
        statement = statement.execution_options(populate_existing=True)
    record = (await db.execute(statement)).scalar_one_or_none()
    if record is None:
        raise NotFoundException("排除清单不存在")
    if user is not None:
        await load_project_membership(
            db, project_id=record.project_id, user_id=_user_id(user)
        )
    return record


async def _require_list_manage(
    db: AsyncSession, record: ExclusionList, user: Any
) -> None:
    """清单写操作要求所属项目的 owner / editor（管理员例外）。"""
    if is_admin(user):
        return
    await require_project_role(
        db,
        project_id=record.project_id,
        user=user,
        allowed_roles=WRITE_ROLES,
    )


async def _load_list_item(
    db: AsyncSession, *, exclusion_list_id: str, exclusion_item_id: str
) -> ExclusionItem:
    item = await db.get(ExclusionItem, exclusion_item_id)
    if item is None or item.exclusion_list_id != exclusion_list_id:
        raise NotFoundException("排除条目不存在")
    return item


# ---------------------------------------------------------------------------
# Item preparation (structure -> canonical SMILES / InChIKey)
# ---------------------------------------------------------------------------


async def _prepare_item(
    db: AsyncSession, payload: ExclusionItemCreate
) -> dict[str, Any]:
    """把一次条目请求转换成可直接落库的字段。

    优先级 ``smiles`` > ``compound_id`` > ``structure_text``：

    - ``smiles`` 必须能被 RDKit 解析，失败抛 ``ValidationException``；
    - ``compound_id`` 必须存在，复用化合物主数据里的 canonical SMILES / InChIKey；
    - ``structure_text`` 是原始文本：能解析就补全标准结构信息，不能解析就原样
      保存（调用方明确选择了「原始结构文本」这一输入形态）。
    """
    prepared: dict[str, Any] = {
        "similarity_threshold": (
            None
            if payload.similarity_threshold is None
            else _as_threshold(payload.similarity_threshold)
        ),
        "note": payload.note,
    }

    if payload.smiles and payload.smiles.strip():
        descriptor = describe_smiles(payload.smiles)
        prepared.update(
            structure_text=descriptor.canonical_smiles,
            inchikey=descriptor.inchikey,
        )
        return prepared

    if payload.compound_id and payload.compound_id.strip():
        compound = await db.get(Compound, payload.compound_id)
        if compound is None:
            raise NotFoundException("化合物不存在")
        prepared.update(
            compound_id=compound.id,
            structure_text=compound.canonical_smiles,
            inchikey=compound.inchikey,
        )
        return prepared

    text = (payload.structure_text or "").strip()
    prepared["structure_text"] = text
    try:
        descriptor = describe_smiles(text)
    except ValidationException:
        prepared["inchikey"] = None
    else:
        prepared["structure_text"] = descriptor.canonical_smiles
        prepared["inchikey"] = descriptor.inchikey
    return prepared


async def _prepare_items(
    db: AsyncSession, payloads: Sequence[ExclusionItemCreate]
) -> list[dict[str, Any]]:
    """批量准备条目；非法 SMILES 汇总成带行号的 422。"""
    prepared: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    for index, payload in enumerate(payloads):
        try:
            prepared.append(await _prepare_item(db, payload))
        except ValidationException as exc:
            errors.append(
                {
                    "index": index,
                    "smiles": payload.smiles or payload.structure_text,
                    "message": exc.message,
                }
            )
    if errors:
        raise ValidationException(
            "部分 SMILES 无法解析", detail={"errors": errors}
        )
    return prepared


# ---------------------------------------------------------------------------
# List CRUD
# ---------------------------------------------------------------------------


async def create_exclusion_list(
    db: AsyncSession,
    *,
    project_id: str,
    data: ExclusionListCreate,
    user: User,
) -> ExclusionList:
    """在项目内新建排除清单（可带初始条目）。

    写入放在 SAVEPOINT 内并在锁住 ``projects`` 行之后执行：项目删除与清单创建
    串行化，不会出现「删除已清完清单、创建又插回一行」的半删状态。清单/条目
    没有业务唯一约束，若驱动仍报唯一冲突（例如部分部署额外加了约束），只回滚
    SAVEPOINT 并按冲突返回 409，不回滚外层事务。
    """
    await _require_project_write_access(db, project_id=project_id, user=user)
    prepared_items = await _prepare_items(db, data.items)

    record = ExclusionList(
        exclusion_list_id=generate_exclusion_list_id(),
        project_id=project_id,
        list_name=data.list_name,
        description=data.description,
        source_type=data.source_type,
        similarity_threshold=_as_threshold(data.similarity_threshold),
        fingerprint_type=data.fingerprint_type,
        status=data.status,
        created_by=_user_id(user),
    )
    try:
        async with db.begin_nested():
            await _lock_project(db, project_id=project_id)
            db.add(record)
            await db.flush()
            for fields in prepared_items:
                db.add(
                    ExclusionItem(
                        exclusion_item_id=generate_exclusion_item_id(),
                        exclusion_list_id=record.exclusion_list_id,
                        **fields,
                    )
                )
            await db.flush()
    except IntegrityError as exc:
        _expunge_if_present(db, record)
        if not is_unique_violation_error(exc):
            raise
        raise ConflictException("排除清单或条目已存在") from exc
    await db.commit()
    await db.refresh(record)
    return record


async def list_exclusion_lists(
    db: AsyncSession,
    *,
    project_id: str,
    user: User,
    page: int = 1,
    page_size: int = 20,
    keyword: str | None = None,
    status: str | None = None,
    source_type: str | None = None,
) -> tuple[list[ExclusionList], int]:
    """项目成员分页读取项目内的清单。"""
    await load_project_membership(db, project_id=project_id, user_id=_user_id(user))

    conditions: list[Any] = [
        ExclusionList.project_id == project_id,
        ExclusionList.deleted_at.is_(None),
    ]
    if status:
        conditions.append(ExclusionList.status == status)
    if source_type:
        conditions.append(ExclusionList.source_type == source_type)
    if keyword:
        pattern = like_pattern(keyword)
        conditions.append(
            or_(
                ExclusionList.list_name.ilike(pattern, escape=LIKE_ESCAPE),
                ExclusionList.description.ilike(pattern, escape=LIKE_ESCAPE),
            )
        )

    total = await db.scalar(
        select(func.count()).select_from(ExclusionList).where(*conditions)
    )
    result = await db.execute(
        select(ExclusionList)
        .where(*conditions)
        .order_by(
            ExclusionList.created_at.desc(),
            ExclusionList.exclusion_list_id.desc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return list(result.scalars().all()), int(total or 0)


async def get_exclusion_list(
    db: AsyncSession, *, exclusion_list_id: str, user: User
) -> tuple[ExclusionList, int]:
    """清单详情 + 当前条目数。"""
    record = await load_exclusion_list(db, exclusion_list_id, user=user)
    item_count = await db.scalar(
        select(func.count())
        .select_from(ExclusionItem)
        .where(ExclusionItem.exclusion_list_id == record.exclusion_list_id)
    )
    return record, int(item_count or 0)


async def update_exclusion_list(
    db: AsyncSession,
    *,
    exclusion_list_id: str,
    data: ExclusionListUpdate,
    user: User,
) -> ExclusionList:
    """乐观锁部分更新。

    条件更新带 ``WHERE version = :expected``，``rowcount == 0`` 说明版本已被
    其他请求推进，统一 409；不会用「先读后写」覆盖并发修改。
    """
    record = await load_exclusion_list(db, exclusion_list_id, user=user)
    await _require_list_manage(db, record, user)

    expected_version = data.version
    if int(record.version or 0) != expected_version:
        raise ConflictException(
            "排除清单已被其他用户更新，请刷新后重试",
            detail={"current_version": int(record.version or 0)},
        )

    payload = data.model_dump(exclude_unset=True, exclude={"version"})
    values: dict[str, Any] = dict(payload)
    if "similarity_threshold" in values and values["similarity_threshold"] is not None:
        values["similarity_threshold"] = _as_threshold(
            values["similarity_threshold"]
        )
    values["version"] = expected_version + 1

    result = await db.execute(
        sa_update(ExclusionList)
        .where(
            ExclusionList.exclusion_list_id == exclusion_list_id,
            ExclusionList.version == expected_version,
            ExclusionList.deleted_at.is_(None),
        )
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        await db.rollback()
        current_version = await db.scalar(
            select(ExclusionList.version).where(
                ExclusionList.exclusion_list_id == exclusion_list_id,
                ExclusionList.deleted_at.is_(None),
            )
        )
        if current_version is None:
            raise NotFoundException("排除清单不存在")
        raise ConflictException(
            "排除清单已被其他用户更新，请刷新后重试",
            detail={"current_version": int(current_version)},
        )

    await db.commit()
    return await load_exclusion_list(
        db, exclusion_list_id, user=user, populate_existing=True
    )


async def soft_delete_exclusion_list(
    db: AsyncSession, *, exclusion_list_id: str, user: User
) -> ExclusionList:
    """软删除清单：写 ``deleted_at`` 并推进版本号，不物理删除条目。"""
    record = await load_exclusion_list(db, exclusion_list_id, user=user)
    await _require_list_manage(db, record, user)
    record.deleted_at = utcnow()
    record.version = int(record.version or 1) + 1
    await db.commit()
    return record


# ---------------------------------------------------------------------------
# Items
# ---------------------------------------------------------------------------


async def list_exclusion_items(
    db: AsyncSession,
    *,
    exclusion_list_id: str,
    user: User,
    page: int = 1,
    page_size: int = 50,
) -> tuple[list[ExclusionItem], int]:
    await load_exclusion_list(db, exclusion_list_id, user=user)

    conditions = [ExclusionItem.exclusion_list_id == exclusion_list_id]
    total = await db.scalar(
        select(func.count()).select_from(ExclusionItem).where(*conditions)
    )
    result = await db.execute(
        select(ExclusionItem)
        .where(*conditions)
        .order_by(
            ExclusionItem.created_at.desc(),
            ExclusionItem.exclusion_item_id.desc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return list(result.scalars().all()), int(total or 0)


async def add_exclusion_items(
    db: AsyncSession,
    *,
    exclusion_list_id: str,
    items: Sequence[ExclusionItemCreate],
    user: User,
) -> list[ExclusionItem]:
    """批量追加条目。

    锁住所属项目后再插入：与项目删除串行化，删除已提交时干净 404，而不是
    在清单行被删掉后触发外键错误。
    """
    record = await load_exclusion_list(db, exclusion_list_id, user=user)
    await _require_list_manage(db, record, user)
    prepared = await _prepare_items(db, items)

    created: list[ExclusionItem] = []
    try:
        async with db.begin_nested():
            await _lock_project(db, project_id=record.project_id)
            # 锁内复核清单仍存在且未被软删除（软删除不删行，不锁项目）。
            still_active = await db.scalar(
                select(ExclusionList.exclusion_list_id).where(
                    ExclusionList.exclusion_list_id == exclusion_list_id,
                    ExclusionList.deleted_at.is_(None),
                )
            )
            if still_active is None:
                raise NotFoundException("排除清单不存在")
            for fields in prepared:
                item = ExclusionItem(
                    exclusion_item_id=generate_exclusion_item_id(),
                    exclusion_list_id=exclusion_list_id,
                    **fields,
                )
                db.add(item)
                created.append(item)
            await db.flush()
    except IntegrityError as exc:
        for item in created:
            _expunge_if_present(db, item)
        if not is_unique_violation_error(exc):
            raise
        raise ConflictException("排除条目已存在") from exc
    await db.commit()
    for item in created:
        await db.refresh(item)
    return created


async def delete_exclusion_item(
    db: AsyncSession,
    *,
    exclusion_list_id: str,
    exclusion_item_id: str,
    user: User,
) -> None:
    record = await load_exclusion_list(db, exclusion_list_id, user=user)
    await _require_list_manage(db, record, user)
    item = await _load_list_item(
        db,
        exclusion_list_id=exclusion_list_id,
        exclusion_item_id=exclusion_item_id,
    )
    await db.delete(item)
    await db.commit()


# ---------------------------------------------------------------------------
# Similarity filter
# ---------------------------------------------------------------------------


def _fingerprints_of(smiles: str) -> tuple[bytes, bytes] | None:
    """返回 ``(ecfp4, maccs)`` packed bytes；无法解析的结构返回 ``None``。"""
    try:
        payload = fingerprints_of(smiles)
    except ValidationException:
        return None
    return payload.fp_ecfp4, payload.fp_maccs


async def filter_smiles_by_exclusion_list(
    db: AsyncSession,
    *,
    smiles_list: Sequence[str],
    exclusion_list_ids: Sequence[str],
    user: User,
) -> dict[str, Any]:
    """按一个或多个排除清单过滤候选 SMILES。

    对每个候选分子按清单配置的指纹类型计算 Tanimoto 相似度；命中任意条目的
    有效阈值（条目级 ``similarity_threshold`` 优先于清单默认值，``>=`` 判定）
    即视为被排除。返回 ``passed`` / ``excluded`` 与汇总计数。
    """
    list_ids: list[str] = []
    for list_id in exclusion_list_ids:
        if list_id not in list_ids:
            list_ids.append(list_id)
    if not list_ids:
        raise ValidationException("至少需要一个排除清单")

    records: list[ExclusionList] = []
    for list_id in list_ids:
        records.append(await load_exclusion_list(db, list_id, user=user))

    # 1. 解析候选分子；非法 SMILES 汇总成带行号的 422。
    candidates: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    for index, raw in enumerate(smiles_list):
        try:
            descriptor = describe_smiles(raw)
        except ValidationException as exc:
            errors.append(
                {"index": index, "smiles": raw, "message": exc.message}
            )
            continue
        fps = _fingerprints_of(descriptor.canonical_smiles)
        if fps is None:
            errors.append(
                {"index": index, "smiles": raw, "message": "分子指纹计算失败"}
            )
            continue
        candidates.append(
            {
                "index": index,
                "smiles": raw,
                "canonical_smiles": descriptor.canonical_smiles,
                "inchikey": descriptor.inchikey,
                "fp_ecfp4": fps[0],
                "fp_maccs": fps[1],
            }
        )
    if errors:
        raise ValidationException(
            "部分 SMILES 无法解析", detail={"errors": errors}
        )

    # 2. 一次性取出所有条目，按清单分组。
    items_by_list: dict[str, list[ExclusionItem]] = {list_id: [] for list_id in list_ids}
    rows = (
        await db.execute(
            select(ExclusionItem).where(
                ExclusionItem.exclusion_list_id.in_(list_ids)
            )
        )
    ).scalars()
    for item in rows:
        items_by_list[item.exclusion_list_id].append(item)

    # 3. 相似度匹配：候选 -> 最佳命中。
    matches: dict[int, dict[str, Any]] = {}
    for record in records:
        fp_key = (
            "fp_ecfp4"
            if record.fingerprint_type == FINGERPRINT_TYPE_ECFP4
            else "fp_maccs"
        )
        default_threshold = float(record.similarity_threshold)
        for item in items_by_list.get(record.exclusion_list_id, []):
            if not item.structure_text:
                continue
            item_fps = _fingerprints_of(item.structure_text)
            if item_fps is None:
                continue
            item_fp = item_fps[0] if fp_key == "fp_ecfp4" else item_fps[1]
            threshold = (
                float(item.similarity_threshold)
                if item.similarity_threshold is not None
                else default_threshold
            )
            for candidate in candidates:
                similarity = tanimoto_from_bytes(candidate[fp_key], item_fp)
                if similarity < threshold:
                    continue
                best = matches.get(candidate["index"])
                if best is None or similarity > best["similarity"]:
                    matches[candidate["index"]] = {
                        "matched_item_id": item.exclusion_item_id,
                        "matched_exclusion_list_id": record.exclusion_list_id,
                        "matched_inchikey": item.inchikey,
                        "similarity": similarity,
                        "threshold": threshold,
                    }

    passed: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    for candidate in candidates:
        base = {
            "smiles": candidate["smiles"],
            "canonical_smiles": candidate["canonical_smiles"],
            "inchikey": candidate["inchikey"],
        }
        match = matches.get(candidate["index"])
        if match is None:
            passed.append(base)
        else:
            excluded.append({**base, **match})

    return {
        "exclusion_list_ids": list_ids,
        "passed": passed,
        "excluded": excluded,
        "summary": {
            "total": len(candidates),
            "passed": len(passed),
            "excluded": len(excluded),
        },
    }


__all__ = [
    "WRITE_ROLES",
    "is_admin",
    "serialize_exclusion_list",
    "serialize_exclusion_item",
    "load_exclusion_list",
    "create_exclusion_list",
    "list_exclusion_lists",
    "get_exclusion_list",
    "update_exclusion_list",
    "soft_delete_exclusion_list",
    "list_exclusion_items",
    "add_exclusion_items",
    "delete_exclusion_item",
    "filter_smiles_by_exclusion_list",
]
