# backend/app/common/redact.py
"""日志脱敏工具：URL 只保留 ``scheme://host[:port]/path``。

query string、fragment 与 userinfo（``user:pass@``）里常带签名、令牌或口令，
任何日志都不应记录它们；记录外部端点地址时统一走 :func:`redact_url`。
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

INVALID_URL = "<invalid-url>"


def redact_url(url: Any) -> str:
    """返回剥离 userinfo / query / fragment 后的 URL；无法解析时返回占位符。"""
    text = str(url or "").strip()
    if not text:
        return INVALID_URL
    try:
        parts = urlsplit(text)
        host = parts.hostname
        port = parts.port
    except ValueError:
        return INVALID_URL
    if not parts.scheme or not host:
        return INVALID_URL
    netloc = f"[{host}]" if ":" in host else host
    if port is not None:
        netloc = f"{netloc}:{port}"
    return f"{parts.scheme}://{netloc}{parts.path}"
