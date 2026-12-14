# 通用 toolchain 镜像：承载原平台内置轻工具，平台进程不再执行任何工具。
# 构建（本地构建后 push 私有 registry，不在 K8s/CI 现场构建）：
#   bash deploy/model-images/k8s/toolchain/build.sh -t 10.202.2.228:30500/aidd/toolchain:1.0.0
FROM python:3.11-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/opt/aidd/backend:/opt/aidd/toolchain \
    AIDD_TOOLCHAIN_ROOT=/opt/aidd/toolchain

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates tini libgomp1 openbabel libopenbabel-dev \
    && rm -rf /var/lib/apt/lists/*

# 运行时依赖：只保留工具需要的包；版本钉死，避免与旧实现漂移。
RUN pip install --no-cache-dir \
        pydantic==2.9.2 \
        pyyaml==6.0.2 \
        numpy==1.26.4 \
        rdkit==2024.9.6 \
        minio==7.2.10 \
        vina==1.2.7 \
        meeko==0.6.1 \
        pdbfixer==1.9 \
        openmm==8.1.1

# 后端源码用于复用 chemistry/转换/契约模块；不包含任何 DB/API 运行依赖。
COPY backend/app /opt/aidd/backend/app
# 7 个 handler 的稳定副本（后端删除旧执行器后仍可构建）。
COPY toolchain/vendor/toolchain_handlers.py /opt/aidd/toolchain/toolchain_handlers.py
COPY toolchain/runner /opt/aidd/toolchain/runner
COPY toolchain/entrypoint.sh /opt/aidd/toolchain/entrypoint.sh

# drop ALL capabilities 后目录必须可读/可执行（#410 教训）
RUN chmod -R a+rX /opt/aidd \
    && chmod +x /opt/aidd/toolchain/entrypoint.sh

ENTRYPOINT ["/usr/bin/tini", "--", "/opt/aidd/toolchain/entrypoint.sh"]
