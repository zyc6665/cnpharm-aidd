"""Uploaded example inputs attached to a Tool Version (#312).

示例文件属于平台内容资产：字节存 ``files`` 表（``source_type=system``），本表只保存
引用与参数，避免把示例打进镜像，也避免改动需要签名的 Tool Package manifest。

索引口径与 ``20261027_01`` 一致：只在 ``__table_args__`` 里声明，列上不写
``index=True``，否则 ``create_all`` 与 Alembic 会得到不同的索引集。
"""

from sqlalchemy import Column, ForeignKey, Index, JSON, String, Text, UniqueConstraint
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
        Index("ix_tool_example_inputs_tool_id", "tool_id"),
    )

    tool_id = Column(
        String(36),
        ForeignKey("tools.id", ondelete="CASCADE"),
        nullable=False,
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
    created_by = Column(String(36), ForeignKey("users.id"), nullable=True)

    tool = relationship("Tool")
    version = relationship("ToolVersion")
    creator = relationship("User")
