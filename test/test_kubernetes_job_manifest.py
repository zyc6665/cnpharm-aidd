"""Kubernetes Job manifest rendering contract tests."""

from __future__ import annotations

import pytest


def _request():
    from app.execution.contracts import ExecutionRequest

    return ExecutionRequest(
        idempotency_key="task:task-1:attempt:attempt-1",
        project_id="project-1",
        requested_by="user-1",
        tool_package_version_id="package-version-1",
        variant="nvidia-cuda",
        executor_type="k8s_job",
        runtime={
            "image": "registry.example/model@sha256:" + "a" * 64,
            "entrypoint": ["/app/run.sh"],
            "env": {"MODEL_VARIANT": "nvidia-cuda"},
            "workdir": "/workspace",
        },
        resources={
            "resource_request": {
                "cpu": 16,
                "memory_gb": 64,
                "cpu_limit": 16,
                "memory_limit": "64Gi",
                "gpu_count": 1,
                "timeout_sec": 1200,
            }
        },
        task_id="task-1",
        attempt_id="attempt-1",
        tool_version_id="tool-version-1",
    )


def test_render_manifest_maps_platform_resources_and_identity_labels():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
        image_pull_secret_ref="registry-credentials",
    )

    manifest = build_kubernetes_job_manifest(_request(), config)

    assert manifest["metadata"]["namespace"] == "model-jobs"
    assert manifest["metadata"]["labels"] == {
        "app.kubernetes.io/managed-by": "aidd",
        "aidd.io/task-id": "task-1",
        "aidd.io/attempt-id": "attempt-1",
        "aidd.io/tool-version-id": "tool-version-1",
    }
    assert manifest["spec"]["backoffLimit"] == 0
    assert manifest["spec"]["activeDeadlineSeconds"] == 1200
    assert manifest["spec"]["ttlSecondsAfterFinished"] == 86400

    pod_spec = manifest["spec"]["template"]["spec"]
    assert pod_spec["serviceAccountName"] == "model-runner"
    assert pod_spec["imagePullSecrets"] == [{"name": "registry-credentials"}]
    assert pod_spec["restartPolicy"] == "Never"

    container = pod_spec["containers"][0]
    assert container["image"] == "registry.example/model@sha256:" + "a" * 64
    assert container["command"] == ["/app/run.sh"]
    assert container["workingDir"] == "/workspace"
    assert container["env"] == [{"name": "MODEL_VARIANT", "value": "nvidia-cuda"}]
    assert container["resources"] == {
        "requests": {"cpu": "16", "memory": "64Gi", "nvidia.com/gpu": "1"},
        "limits": {"cpu": "16", "memory": "64Gi", "nvidia.com/gpu": "1"},
    }


def test_render_manifest_normalizes_legacy_lowercase_memory_quantity():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    request = _request()
    request.resources["resource_request"]["memory_limit"] = "64g"
    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
    )

    manifest = build_kubernetes_job_manifest(request, config)

    assert manifest["spec"]["template"]["spec"]["containers"][0]["resources"] == {
        "requests": {"cpu": "16", "memory": "64Gi", "nvidia.com/gpu": "1"},
        "limits": {"cpu": "16", "memory": "64Gi", "nvidia.com/gpu": "1"},
    }


def test_render_manifest_places_node_selector_tolerations_and_custom_gpu_resource():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
        node_selector={"aidd.io/pool": "gpu"},
        tolerations=[
            {"key": "aidd.io/gpu", "operator": "Exists", "effect": "NoSchedule"}
        ],
        gpu_resource_name="hygon.com/dcu",
    )

    manifest = build_kubernetes_job_manifest(_request(), config)

    pod_spec = manifest["spec"]["template"]["spec"]
    assert pod_spec["nodeSelector"] == {"aidd.io/pool": "gpu"}
    assert pod_spec["tolerations"] == [
        {"key": "aidd.io/gpu", "operator": "Exists", "effect": "NoSchedule"}
    ]
    container = pod_spec["containers"][0]
    assert container["resources"]["requests"] == {
        "cpu": "16",
        "memory": "64Gi",
        "hygon.com/dcu": "1",
    }
    assert container["resources"]["limits"]["hygon.com/dcu"] == "1"


def test_render_manifest_omits_scheduling_fields_by_default():
    """未配置调度定位时不渲染 nodeSelector/tolerations，保持 manifest 最小化。"""
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
    )

    manifest = build_kubernetes_job_manifest(_request(), config)
    pod_spec = manifest["spec"]["template"]["spec"]

    assert "nodeSelector" not in pod_spec
    assert "tolerations" not in pod_spec


def test_render_manifest_rejects_mutable_images():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import (
        KubernetesManifestError,
        build_kubernetes_job_manifest,
    )

    request = _request()
    request.runtime["image"] = "registry.example/model:latest"
    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
    )

    with pytest.raises(KubernetesManifestError, match="immutable sha256"):
        build_kubernetes_job_manifest(request, config)


def test_render_manifest_injects_platform_object_storage_contract_without_plaintext_credentials():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
        object_storage_endpoint="http://aidd-minio.aidd-storage:9000",
        object_storage_bucket="scitool-files",
        object_storage_secret_ref="aidd-minio-client",
        object_storage_output_prefix="executions",
    )

    manifest = build_kubernetes_job_manifest(_request(), config)
    env = {
        item["name"]: item
        for item in manifest["spec"]["template"]["spec"]["containers"][0]["env"]
    }

    assert env["SCIMINER_OBJECT_STORAGE_ENDPOINT"]["value"] == (
        "http://aidd-minio.aidd-storage:9000"
    )
    assert env["SCIMINER_OBJECT_STORAGE_BUCKET"]["value"] == "scitool-files"
    assert env["SCIMINER_EXECUTION_OUTPUT_PREFIX"]["value"].startswith("executions/")
    assert env["SCIMINER_OBJECT_STORAGE_ACCESS_KEY"]["valueFrom"]["secretKeyRef"] == {
        "name": "aidd-minio-client",
        "key": "access-key",
    }
    assert env["SCIMINER_OBJECT_STORAGE_SECRET_KEY"]["valueFrom"]["secretKeyRef"] == {
        "name": "aidd-minio-client",
        "key": "secret-key",
    }
    assert all("secret" not in item.get("value", "").lower() for item in env.values())


def test_render_manifest_injects_immutable_input_descriptors():
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest
    from app.execution.contracts import ExecutionInput

    request = _request()
    request.inputs = [
        ExecutionInput(
            artifact_version_id="artifact-version-1",
            name="protein",
            uri="executions/inputs/protein.pdb",
            sha256="b" * 64,
            role="residue_pocket_pdb",
            artifact_type="binding_pocket@1",
            content_type="chemical/x-pdb",
            metadata={"center": [32.0, 28.0, 36.0]},
        )
    ]
    config = KubernetesJobExecutionConfig(
        cluster_alias="platform",
        namespace="model-jobs",
        credential_ref="platform-k8s",
        service_account="model-runner",
    )

    manifest = build_kubernetes_job_manifest(request, config)
    env = manifest["spec"]["template"]["spec"]["containers"][0]["env"]

    assert env == [
        {"name": "MODEL_VARIANT", "value": "nvidia-cuda"},
        {
            "name": "AIDD_INPUTS_JSON",
            "value": (
                '[{"artifact_version_id":"artifact-version-1","name":"protein",'
                '"uri":"executions/inputs/protein.pdb",'
                '"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",'
                '"role":"residue_pocket_pdb","artifact_type":"binding_pocket@1",'
                '"content_type":"chemical/x-pdb","metadata":{"center":[32.0,28.0,36.0]}}]'
            ),
        },
        {
            "name": "SCIMINER_INPUTS_JSON",
            "value": (
                '[{"artifact_version_id":"artifact-version-1","name":"protein",'
                '"uri":"executions/inputs/protein.pdb",'
                '"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",'
                '"role":"residue_pocket_pdb","artifact_type":"binding_pocket@1",'
                '"content_type":"chemical/x-pdb","metadata":{"center":[32.0,28.0,36.0]}}]'
            ),
        },
        {"name": "AIDD_INPUT_MANIFEST", "value": "/workspace/input/manifest.json"},
        {"name": "SCIMINER_INPUT_MANIFEST", "value": "/workspace/input/manifest.json"},
    ]


def _security_config(**overrides):
    from app.execution.adapters.kubernetes import KubernetesJobExecutionConfig

    values = {
        "cluster_alias": "platform",
        "namespace": "model-jobs",
        "credential_ref": "platform-k8s",
        "service_account": "model-runner",
    }
    values.update(overrides)
    return KubernetesJobExecutionConfig(**values)


def test_render_manifest_applies_least_privilege_baseline_by_default():
    """默认配置：不挂载 SA 令牌、seccomp=RuntimeDefault、禁止提权并丢弃全部 capabilities。"""
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    manifest = build_kubernetes_job_manifest(_request(), _security_config())
    pod_spec = manifest["spec"]["template"]["spec"]

    assert pod_spec["automountServiceAccountToken"] is False
    assert pod_spec["securityContext"] == {"seccompProfile": {"type": "RuntimeDefault"}}
    assert pod_spec["containers"][0]["securityContext"] == {
        "allowPrivilegeEscalation": False,
        "capabilities": {"drop": ["ALL"]},
    }


def test_render_manifest_renders_hardened_non_root_security_context():
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = _security_config(
        run_as_non_root=True,
        run_as_user=1000,
        fs_group=1000,
        read_only_root_filesystem=True,
    )

    manifest = build_kubernetes_job_manifest(_request(), config)
    pod_spec = manifest["spec"]["template"]["spec"]

    assert pod_spec["automountServiceAccountToken"] is False
    assert pod_spec["securityContext"] == {
        "runAsNonRoot": True,
        "runAsUser": 1000,
        "fsGroup": 1000,
        "seccompProfile": {"type": "RuntimeDefault"},
    }
    assert pod_spec["containers"][0]["securityContext"] == {
        "allowPrivilegeEscalation": False,
        "capabilities": {"drop": ["ALL"]},
        "readOnlyRootFilesystem": True,
    }


def test_render_manifest_injects_run_as_group_and_explicit_token_mount():
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = _security_config(
        automount_service_account_token=True,
        run_as_non_root=True,
        run_as_user=1000,
        run_as_group=2000,
    )

    pod_spec = build_kubernetes_job_manifest(_request(), config)["spec"]["template"]["spec"]

    assert pod_spec["automountServiceAccountToken"] is True
    assert pod_spec["securityContext"]["runAsGroup"] == 2000
    assert "fsGroup" not in pod_spec["securityContext"]


def test_render_manifest_ignores_runtime_security_overrides():
    """工具 runtime 中的任何安全字段都不能放宽平台基线或提权。"""
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    request = _request()
    request.runtime["securityContext"] = {"privileged": True, "runAsUser": 0}
    request.runtime["security_context"] = {"allowPrivilegeEscalation": True}
    request.runtime["automountServiceAccountToken"] = True
    request.runtime["capabilities"] = {"add": ["SYS_ADMIN"]}

    pod_spec = build_kubernetes_job_manifest(request, _security_config())["spec"]["template"]["spec"]

    assert pod_spec["automountServiceAccountToken"] is False
    assert pod_spec["securityContext"] == {"seccompProfile": {"type": "RuntimeDefault"}}
    assert pod_spec["containers"][0]["securityContext"] == {
        "allowPrivilegeEscalation": False,
        "capabilities": {"drop": ["ALL"]},
    }


@pytest.mark.parametrize("value", [None, "", "  "])
def test_render_manifest_omits_pod_security_context_when_seccomp_disabled(value):
    from app.execution.adapters.kubernetes_manifest import build_kubernetes_job_manifest

    config = _security_config(seccomp_profile_type=value)
    pod_spec = build_kubernetes_job_manifest(_request(), config)["spec"]["template"]["spec"]

    assert config.seccomp_profile_type is None
    assert "securityContext" not in pod_spec
    assert pod_spec["containers"][0]["securityContext"]["allowPrivilegeEscalation"] is False


@pytest.mark.parametrize("value", ["Unconfined", "Localhost", "runtimedefault"])
def test_config_rejects_unsafe_seccomp_profile_types(value):
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="seccomp_profile_type"):
        _security_config(seccomp_profile_type=value)


def test_config_rejects_root_uid_when_non_root_required():
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="run_as_user"):
        _security_config(run_as_non_root=True, run_as_user=0)
    with pytest.raises(ValidationError):
        _security_config(run_as_user=-1)
