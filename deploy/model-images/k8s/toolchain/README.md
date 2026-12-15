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
- `AIDD_INPUTS_JSON`（`name/role/uri/sha256/artifact_type/...`）；runner 按当前
  工具定义的输入槽 `role_preferences` / `required_roles` 选文件，例如 Vina 的
  `protein` 槽必须选 `receptor_pdbqt`，同槽位的 `prepared_pdb`、`metadata_json`
  不会抢占主文件；缺少必需角色会直接失败，不会把报告 JSON 或普通 PDB 交给 handler
- `AIDD_EXECUTION_OUTPUT_PREFIX`
- 对象存储 `AIDD_OBJECT_STORAGE_{ENDPOINT,ACCESS_KEY,SECRET_KEY,BUCKET}`

兼容回退（仅当 `AIDD_REQUEST_JSON` 缺字段或不存在时使用）：`AIDD_TOOL_SLUG`、
`AIDD_PARAMETERS_JSON`、`AIDD_INPUT_MANIFEST=/workspace/input/manifest.json`
（读取其中的 `parameters`）。

runner 下载输入 → 按 slug 分派到 `toolchain_handlers.py` → 上传产物与
`result.json`（`aidd.platform/result.v2`）。

## 升级顺序与交付变更（旧内置执行器下架配套）

1. **先发布镜像再放开工具**：必须用包含本轮 runner 修复的源码重新构建并推送镜像，
   再通过 `AIDD_TOOLCHAIN_IMAGE` + `AIDD_TOOLCHAIN_IMAGE_VERIFIED=true` 播种为
   `published`。库里若已有旧 digest 的 published 版本，镜像缺失时播种会保留旧版本，
   旧 runner 不含本轮输入槽修复——不要在这种情况下启用新工具。
2. **旧内置工具无条件下架**：旧执行器已从后端删除，`builtin-*` 行即使保留也无法执行；
   播种不再等待替代镜像就绪，避免“公开目录可选、提交必 422”。镜像未就绪期间宁可
   暂时没有该轻工具。
3. **Vina 评分语义变更为交付变更**：`vina-docking` 产物只有 `ranking`（CSV/JSON），
   生成任务不再由 Worker 现场重跑 vina/obabel 补算；`molecule_scoring` 只读取 SDF 中
   已有的 `vina_score` / `vina_affinity` 属性。没有该属性时 `vina_score` 为空，Top N
   回退按 QED/SA 排序。需要按对接分数排序时，请把对接任务产出的 ranking 分数按稳定
   候选标识回填（后续 Issue 跟进）。
4. **回滚范围**：迁移 `20261215_01` 的 `downgrade()` 会恢复该迁移下架的
   `builtin-vina-docking`，并同时从 `deprecated_builtin_tool_backup` 恢复播种期
   下架的其余旧行；完整回滚不能只还原代码而跳过这一步。

## 目录

| 路径 | 作用 |
|---|---|
| `Dockerfile` | python:3.11-slim + openbabel/vina/meeko/rdkit/pdbfixer |
| `build.sh` | 临时上下文构建，避免打包整个仓库 |
| `entrypoint.sh` | 直接执行 runner |
| `runner/main.py` | 输入下载、分派、结果组装与上传 |
| `vendor/toolchain_handlers.py` | 7 个 handler 的稳定副本 |
