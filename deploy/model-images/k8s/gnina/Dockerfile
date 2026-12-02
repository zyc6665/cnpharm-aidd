# GNINA 1.3.x 对接镜像（SCIMINER Kubernetes 模型运行时）
#
# 构建上下文（deploy/model-images/k8s/gnina/）需要包含：
#   - Dockerfile         本文件
#   - gnina_platform.py  平台适配入口（result.v2 契约）
#   - platform_adaptor/  平台运行时包装（entrypoint.sh，与 vina 镜像同一份）
#   - vendor/gnina-<version>.tar.gz
#                        GNINA 源码归档。由制品机从上游 release 拉到内网制品库后放入
#                        vendor/，本文件因此不携带任何外部下载地址；离线交付时随镜像
#                        一起构建，运行期不再联网。
#
# 构建示例（在能访问内网制品库 / 包镜像的构建机上）：
#   docker build -t registry.example/aidd/compute-gnina:1.0.0 .
#
# GPU 说明：GNINA 上游只提供 CUDA 后端。海光 K100 DCU（ROCm）无可用后端，
# 部署在该算力上的任务由适配器传 `--no_gpu` 走 CPU 打分；NVIDIA 节点可用
# `--build-arg USE_CUDA=1` 构建 CUDA 版。

ARG UBUNTU_VERSION=22.04
ARG GNINA_VERSION=1.3.2

# ---------------------------------------------------------------------------
# 阶段 1：编译 GNINA（构建机需能访问内网 apt 镜像；产物阶段不联网）
# ---------------------------------------------------------------------------
FROM ubuntu:${UBUNTU_VERSION} AS gnina-build

ARG GNINA_VERSION
ARG USE_CUDA=0

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential cmake pkg-config ca-certificates \
        libboost-all-dev libeigen3-dev libopenbabel-dev libjsoncpp-dev \
        zlib1g-dev libssl-dev \
    && rm -rf /var/lib/apt/lists/*

COPY vendor/gnina-${GNINA_VERSION}.tar.gz /tmp/gnina-src.tar.gz

RUN mkdir -p /src/gnina \
    && tar -xzf /tmp/gnina-src.tar.gz -C /src/gnina --strip-components=1 \
    && cmake -S /src/gnina -B /src/gnina/build \
        -DCMAKE_BUILD_TYPE=Release \
        -DUSE_CUDA=${USE_CUDA} \
        -DBUILD_SHARED_LIBS=OFF \
    && cmake --build /src/gnina/build --parallel "$(nproc)" \
    && install -Dm755 /src/gnina/build/gnina /opt/gnina/bin/gnina \
    && /opt/gnina/bin/gnina --version

# ---------------------------------------------------------------------------
# 阶段 2：运行时（与 vina 镜像同构：tini + platform_adaptor + python 入口）
# ---------------------------------------------------------------------------
FROM python:3.10-slim

ENV DEBIAN_FRONTEND=noninteractive

# GNINA 运行期共享库 + tini（PID 1 回收僵尸进程）
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates tini libgomp1 \
        libboost-program-options1.74.0 libboost-filesystem1.74.0 \
        libboost-serialization1.74.0 libboost-thread1.74.0 \
        libboost-iostreams1.74.0 libopenbabel7 libjsoncpp25 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=gnina-build /opt/gnina/bin/gnina /usr/local/bin/gnina

# RDKit（SDF/构象/母核 RMSD）+ Meeko（受体 PDBQT 制备）+ MinIO（制品上传）
# 包索引由构建机的 pip 配置指向内网镜像，不在文件里写死外部源。
RUN pip install --no-cache-dir \
        rdkit==2024.9.6 meeko==0.6.1 numpy==1.26.4 minio==7.2.10

COPY platform_adaptor /opt/aidd/platform_adaptor
COPY gnina_platform.py /opt/aidd/gnina/gnina_platform.py
COPY shared/template_docking.py /opt/aidd/shared/template_docking.py
RUN chmod +x /opt/aidd/platform_adaptor/*.sh /opt/aidd/gnina/gnina_platform.py

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PLATFORM_ADAPTOR_ROOT=/opt/aidd/platform_adaptor \
    DRP_MODEL_ENTRY=/opt/aidd/gnina/gnina_platform.py \
    MODEL_PYTHON=/usr/local/bin/python \
    PLATFORM_PYTHON=/usr/local/bin/python \
    GNINA_BIN=/usr/local/bin/gnina \
    PLATFORM_SHARED_DIR=/opt/aidd/shared

# 兼容存量 DB entrypoint（/opt/sciminer/...）：新镜像提供同名符号链接
RUN ln -sfn /opt/aidd /opt/sciminer \
    && gnina --version

ENTRYPOINT ["/usr/bin/tini", "--", "/opt/aidd/platform_adaptor/entrypoint.sh"]
