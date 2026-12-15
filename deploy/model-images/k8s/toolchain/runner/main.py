"""通用 toolchain 镜像入口：按平台注入的工具标识分派到 vendored handler。

工具标识与参数优先读取 ``AIDD_REQUEST_JSON``（``k8s_job`` 执行器注入的请求
信封：``task.tool_slug`` / ``task.id`` / ``parameters``），并保留
``AIDD_TOOL_SLUG`` / ``AIDD_PARAMETERS_JSON`` / ``AIDD_INPUT_MANIFEST`` 作为
兼容回退。只依赖对象存储与环境变量，不接触平台数据库。
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from minio import Minio

from app.services.toolchain_tool_definitions import TOOLCHAIN_TOOL_MODELS
from toolchain_handlers import ToolchainInputFile, run_toolchain_tool

RESULT_VERSION = "aidd.platform/result.v2"
_ALIASES = {
    "protein_pdb": "protein_structure@1",
    "ligand_pdb": "ligand_structure@1",
    "smiles_csv": "molecule_table@1",
    "ranking_csv": "molecule_table@1",
    "docking_report": "run_report@1",
    "property_report": "run_report@1",
    "run_report": "run_report@1",
}
_ROLE_BY_TYPE = {
    "protein_structure@1": "structure_file",
    "ligand_structure@1": "structure_file",
    "molecule_table@1": "table_file",
    "run_report@1": "report_json",
    "binding_pocket@1": "structure_file",
}


def _storage() -> tuple[Minio, str]:
    endpoint = os.environ["AIDD_OBJECT_STORAGE_ENDPOINT"]
    parsed = urlparse(endpoint if "://" in endpoint else f"http://{endpoint}")
    client = Minio(
        parsed.netloc or parsed.path,
        access_key=os.environ["AIDD_OBJECT_STORAGE_ACCESS_KEY"],
        secret_key=os.environ["AIDD_OBJECT_STORAGE_SECRET_KEY"],
        secure=parsed.scheme == "https",
    )
    return client, os.environ.get("AIDD_OBJECT_STORAGE_BUCKET", "aidd")


def _split_uri(uri: str, default_bucket: str) -> tuple[str, str]:
    """Resolve an input URI to ``(bucket, key)``.

    平台注入的 ``uri`` 是对象 key（不含 bucket）；只有显式 ``s3://`` /
    ``minio://`` 才带 bucket。历史上可能存在 ``<default_bucket>/<key>`` 的
    冗余写法，这里只剥掉已知的默认桶前缀，**不再把首段猜成 bucket**，
    否则 ``results/x.csv`` 这类带目录的 key 会被误判为 bucket ``results``。
    """
    if uri.startswith("s3://") or uri.startswith("minio://"):
        parsed = urlparse(uri)
        return parsed.netloc, parsed.path.lstrip("/")
    key = uri.lstrip("/")
    prefix = f"{default_bucket}/"
    if default_bucket and key.startswith(prefix):
        key = key[len(prefix) :]
    return default_bucket, key


def _input_priority(item: dict[str, Any]) -> int:
    """同槽位元数据附件（如 metadata_json）的优先级低于主文件。

    一个标准产物可能同时带 ``table_file``（CSV）与 ``metadata_json``（JSON），
    它们共享同一个槽位名与 Artifact 类型；若后读的元数据也写入同一别名，就会
    把主文件顶掉。数字越小优先级越高。
    """
    role = str(item.get("role") or "").strip().lower()
    if role == "metadata_json" or "metadata" in role:
        return 2
    return 0


def _download_inputs(workdir: Path) -> tuple[dict[str, ToolchainInputFile], list[dict[str, Any]]]:
    client, bucket = _storage()
    items = json.loads(os.environ.get("AIDD_INPUTS_JSON", "[]"))
    chosen: dict[str, tuple[int, ToolchainInputFile]] = {}
    for item in items:
        bucket_name, key = _split_uri(item["uri"], bucket)
        filename = Path(key).name or f"{item['name']}.dat"
        target_dir = workdir / "input" / item["name"]
        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / filename
        client.fget_object(bucket_name, key, str(target))
        record = ToolchainInputFile(
            file_id=item.get("artifact_version_id", item["name"]),
            filename=filename,
            path=target,
            content_type=item.get("content_type"),
        )
        # handler 兼容槽位名、Artifact 类型与常见别名；元数据附件不覆盖主文件。
        priority = _input_priority(item)
        aliases = {
            item["name"],
            item.get("artifact_type") or "",
            _ALIASES.get(item.get("artifact_type") or "", ""),
        }
        for alias in aliases:
            if not alias:
                continue
            current = chosen.get(alias)
            if current is None or priority < current[0]:
                chosen[alias] = (priority, record)
    return {alias: record for alias, (_, record) in chosen.items()}, items


def _output_declarations(slug: str) -> list[dict[str, Any]]:
    for model in TOOLCHAIN_TOOL_MODELS:
        if model["slug"] == slug:
            return model["config"]["tool_package_manifest"]["artifacts"]["outputs"]
    raise RuntimeError(f"未知 toolchain 工具: {slug}")


def _build_v2_result(result: Any, slug: str, task_id: str) -> dict[str, Any]:
    if result.standard_result:
        payload = dict(result.standard_result)
        payload["result_version"] = RESULT_VERSION
        return payload

    outputs = _output_declarations(slug)
    artifacts: dict[str, Any] = {}
    for artifact in result.artifacts:
        declared_type = _ALIASES.get(artifact.semantic_type, artifact.semantic_type)
        declared = next((o for o in outputs if o["type"] == declared_type and o["name"] not in artifacts), None)
        if declared is None:
            continue
        sha = hashlib.sha256(artifact.content).hexdigest()
        files = {
            _ROLE_BY_TYPE.get(declared_type, "structure_file"): {
                "path": artifact.filename,
                "sha256": sha,
                "content_type": artifact.content_type or "application/octet-stream",
            }
        }
        if declared_type == "molecule_table@1":
            meta = json.dumps({"molecule_id_field": "ligand_id", "source_task_id": task_id}).encode("utf-8")
            meta_name = f"{Path(artifact.filename).stem}_metadata.json"
            files["metadata_json"] = {
                "path": meta_name,
                "sha256": hashlib.sha256(meta).hexdigest(),
                "content_type": "application/json",
            }
            (Path(artifact.filename).parent / meta_name).write_bytes(meta)
        artifacts[declared["name"]] = {
            "type": declared_type,
            "name": artifact.filename,
            "files": files,
            "metadata": {"source_task_id": task_id},
        }
    return {"result_version": RESULT_VERSION, "artifacts": artifacts}


def _request_payload() -> dict[str, Any]:
    raw = os.environ.get("AIDD_REQUEST_JSON") or os.environ.get("SCIMINER_REQUEST_JSON") or ""
    if not raw.strip():
        return {}
    try:
        payload = json.loads(raw)
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {}


def resolve_run_context() -> tuple[str, str, dict[str, Any]]:
    """解析本次运行的 ``(tool_slug, task_id, parameters)``。

    平台 ``k8s_job`` 执行器把工具标识与参数放在 ``AIDD_REQUEST_JSON`` 的
    ``task.tool_slug`` / ``task.id`` / ``parameters`` 里；旧环境变量
    ``AIDD_TOOL_SLUG`` / ``AIDD_PARAMETERS_JSON`` / ``AIDD_INPUT_MANIFEST``
    仅作为兼容回退，不能再作为唯一来源。
    """
    request = _request_payload()
    task = request.get("task") if isinstance(request.get("task"), dict) else {}
    slug = str(task.get("tool_slug") or os.environ.get("AIDD_TOOL_SLUG") or "").strip()
    if not slug:
        raise RuntimeError(
            "缺少工具标识：AIDD_REQUEST_JSON.task.tool_slug 与 AIDD_TOOL_SLUG 均为空"
        )
    task_id = str(task.get("id") or os.environ.get("AIDD_TASK_ID") or "unknown")
    request_params = request.get("parameters")
    if isinstance(request_params, dict):
        # 请求信封里的 parameters 就是本次任务的权威参数（即使为空字典）。
        params = request_params
    else:
        params = json.loads(os.environ.get("AIDD_PARAMETERS_JSON", "{}"))
        if not params:
            manifest_path = Path(
                os.environ.get("AIDD_INPUT_MANIFEST", "/workspace/input/manifest.json")
            )
            if manifest_path.is_file():
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                params = manifest.get("parameters") or {}
    return slug, task_id, params


def main() -> int:
    slug, task_id, params = resolve_run_context()
    output_prefix = os.environ["AIDD_EXECUTION_OUTPUT_PREFIX"].rstrip("/")

    with tempfile.TemporaryDirectory(prefix="toolchain-") as tmp:
        workdir = Path(tmp)
        previous_cwd = Path.cwd()
        os.chdir(workdir)
        try:
            files, _ = _download_inputs(workdir)
            result = asyncio.run(run_toolchain_tool(slug, files, params))
            for artifact in result.artifacts:
                Path(artifact.filename).write_bytes(artifact.content)
            payload = _build_v2_result(result, slug, task_id)
            result_path = Path("result.json")
            result_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

            client, bucket = _storage()
            uploads = {artifact.filename for artifact in result.artifacts}
            uploads.add("result.json")
            for artifact in payload.get("artifacts", {}).values():
                for ref in artifact.get("files", {}).values():
                    uploads.add(ref["path"])
            for name in sorted(uploads):
                client.fput_object(bucket, f"{output_prefix}/{name}", name)
        finally:
            os.chdir(previous_cwd)

    print(json.dumps({"status": "succeeded", "result_object": f"{output_prefix}/result.json"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
