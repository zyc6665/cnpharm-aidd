# 通用 toolchain 镜像

承载原平台内置的 7 个轻量工具（配体/蛋白准备、RDKit 构象/性质、SDF 转换、Vina 对接），
平台进程不再执行任何工具。

## 构建与推送（本地构建后上传，不在 K8s/CI 现场构建）

```bash
bash deploy/model-images/k8s/toolchain/build.sh \
  -t 10.202.2.228:30500/aidd/toolchain:1.0.0
docker push 10.202.2.228:30500/aidd/toolchain:1.0.0
```

## 运行时协议

平台按标准 k8s_job 注入：

- `AIDD_TOOL_SLUG`
- `AIDD_INPUTS_JSON`（`name/uri/sha256/artifact_type/...`）
- `AIDD_INPUT_MANIFEST=/workspace/input/manifest.json`（含 `parameters`）
- `AIDD_EXECUTION_OUTPUT_PREFIX`
- 对象存储 `AIDD_OBJECT_STORAGE_{ENDPOINT,ACCESS_KEY,SECRET_KEY,BUCKET}`

runner 下载输入 → 按 slug 分派到 `toolchain_handlers.py` → 上传产物与
`result.json`（`aidd.platform/result.v2`）。

## 目录

| 路径 | 作用 |
|---|---|
| `Dockerfile` | python:3.11-slim + openbabel/vina/meeko/rdkit/pdbfixer |
| `build.sh` | 临时上下文构建，避免打包整个仓库 |
| `entrypoint.sh` | 直接执行 runner |
| `runner/main.py` | 输入下载、分派、结果组装与上传 |
| `vendor/toolchain_handlers.py` | 7 个 handler 的稳定副本 |
