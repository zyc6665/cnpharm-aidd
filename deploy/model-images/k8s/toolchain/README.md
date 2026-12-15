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

- `AIDD_REQUEST_JSON`（执行器请求信封：`task.tool_slug`、`task.id`、`parameters`；
  runner 以它为工具标识与参数的唯一主来源）
- `AIDD_INPUTS_JSON`（`name/role/uri/sha256/artifact_type/...`）；同槽位的
  `metadata_json` 等元数据附件优先级低于主文件，不会覆盖 CSV/SDF/PDB
- `AIDD_EXECUTION_OUTPUT_PREFIX`
- 对象存储 `AIDD_OBJECT_STORAGE_{ENDPOINT,ACCESS_KEY,SECRET_KEY,BUCKET}`

兼容回退（仅当 `AIDD_REQUEST_JSON` 缺字段或不存在时使用）：`AIDD_TOOL_SLUG`、
`AIDD_PARAMETERS_JSON`、`AIDD_INPUT_MANIFEST=/workspace/input/manifest.json`
（读取其中的 `parameters`）。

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
