#!/bin/sh
set -eu

# 显式传入命令（如 docker-compose.prod.yml 的 command: celery ...）时原样透传，保持完全兼容。
if [ "$#" -gt 0 ]; then
    exec "$@"
fi

ROLE="${SERVICE_ROLE:-api}"

is_truthy() {
    case "${1:-}" in
        1|true|TRUE|True|yes|YES|Yes|on|ON) return 0 ;;
        *) return 1 ;;
    esac
}

case "${ROLE}" in
    api)
        if is_truthy "${AUTO_MIGRATE:-false}"; then
            python -m alembic upgrade head
        fi
        if [ -n "${BOOTSTRAP_ADMIN_USERNAME:-}" ] || [ -n "${BOOTSTRAP_ADMIN_PASSWORD:-}" ]; then
            python -m app.database.bootstrap_admin
        fi
        exec uvicorn app.main:app \
            --host "${UVICORN_HOST:-0.0.0.0}" \
            --port "${UVICORN_PORT:-8000}" \
            --workers "${UVICORN_WORKERS:-4}"
        ;;
    worker)
        export DB_POOL_MODE="${DB_POOL_MODE:-null}"
        exec celery -A app.worker.celery_app worker \
            --loglevel="${CELERY_LOGLEVEL:-info}" \
            --pool=threads \
            --concurrency="${CELERY_WORKER_CONCURRENCY:-4}" \
            --queues="${WORKER_LISTEN_QUEUES:-high_priority,gpu_queue,heavy_compute,cpu_queue,default,tool_tasks,maintenance,monitoring}"
        ;;
    beat)
        export DB_POOL_MODE="${DB_POOL_MODE:-null}"
        # 定时任务均为幂等巡检/对账/指标采集，默认落 /tmp 在容器重启重建 schedule 可接受；
        # 如需持久化可通过 CELERY_BEAT_SCHEDULE_FILE 覆盖到可写挂载路径。
        exec celery -A app.worker.celery_app beat \
            --loglevel="${CELERY_LOGLEVEL:-info}" \
            --schedule="${CELERY_BEAT_SCHEDULE_FILE:-/tmp/celerybeat-schedule}"
        ;;
    migrate)
        exec python -m alembic upgrade head
        ;;
    bootstrap-admin)
        exec python -m app.database.bootstrap_admin
        ;;
    *)
        echo "Unsupported SERVICE_ROLE: ${ROLE} (expected: api|worker|beat|migrate|bootstrap-admin)" >&2
        exit 2
        ;;
esac
