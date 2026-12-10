"""Uploaded example inputs attached to a Tool Version (#312).

示例文件属于平台内容资产：字节存 ``files`` 表（``source_type=system``），本表只保存
引用与参数，避免把示例打进镜像，也避免改动需要签名的 Tool Package manifest。

归属只记 ``tool_version_id``：工具版本本身已经确定所属工具，再存一份 ``tool_id``
会允许「工具 A + 工具 B 的版本」这种不一致数据，查询时按版本 join 即可。
索引口径与 ``20261027_01`` 一致：只在 ``__table_args__`` 里声明。
"""

from sqlalchemy import Column, ForeignKey, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship

from app.database.base import Base, TimestampMixin, UUIDMixin


class ToolExampleInput(Base, UUIDMixin, TimestampMixin):
    """某个工具版本下的一条具名示例（参数 + 已上传文件引用）。"""

    __tablename__ = "tool_example_inputs"
    __table_args__ = (
        UniqueConstraint(
            "tool_version_id",
            "name",
            name="uq_tool_example_inputs_version_name",
        ),
    )

    tool_version_id = Column(
        String(36),
        ForeignKey("tool_versions.id", ondelete="CASCADE"),
        nullable=False,
    )
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    params = Column(JSON, nullable=False, default=dict)
    # [{"field": "...", "file_id": "...", "filename": "...", "size_bytes": 1,
    #   "sha256": "...", "content_type": "..."}]
    files = Column(JSON, nullable=False, default=list)
    # 上传者被硬删除时示例保留，只清空归属人。
    created_by = Column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    version = relationship("ToolVersion")
    creator = relationship("User")
