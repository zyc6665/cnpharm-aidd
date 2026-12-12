"""通用 toolchain 工具定义：标准 Tool Package、无 builtin 概念。"""

from __future__ import annotations

from app.services.toolchain_tool_definitions import (
    TOOLCHAIN_IMAGE_PLACEHOLDER,
    TOOLCHAIN_TOOL_MODELS,
    TOOLCHAIN_TOOL_SLUGS,
)


def test_seven_toolchain_tools_registered() -> None:
    assert TOOLCHAIN_TOOL_SLUGS == (
        "ligand-preparation",
        "protein-preparation",
        "rdkit-conformer",
        "rdkit-properties",
        "sdf-to-pdb",
        "sdf-to-smiles-csv",
        "vina-docking",
    )
    assert len(set(TOOLCHAIN_TOOL_SLUGS)) == len(TOOLCHAIN_TOOL_SLUGS)


def test_definitions_are_standard_k8s_tool_packages() -> None:
    for model in TOOLCHAIN_TOOL_MODELS:
        config = model["config"]
        assert config["type"] == "k8s_job"
        assert "builtin_slug" not in config
        manifest = config["tool_package_manifest"]
        assert manifest["api_version"] == "aidd.platform/tool-package"
        assert manifest["metadata"]["slug"] == model["slug"]
        assert manifest["artifacts"]["inputs"], model["slug"]
        assert manifest["artifacts"]["outputs"], model["slug"]
        assert config["image"] == TOOLCHAIN_IMAGE_PLACEHOLDER


def test_legacy_builtin_slugs_are_gone() -> None:
    joined = " ".join(TOOLCHAIN_TOOL_SLUGS)
    assert "builtin-" not in joined


def test_resource_profiles_only_use_supported_keys() -> None:
    from app.services.tool_runtime_reference import (
        ALLOWED_RESOURCE_PROFILE_KEYS,
        unknown_k8s_job_resource_profile_keys,
    )

    for model in TOOLCHAIN_TOOL_MODELS:
        profile = model["config"]["resource_profile"]
        assert not unknown_k8s_job_resource_profile_keys(profile), model["slug"]
        assert profile["memory_gb"] >= 1
        assert set(profile) <= set(ALLOWED_RESOURCE_PROFILE_KEYS)
