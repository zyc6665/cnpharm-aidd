FROM pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential ca-certificates tini libgomp1 libgl1 libglib2.0-0 \
        libsm6 libxext6 libxrender1 \
    && rm -rf /var/lib/apt/lists/*

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ARG PYG_WHEEL_INDEX=https://data.pyg.org/whl/torch-2.6.0+cu124.html

# 基镜像自带 Python 3.11 + PyTorch 2.6.0 + CUDA 12.4。torch-scatter / torch-cluster
# 必须匹配 torch 2.6.0+cu124（PocketXMol 的 FeaturizePocket / 采样器直接依赖
# knn_graph 与 radius）；其余依赖按 PocketXMol 上游 environment.yml / setup.md 固定，
# numpy<2 与 rdkit 2023.9.x 对齐（与 LDDM 镜像同口径）。
RUN pip install --no-cache-dir --no-deps -f "${PYG_WHEEL_INDEX}" \
        torch-scatter==2.1.2+pt26cu124 \
        torch-cluster==1.6.3+pt26cu124 \
    && pip install --no-cache-dir -i "${PIP_INDEX_URL}" \
        "numpy==1.26.4" \
        "rdkit==2023.9.6" \
        "torch-geometric==2.7.0" \
        "pytorch-lightning==2.4.0" \
        "biopython==1.83" \
        "openbabel-wheel==3.1.1.11" \
        "peptidebuilder==1.1.0" \
        "easydict==1.9" \
        "pandas==2.2.3" \
        "scipy==1.13.0" \
        "scikit-learn==1.5.2" \
        "networkx==3.3" \
        "lmdb==1.5.1" \
        "tensorboard==2.20.0" \
        "pyyaml>=6.0.2" \
        "tqdm" \
        "setuptools<70" \
        "minio==7.2.10"

# 构建上下文中需包含：
#   - repo/（PocketXMol 源码，含 data/trained_models 3 份权重与 data/ccd 参考库；
#            排除 outputs_examples 与 model_weights.tar.gz）
#   - platform_adaptor/（来自 deploy/kubernetes/model-image-template/platform_adaptor）
#   - pocketxmol_platform.py、platform_run.sh
COPY repo /opt/aidd/pocketxmol
COPY platform_adaptor /opt/aidd/platform_adaptor
COPY pocketxmol_platform.py /opt/aidd/pocketxmol/pocketxmol_platform.py
COPY platform_run.sh /opt/aidd/pocketxmol/platform_run.sh

# PyTorch 2.6 默认 weights_only=True：上游 sample_use.py 已显式传 weights_only=False，
# 但 scripts/believe_use_pdb.py 的 tuned ranker checkpoint 加载漏了该参数，会在加载
# EasyDict 时抛 UnpicklingError。只补这一个兼容参数，不改模型/采样逻辑。
RUN /opt/conda/bin/python - <<'PY'
from pathlib import Path

path = Path("/opt/aidd/pocketxmol/scripts/believe_use_pdb.py")
source = path.read_text(encoding="utf-8")
old = "torch.load(config.model.checkpoint, map_location=args.device)"
new = "torch.load(config.model.checkpoint, map_location=args.device, weights_only=False)"
if old in source:
    path.write_text(source.replace(old, new, 1), encoding="utf-8")
elif new not in source:
    raise SystemExit("unexpected believe_use_pdb.py torch.load call")
PY

RUN chmod +x /opt/aidd/platform_adaptor/*.sh /opt/aidd/pocketxmol/platform_run.sh /opt/aidd/pocketxmol/pocketxmol_platform.py \
    && ln -sfn /opt/aidd /opt/sciminer

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    MODEL_PACKAGE_ROOT=/opt/aidd/pocketxmol \
    PLATFORM_ADAPTOR_ROOT=/opt/aidd/platform_adaptor \
    DRP_MODEL_ENTRY=/opt/aidd/pocketxmol/platform_run.sh \
    MODEL_PYTHON=/opt/conda/bin/python \
    PLATFORM_PYTHON=/opt/conda/bin/python \
    PLATFORM_POSTPROCESS_MODEL=pocketxmol \
    PLATFORM_LEGACY_REQUEST_BRIDGE=1

ENTRYPOINT ["/usr/bin/tini", "--", "/opt/aidd/platform_adaptor/entrypoint.sh"]
