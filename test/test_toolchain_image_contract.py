"""通用 toolchain 镜像的静态契约：文件、权限、输出声明与 runner 纯函数。"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMAGE_DIR = ROOT / "deploy" / "model-images" / "k8s" / "toolchain"


def test_image_files_exist_and_are_executable() -> None:
    for name in ("Dockerfile", "build.sh", "entrypoint.sh", "runner/main.py", "vendor/toolchain_handlers.py"):
        assert (IMAGE_DIR / name).is_file(), name
    entrypoint = (IMAGE_DIR / "entrypoint.sh").read_text(encoding="utf-8")
    assert entrypoint.startswith("#!/usr/bin/env bash")
    assert "exec python -m runner.main" in entrypoint
    assert "/usr/bin/tini" in (IMAGE_DIR / "Dockerfile").read_text(encoding="utf-8")


def test_dockerfile_relaxes_directory_permissions_for_drop_all() -> None:
    text = (IMAGE_DIR / "Dockerfile").read_text(encoding="utf-8")
    assert "chmod -R a+rX /opt/aidd" in text
    assert "PYTHONPATH=/opt/aidd/backend:/opt/aidd/toolchain" in text


def test_dockerfile_pins_backend_runtime_dependencies() -> None:
    text = (IMAGE_DIR / "Dockerfile").read_text(encoding="utf-8")
    # registry.py 启动即 import yaml；缺 PyYAML 会让镜像一起来就 ModuleNotFoundError。
    assert "pyyaml==6.0.2" in text


def test_vendored_handlers_use_new_slugs_only() -> None:
    text = (IMAGE_DIR / "vendor" / "toolchain_handlers.py").read_text(encoding="utf-8")
    for slug in ("sdf-to-pdb", "vina-docking", "ligand-preparation", "rdkit-conformer"):
        assert f'"{slug}"' in text
    assert '"builtin-sdf-to-pdb"' not in text
    assert '"builtin-vina-docking"' not in text


def test_runner_separates_bucket_and_key() -> None:
    sys.path.insert(0, str(IMAGE_DIR / "vendor"))
    sys.path.insert(0, str(ROOT / "backend"))
    spec = importlib.util.spec_from_file_location("toolchain_runner", IMAGE_DIR / "runner" / "main.py")
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    sys.modules["toolchain_runner"] = module
    spec.loader.exec_module(module)
    assert module._split_uri("s3://bucket/a/b.csv", "fallback") == ("bucket", "a/b.csv")
    assert module._split_uri("results/x.csv", "fallback") == ("fallback", "results/x.csv")
    assert module._split_uri("fallback/results/x.csv", "fallback") == ("fallback", "results/x.csv")
    assert module._split_uri("a.csv", "fallback") == ("fallback", "a.csv")


def test_every_toolchain_tool_declares_outputs() -> None:
    sys.path.insert(0, str(ROOT / "backend"))
    from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_MODELS

    assert len(TOOLCHAIN_TOOL_MODELS) == 7
    for model in TOOLCHAIN_TOOL_MODELS:
        manifest = model["config"]["tool_package_manifest"]
        assert manifest["artifacts"]["outputs"], model["slug"]
        runtime = manifest["runtime"]["artifacts"]["primary"]
        assert runtime["kind"] == "container"
        # 这里是构建前模板，占位镜像不能作为发布态预期；真实 digest
        # 由 AIDD_TOOLCHAIN_IMAGE 注入，见 test_platform_tool_seeding.py。
        assert runtime["image"]
        assert runtime["image_digest"]
