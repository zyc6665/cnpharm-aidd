# 通用 toolchain 镜像

承载原平台内置的 7 个轻量工具（配体/蛋白准备、RDKit 构象/性质、SDF 转换、Vina 对接），
平台进程不再执行任何工具。

## 当前已验证镜像（4090 私有仓）

- Tag：`10.202.2.228:30500/aidd/toolchain:1.1.0`
- Digest：`sha256:7feb18597b60aae8f74e352c5734f3d5ca6113a77ff93de1842939832de9cf0a`
- 旧版 `1.0.0` 已在 `1.1.0` 非 root（UID `1000:1000`）冒烟与页面联调通过后从 4090 registry 移除。

## 构建与推送（本地构建后上传，不在 K8s/CI 现场构建）

```bash
bash deploy/model-images/k8s/toolchain/build.sh \
  -t 10.202.2.228:30500/aidd/toolchain:1.1.0
docker push 10.202.2.228:30500/aidd/toolchain:1.1.0
```

> **已知构建基线差异（重要）**
>
> 当前 `Dockerfile` 里的 `pip install pdbfixer==1.9` 在 PyPI 不存在（PyPI 仅提供 `1.12.0`）。
> 4090 上实际运行的 `1.1.0` 镜像基于原有 conda `/opt/toolchain-env` 基线（含
> `pdbfixer==1.9.0`、`openmm==8.1.1`、`obabel`、`/usr/local/bin/vina`（`AutoDock Vina 1.2.7`）
> 与 `setuptools<81`）薄层叠加 `backend/app`、`toolchain_handlers.py`、`runner` 与
> `entrypoint.sh` 构建，并将以下 3 个包入口替换为不引入 DB/API 依赖的轻量 `__init__.py` 存根：
>
> - `backend/app/execution/__init__.py`
> - `backend/app/schemas/__init__.py`
> - `backend/app/tools/__init__.py`
>
> 在 4090 或其他有 Docker 的主机完成离线全量重建验证前，请勿直接用当前 `Dockerfile`
> 的 `pip install pdbfixer==1.9` 行从零重编替代基线；后续如需从零复现，请先将
> `Dockerfile` 切换为 conda 基线并完成完整构建 + UID `1000:1000` 冒烟。
> 另外，4090 Docker insecure registry 仅放行 `127.0.0.0/8`，在 4090 本机 `docker push` /
> `pull` 时使用 `127.0.0.1:30500/aidd/toolchain:...`，外部与后端配置仍引用
> `10.202.2.228:30500/aidd/toolchain@sha256:...`。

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
   `published`。库里若已有旧 digest 的 published 版本，镜像缺失/未验证时播种会把该
   toolchain 工具降为 `draft` + 私有（不再保留公开的旧 digest），同时打印 `WARNING`
   日志说明工具 slug 与原因，等新镜像验证后再发布。**必须在所有跑后端/播种的进程与副本
   中一致注入这两个环境变量**，避免部分进程缺变量造成反复降级/发布打架。
2. **旧内置工具无条件下架**：旧执行器已从后端删除，`builtin-*` 行即使保留也无法执行；
   播种不再等待替代镜像就绪，避免“公开目录可选、提交必 422”。镜像未就绪期间宁可
   暂时没有该轻工具。播种只下架当前版本仍是旧 builtin 执行器的行；管理员已切到
   `k8s_job`/`ssh` 等同名工具不会被误伤。
3. **Vina 评分语义变更为交付变更**：`vina-docking` 产物只有 `ranking`（CSV/JSON），
   生成任务不再由 Worker 现场重跑 vina/obabel 补算；`molecule_scoring` 只读取 SDF 中
   已有的 `vina_score` / `vina_affinity` 属性。没有该属性时 `vina_score` 为空，Top N
   回退按 QED/SA 排序。需要按对接分数排序时，请把对接任务产出的 ranking 分数按稳定
   候选标识回填（后续 Issue 跟进）。
4. **Vina 输入不能直传原始 PDB**：`protein` 槽声明了必需角色 `receptor_pdbqt`；
   标准直传只能物化一个原始文件（`structure_file`），无法满足该角色，因此上传阶段
   会直接拒绝并提示先走蛋白制备（`protein-preparation`）。不要用 `.pdb`/PDB 直传
   Vina 任务，也不要给标准提交额外塞未声明的 `input_bindings` 别名——后端会过滤
   未声明槽位，runner 也不会再把额外别名映射给 handler；若绑定里没有任何声明槽位，
   提交阶段直接返回 `422`，不会静默生成缺少输入的任务。
5. **历史 run 使用固化版本**：工作流节点按 run 创建时写入的 `tool_version_id` 执行；
   该版本后来被标记 deprecated/inactive 不影响已存在 run 的继续调度，但新提交仍严格
   校验当前版本可用性。
6. **回滚范围**：迁移 `20261215_01` 的 `downgrade()` 会恢复该迁移下架的
   `builtin-vina-docking`，并同时从 `deprecated_builtin_tool_backup` 恢复播种期
   下架的其余旧行，随后丢弃该备份表，避免下一次回滚再次套用最早快照。**数据库回滚仅在
   与代码同步回滚到 #428 之前时持久有效**：若不回滚代码直接重启，播种会按「当前版本
   仍是 retired builtin」再次将旧行置回 `deprecated`；若需在当前代码版本临时保活旧行，
   必须显式设置 `AIDD_LEGACY_BUILTIN_RETIRE=false`（默认 `true`）。完整回滚不能只还原
   代码而跳过数据库回滚，也不能只回滚数据库而遗漏代码回退。

## 目录

| 路径 | 作用 |
|---|---|
| `Dockerfile` | python:3.11-slim + openbabel/vina/meeko/rdkit/pdbfixer |
| `build.sh` | 临时上下文构建，避免打包整个仓库 |
| `entrypoint.sh` | 直接执行 runner |
| `runner/main.py` | 输入下载、分派、结果组装与上传 |
| `vendor/toolchain_handlers.py` | 7 个 handler 的稳定副本 |
