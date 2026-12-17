"""后端生产镜像基线与角色启动入口回归测试。"""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

ROOT_DIR = Path(__file__).resolve().parents[1]
DOCKERFILE_PATH = ROOT_DIR / "backend/Dockerfile"
ENTRYPOINT_PATH = ROOT_DIR / "backend/docker-entrypoint.sh"


def _find_posix_sh() -> str | None:
    """查找可用于执行 POSIX sh 脚本的解释器。"""
    found = shutil.which("sh")
    if found:
        return found
    for candidate in (
        r"C:\Program Files\Git\bin\sh.exe",
        r"C:\Program Files\Git\usr\bin\sh.exe",
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def _run_entrypoint(
    tmp_path: Path,
    *,
    env_overrides: dict[str, str] | None = None,
    args: list[str] | None = None,
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    """使用临时 PATH 桩命令运行 docker-entrypoint.sh 并记录实际调用序列。"""
    sh_bin = _find_posix_sh()
    if not sh_bin:
        pytest.skip("当前环境未安装 POSIX sh")

    stub_bin = tmp_path / "bin"
    stub_bin.mkdir(parents=True, exist_ok=True)
    log_file = tmp_path / "invocations.log"

    for cmd in ("uvicorn", "celery", "python"):
        stub = stub_bin / cmd
        stub.write_bytes(
            (
                "#!/bin/sh\n"
                f'printf "%s|%s|%s\\n" "{cmd}" "${{DB_POOL_MODE:-}}" "$*" >> "$STUB_LOG_FILE"\n'
            ).encode("utf-8")
        )
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)

    # 复制一份强制 LF 换行的入口脚本，避免 Windows checkout CRLF 干扰本地验证
    script_copy = tmp_path / "docker-entrypoint.sh"
    script_copy.write_bytes(ENTRYPOINT_PATH.read_bytes().replace(b"\r\n", b"\n"))
    script_copy.chmod(script_copy.stat().st_mode | stat.S_IEXEC)

    env = os.environ.copy()
    for key in (
        "SERVICE_ROLE",
        "AUTO_MIGRATE",
        "BOOTSTRAP_ADMIN_USERNAME",
        "BOOTSTRAP_ADMIN_PASSWORD",
        "DB_POOL_MODE",
        "UVICORN_HOST",
        "UVICORN_PORT",
        "UVICORN_WORKERS",
        "WORKER_LISTEN_QUEUES",
        "CELERY_WORKER_CONCURRENCY",
        "CELERY_LOGLEVEL",
        "CELERY_BEAT_SCHEDULE_FILE",
    ):
        env.pop(key, None)

    env["PATH"] = f"{stub_bin}{os.pathsep}{env.get('PATH', '')}"
    env["STUB_LOG_FILE"] = str(log_file)
    if env_overrides:
        env.update(env_overrides)

    result = subprocess.run(
        [sh_bin, str(script_copy), *(args or [])],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    lines = (
        log_file.read_text(encoding="utf-8").splitlines()
        if log_file.exists()
        else []
    )
    return result, lines


def test_dockerfile_supports_optional_dm8_build_arg() -> None:
    """生产构建阶段应支持默认关闭的 INSTALL_DM8 构建参数。"""
    content = DOCKERFILE_PATH.read_text(encoding="utf-8")
    builder_prod = content.split("FROM builder-base AS builder-prod", 1)[1].split(
        "FROM builder-base AS builder-dev", 1
    )[0]
    production = content.split("FROM python:3.11-slim AS production", 1)[1]

    assert "ARG INSTALL_DM8=false" in builder_prod
    assert "requirements-dm8.txt" in builder_prod
    assert 'if [ "$INSTALL_DM8" = "true" ]' in builder_prod

    assert "ARG INSTALL_DM8=false" in production
    assert "requirements-dm8.txt" in production
    assert 'if [ "$INSTALL_DM8" = "true" ]' in production


def test_dockerfile_configures_entrypoint_and_non_root_user() -> None:
    """生产镜像应使用非 root 用户并配置统一角色 ENTRYPOINT。"""
    content = DOCKERFILE_PATH.read_text(encoding="utf-8")
    production = content.split("FROM python:3.11-slim AS production", 1)[1]

    assert "USER scitool" in production
    assert 'ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]' in production
    assert "CMD []" in production
    assert "chmod +x /usr/local/bin/docker-entrypoint.sh" in production
    assert ENTRYPOINT_PATH.is_file()


def test_entrypoint_defaults_to_api_without_auto_migrate(tmp_path: Path) -> None:
    """默认无参数且未设 SERVICE_ROLE 时，应以 api 角色启动 uvicorn 且不自动迁移。"""
    result, lines = _run_entrypoint(tmp_path)
    assert result.returncode == 0, result.stderr
    assert lines == [
        "uvicorn||app.main:app --host 0.0.0.0 --port 8000 --workers 4"
    ]


def test_entrypoint_api_runs_alembic_when_auto_migrate_enabled(tmp_path: Path) -> None:
    """设置 AUTO_MIGRATE=true 时，api 角色应先跑 alembic upgrade head 再启动 uvicorn。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={
            "SERVICE_ROLE": "api",
            "AUTO_MIGRATE": "true",
            "UVICORN_PORT": "8080",
            "UVICORN_WORKERS": "2",
        },
    )
    assert result.returncode == 0, result.stderr
    assert lines == [
        "python||-m alembic upgrade head",
        "uvicorn||app.main:app --host 0.0.0.0 --port 8080 --workers 2",
    ]


def test_entrypoint_worker_covers_all_8_queues_with_null_pool(tmp_path: Path) -> None:
    """SERVICE_ROLE=worker 应默认监听全部 8 个队列并设置 DB_POOL_MODE=null。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={"SERVICE_ROLE": "worker"},
    )
    assert result.returncode == 0, result.stderr
    assert len(lines) == 1
    cmd, pool_mode, argv = lines[0].split("|", 2)
    assert cmd == "celery"
    assert pool_mode == "null"
    assert "--pool=threads" in argv
    for queue_name in (
        "high_priority",
        "gpu_queue",
        "heavy_compute",
        "cpu_queue",
        "default",
        "tool_tasks",
        "maintenance",
        "monitoring",
    ):
        assert queue_name in argv


def test_entrypoint_beat_and_migrate_roles(tmp_path: Path) -> None:
    """SERVICE_ROLE=beat 与 migrate 应分别启动 celery beat 与 alembic 迁移。"""
    beat_res, beat_lines = _run_entrypoint(
        tmp_path / "beat",
        env_overrides={"SERVICE_ROLE": "beat"},
    )
    assert beat_res.returncode == 0, beat_res.stderr
    assert beat_lines == [
        "celery|null|-A app.worker.celery_app beat --loglevel=info "
        "--schedule=/tmp/celerybeat-schedule"
    ]

    mig_res, mig_lines = _run_entrypoint(
        tmp_path / "migrate",
        env_overrides={"SERVICE_ROLE": "migrate"},
    )
    assert mig_res.returncode == 0, mig_res.stderr
    assert mig_lines == ["python||-m alembic upgrade head"]


def test_entrypoint_beat_schedule_file_can_be_overridden(tmp_path: Path) -> None:
    """CELERY_BEAT_SCHEDULE_FILE 可覆盖 beat 默认的 --schedule 路径。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={
            "SERVICE_ROLE": "beat",
            "CELERY_BEAT_SCHEDULE_FILE": "/app/storage/logs/celerybeat-schedule",
        },
    )
    assert result.returncode == 0, result.stderr
    assert lines == [
        "celery|null|-A app.worker.celery_app beat --loglevel=info "
        "--schedule=/app/storage/logs/celerybeat-schedule"
    ]


def test_dockerfile_grants_scitool_write_dirs_for_logs_and_storage() -> None:
    """生产镜像应预先创建并授权 /app/logs（含 audit）与 /app/storage 给 scitool。"""
    content = DOCKERFILE_PATH.read_text(encoding="utf-8")
    production = content.split("FROM python:3.11-slim AS production", 1)[1]
    create_block = production.split("# 创建非 root 用户和必要的可写目录", 1)[1].split(
        "EXPOSE", 1
    )[0]
    development = content.split("FROM base AS development", 1)[1].split(
        "FROM python:3.11-slim AS production", 1
    )[0]

    for path in ("/app/storage/uploads", "/app/storage/logs", "/app/logs/audit"):
        assert path in create_block
    assert "chown -R scitool:scitool /app/storage /app/logs" in create_block
    assert "chmod 755 /app/storage" in create_block
    assert "chmod 750 /app/logs" in create_block
    assert "USER scitool" in production

    assert "/app/logs/audit" in development


def test_entrypoint_passthrough_preserves_explicit_command(tmp_path: Path) -> None:
    """显式传入容器 command（如 docker-compose.prod.yml）时应原样透传。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={"SERVICE_ROLE": "worker"},
        args=["celery", "-A", "app.worker.celery_app", "worker", "--queues=heavy_compute"],
    )
    assert result.returncode == 0, result.stderr
    assert lines == [
        "celery||-A app.worker.celery_app worker --queues=heavy_compute"
    ]


def test_entrypoint_api_runs_bootstrap_admin_when_configured(tmp_path: Path) -> None:
    """配置 BOOTSTRAP_ADMIN_* 时，api 角色应在迁移后、uvicorn 前执行 bootstrap_admin。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={
            "SERVICE_ROLE": "api",
            "AUTO_MIGRATE": "true",
            "BOOTSTRAP_ADMIN_USERNAME": "admin",
            "BOOTSTRAP_ADMIN_PASSWORD": "StrongPassword123!",
        },
    )
    assert result.returncode == 0, result.stderr
    assert lines == [
        "python||-m alembic upgrade head",
        "python||-m app.database.bootstrap_admin",
        "uvicorn||app.main:app --host 0.0.0.0 --port 8000 --workers 4",
    ]


def test_entrypoint_rejects_unknown_service_role(tmp_path: Path) -> None:
    """未知 SERVICE_ROLE 应报错并以退出码 2 终止。"""
    result, lines = _run_entrypoint(
        tmp_path,
        env_overrides={"SERVICE_ROLE": "invalid-role"},
    )
    assert result.returncode == 2
    assert "Unsupported SERVICE_ROLE: invalid-role" in result.stderr
    assert lines == []
