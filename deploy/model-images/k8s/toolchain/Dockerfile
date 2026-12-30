# 通用 toolchain 镜像：承载原平台内置轻工具，平台进程不再执行任何工具。
# 构建（本地构建后 push 私有 registry，不在 K8s/CI 现场构建）：
#   bash deploy/model-images/k8s/toolchain/build.sh -t 10.202.2.228:30500/aidd/toolchain:1.1.0
# 注意：当前线上已验证的 1.1.0（sha256:7feb1859...）基于 conda /opt/toolchain-env 基线
# （pdbfixer==1.9.0、openmm==8.1.1、obabel、vina 1.2.7）构建；详见同目录 README.md。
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
# 注意：pdbfixer==1.9 在 PyPI 不存在（仅 1.12.0）；实际运行的 1.0.0/1.1.0 基线
# 通过 conda 在 /opt/toolchain-env 中安装 pdbfixer==1.9.0 与 openmm==8.1.1，
# 并依赖 setuptools<81 与 3 个轻量 __init__.py 存根（app/{execution,schemas,tools}）。
# 在有 Docker 的构建机完成离线全量重建验证前，此处暂不替换为未经实测的 FROM/conda 指令。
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
