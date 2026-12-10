"""文件来源守卫：平台托管文件不允许被用户流程当作普通上传物使用。"""

from __future__ import annotations

from typing import Any


TOOL_EXAMPLE_META_KEY = "tool_example_id"


def is_tool_example_source(file_record: Any) -> bool:
    """是否为工具示例原件（#312）。

    示例原件 ``owner_id`` 为空、``is_public=False``，只能经工具读权限或 apply
    复制出的副本使用；一旦用户拿到原件 id，任务输入/标准上传物化会把它归入
    项目，从而绕过工具 ACL，因此入口处统一拒绝。
    """
    meta = getattr(file_record, "file_meta", None)
    if not isinstance(meta, dict):
        return False
    return bool(meta.get(TOOL_EXAMPLE_META_KEY))
