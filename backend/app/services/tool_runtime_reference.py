"""Resolve immutable runtime references from legacy and Tool Package configs."""

from __future__ import annotations

import re
from typing import Any

from app.tool_packages.config_resolver import tool_package_manifest_data


_IMMUTABLE_IMAGE_RE = re.compile(r"@sha256:[a-fA-F0-9]{64}$")
_IMAGE_DIGEST_RE = re.compile(r"sha256:[a-fA-F0-9]{64}$")


def has_immutable_k8s_job_image(config: Any) -> bool:
    """Return whether a k8s_job config pins a valid sha256 image reference."""
    if not isinstance(config, dict):
        return False

    runtime = config.get("runtime")
    if isinstance(runtime, dict) and _is_immutable_image(runtime.get("image")):
        return True
    if _is_immutable_image(config.get("image")):
        return True

    primary = _manifest_primary_artifact(config)
    if not isinstance(primary, dict):
        return False

    image = primary.get("image")
    if _is_immutable_image(image):
        return True
    image_digest = primary.get("image_digest")
    return (
        isinstance(image, str)
        and bool(image.strip())
        and isinstance(image_digest, str)
        and bool(_IMAGE_DIGEST_RE.fullmatch(image_digest.strip()))
    )


def resolve_k8s_job_resource_profile(
    config: Any,
) -> tuple[str | None, dict[str, Any] | None]:
    """Return the configured profile id/dict or a manifest variant resources dict."""
    if not isinstance(config, dict):
        return None, None

    profile = config.get("resource_profile")
    if isinstance(profile, str) and profile.strip():
        return profile.strip(), None
    if isinstance(profile, dict) and profile:
        return None, profile

    manifest = tool_package_manifest_data(config)
    if not isinstance(manifest, dict):
        return None, None

    variants = [
        variant
        for variant in manifest.get("variants") or []
        if isinstance(variant, dict)
    ]
    selected_variant = config.get("variant")
    if isinstance(selected_variant, str) and selected_variant.strip():
        variants.sort(key=lambda item: item.get("name") != selected_variant)
    for variant in variants:
        resources = variant.get("resources")
        if isinstance(resources, dict) and resources:
            return None, resources
    return None, None


def _is_immutable_image(value: Any) -> bool:
    return isinstance(value, str) and bool(_IMMUTABLE_IMAGE_RE.search(value.strip()))


def _manifest_primary_artifact(config: dict[str, Any]) -> dict[str, Any] | None:
    manifest = tool_package_manifest_data(config)
    if not isinstance(manifest, dict):
        return None
    runtime = manifest.get("runtime")
    if not isinstance(runtime, dict):
        return None
    artifacts = runtime.get("artifacts")
    if not isinstance(artifacts, dict):
        return None
    primary = artifacts.get("primary")
    return primary if isinstance(primary, dict) else None
