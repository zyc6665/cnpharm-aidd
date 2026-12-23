# PocketXMol 模型计算镜像（`compute-pocketxmol`）

基于 PocketXMol（Cell 2026）封装的 K8s 计算镜像与平台适配入口，同时服务两个
ToolPackage：

- `pocketxmol-pocket-ligand-generation`（小分子口袋设计：`denovo / fragment / linking / optimize / dock`）
- `pocketxmol-peptide-design`（多肽口袋设计：平台契约当前仅开放 `pep_denovo` 从头多肽生成；底层适配器仍保留其余上游多肽模式以便后续按需放开）

## 镜像内容

- 基镜像：`pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime`（Python 3.11 + torch 2.6.0+cu124）
- 源码：上游 `PocketXMol-master` 全量代码（排除 `outputs_examples/` 与 `model_weights.tar.gz`）
- 权重（直接打进镜像，运行时零下载）：
  - `data/trained_models/pxm_use/checkpoints/pocketxmol.ckpt`（`model_variant=pxm_use`，默认）
  - `data/trained_models/pxm/checkpoints/pocketxmol.ckpt`（`model_variant=pxm`）
  - `data/trained_models/tuned_ranker/checkpoints/tuned_ranker.ckpt`（`run_tuned_ranker=true` 时使用）
  - `data/ccd/`（`sdf2pdb_robust.py` 非标准氨基酸修正参考库）
- 依赖：`torch-scatter==2.1.2+pt26cu124`、`torch-cluster==1.6.3+pt26cu124`、
  `rdkit==2023.9.6`、`torch-geometric==2.7.0`、`pytorch-lightning==2.4.0`、
  `openbabel-wheel==3.1.1.11`、`peptidebuilder==1.1.0`、`biopython==1.83`、
  `pandas==2.2.3`、`numpy==1.26.4`、`tensorboard==2.20.0`、`minio==7.2.10` 等。
- 平台入口：
  - `/opt/aidd/pocketxmol/pocketxmol_platform.py`（`prepare` / `finalize` / `fail`）
  - `/opt/aidd/pocketxmol/platform_run.sh`
  - 共享 `/opt/aidd/platform_adaptor/`（`entrypoint.sh` → `platform_run_v2.sh` →
    `request_to_legacy.py` → 模型入口 → `postprocess_result.py --model pocketxmol` → `object_storage.py`）

### 上游 PyTorch 2.6 兼容补丁

- `scripts/believe_use_pdb.py` 加载 tuned ranker checkpoint 时未传 `weights_only=False`，
  在 PyTorch 2.6 默认 `weights_only=True` 下会因 `easydict.EasyDict` 抛
  `UnpicklingError`。Dockerfile 构建时仅给该 `torch.load(...)` 补 `weights_only=False`
  （`scripts/sample_use.py` 上游已自带该参数），不改模型/采样逻辑。

## 构建与推送（4090）

构建上下文需组装为包含 `repo/`、`platform_adaptor/`、`pocketxmol_platform.py`、`platform_run.sh`、`Dockerfile` 的目录，再执行构建与推送：

```bash
BUILD_CTX=/data/zhouyc/kaiwu/BaseLine/pxm-build
UPSTREAM_REPO=/data/zhouyc/kaiwu/BaseLine/PocketXMol-master
AIDD_REPO=/path/to/cnpharm-aidd

rm -rf "$BUILD_CTX"
mkdir -p "$BUILD_CTX/repo" "$BUILD_CTX/platform_adaptor"

# 1. 复制上游源码与权重（排除示例输出与原始压缩包）
rsync -a --exclude='outputs_examples/' --exclude='model_weights.tar.gz' \
  "$UPSTREAM_REPO/" "$BUILD_CTX/repo/"

# 2. 复制共享平台适配器与 PocketXMol 入口文件
cp -a "$AIDD_REPO/deploy/model-images/k8s/platform_adaptor/." "$BUILD_CTX/platform_adaptor/"
cp -a "$AIDD_REPO/deploy/model-images/k8s/pocketxmol/Dockerfile" \
      "$AIDD_REPO/deploy/model-images/k8s/pocketxmol/pocketxmol_platform.py" \
      "$AIDD_REPO/deploy/model-images/k8s/pocketxmol/platform_run.sh" \
      "$BUILD_CTX/"

# 3. 构建、推送并获取不可变 digest
docker build --progress=plain -t 127.0.0.1:30500/aidd/compute-pocketxmol:1.0.0 "$BUILD_CTX"
docker push 127.0.0.1:30500/aidd/compute-pocketxmol:1.0.0
docker inspect --format='{{json .RepoDigests}}' 127.0.0.1:30500/aidd/compute-pocketxmol:1.0.0
```

当前 `1.0.0` 推送后的不可变 digest：

```
sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730
```

ToolPackage 源文件 `example/pocketxmol/{smallmol,peptide}/tool-package/tool.yaml`
与 `backend/app/services/extended_model_tool_definitions.py` 使用
`registry.example/aidd/compute-pocketxmol@sha256:7e348f...`，启动期播种会自动把
占位 registry 改写为内网仓库 `10.202.2.228:30500`。

## 平台冒烟

容器内可走完整平台链路（K8s 同构）：`AIDD_REQUEST_JSON` 提供标准请求 v2，
`/workspace/input/<slot>/<file>` 放输入文件，挂载 `/workspace/output` 与
`/workspace/work`，并配置对象存储环境变量。真实 GPU 冒烟时用
`--gpus '"device=7"'`（4090）并传入 `--device cuda:0`。

两个 ToolPackage 的参数到上游 YAML 的映射全部在
`pocketxmol_platform.py` 的 `_build_smallmol_config` / `_build_peptide_config`
中 1:1 落到 `configs/sample/...` 的真实字段：

- 小分子：
  - `denovo`：`task.name=sbdd`；`sbdd_strategy=ar` 映射
    `task.transform.name=ar` + `noise.name=maskfill` + `noise.ar_config`
    （`strategy=refine / r / threshold_* / max_ar_step / change_init_step=1`），
    `part1_pert` 对 ar 仅支持 `small/free`（默认 `small`）；`simple` 映射
    `task.transform.name=sbdd` + `noise.name=sbdd`。
  - `fragment / linking / optimize(partial)`：`task.name=maskfill`，
    `preset_partition.grouped_node_p1`（及可选 `grouped_anchor_p1`），
    `settings.part1_pert` / `known_anchor`，`transforms.variable_mol_size`
    （`strategy / mean / std / min` + `not_remove`），`noise.name=maskfill`。
    - `part1_atom_groups` 留空时对 `fragment/linking` 自动按输入 SDF 连通分量提取；
      `linking` 要求连通分量数或显式分组数 ≥ 2。
    - `part1_atom_groups` 留空时 `optimize` 走全分子优化（`task=sbdd` / `noise=sbdd`），
      填写时走局部优化（`maskfill`）。
  - `dock`：`task.name=dock`，`settings.free/flexible` 来自 `dock_noise_mode`；
    `fixed_atoms` → `fix_some.atom` + `noise.pre_process=fix_some`；
    `atom_space_constraints` → `noise.post_process={name:know_some, atom_space:[...]}`；
    配体来自 `fragment_sdf` 或 `ligand_smiles`（二选一）。
- 多肽：
  - `pep_denovo` / `pep_cyclic_denovo`：`data.input_ligand=peplen_<N>` /
    `cycpeplen_<N>`，`task.transform.settings.mode.full=1`。
  - `pep_invfold`：`mode.sc=1`；`pep_invfold_bbflex`：`mode.full=1` + 上游
    `bb/sc` 先验与官方 `bb_level_min=0.95`；`pep_sc_pack`：`mode.packing=1`
    （不使用 `variable_sc_size`）；`pep_opt`：`mode.full=1` + 上游 opt 先验与官方
    `bb_level_min=0.8 / sc_level_min=0.2`（未传 `num_steps/init_step` 时默认
    30 / 0.3，显式传入则按传入值执行）。
  - `pep_constrained`：必须提供 `fix_pos_*` / `fix_type_*` 至少一项，映射
    `task.transform.fix_pos` / `fix_type_only`。
  - `pep_dock`：`data.input_ligand=pepseq_<SEQ>` 或 `peptide_pdb` 路径，
    `task.name=dock`；`fix_pos_*` 映射 `fix_some`（`res_bb/res_sc/atom`）+
    `noise.pre_process=fix_some`；`atom_space_constraints` 映射 `know_some`。
  - `bb_level_min` / `sc_level_min` 的 `0.0` 表示采用各模式官方默认，填 >0 的值
    才显式覆盖（schema description 已写明），避免默认值把模式语义冲掉。
  - `not_remove_atoms` 留空时，适配器基于 `peptide_pdb` 自动解析
    `fix_pos_res_sc / fix_type_res_sc` 对应侧链重原子索引并合并
    `fix_pos_atoms / fix_type_atoms` 写入 `transforms.variable_sc_size.not_remove`。
- 通用：
  - `n_samples → sample.num_mols`；`batch_size → min(batch_size, n_samples)` 并同时
    传 `--batch_size`；`seed → sample.seed + --seed`；`save_traj_prob →
    sample.save_traj_prob`。
  - `num_steps / init_step` 默认 100 / 1.0；`optimize`（小分子）与 `pep_opt` 在未显式
    传入时分别回落到官方示例 50/0.5 与 30/0.3，显式传入值始终优先。
  - `run_tuned_ranker=true`：采样后运行 `scripts/believe_use_pdb.py`（`tuned_cfd.yml`），
    并把 `ranking/tuned_cfd.csv` 的 `tuned_cfd` 合并进最终分子表与 `report.json`。
  - 多肽 `enable_naa_robust_pdb=true`（默认）：运行 `scripts/sdf2pdb_robust.py`，
    `PDB_robust/*.pdb` 复制到 `artifacts/PDB_robust/` 并在 CSV 的
    `pdb_robust_filename` 列记录。

### 产物布局

- 小分子（`postprocess_result.py --model pocketxmol`）：
  - `artifacts/generated_molecules.csv`（`molecules`：`molecule_table@1`，RDKit 9 项描述符 + Murcko 骨架富化，保留 `filename/tag/cfd_*/tuned_cfd`）
  - `artifacts/generated_molecules.sdf`（`ligands`：`ligand_structure@1`）
  - `artifacts/report.json`（`report`：`run_report@1`）
- 多肽：
  - `artifacts/generated_peptides.csv`（`peptides`：`molecule_table@1`，保留原生
    `aaseq / smiles / tag / cfd_* / tuned_cfd`，追加 `pdb_filename` /
    `pdb_robust_filename`）
  - `artifacts/generated_peptides.sdf`（`ligands`：合并多肽 3D SDF）
  - `artifacts/peptides_pdb/*.pdb`、`artifacts/PDB_robust/*`、
    `artifacts/peptides_pdb.tar.gz`
  - `artifacts/report.json`（含 `pdb_files / pdb_robust_files /
    peptides_pdb_archive / tuned_ranked`）

## 4090 真机 GPU 冒烟结果（`--gpus '"device=7"'`）

冒烟统一 `n_samples=2, batch_size=2`：小分子 `num_steps=20`；多肽使用上游默认
`num_steps=100`（20 步时多肽重构质量不足会全部 `bad`）；每次走完整入口（输入准备 →
`request_to_legacy` → 采样 → tuned ranker / robust 修正 → `postprocess_result` →
`object_storage validate` → MinIO 上传），全部退出码 0：

| 用例 | 模式 | 结果摘要 |
|---|---|---|
| `smallmol_denovo_ar_tuned` | denovo + ar + `run_tuned_ranker=true` | `succ=2`，`molecule_count=2`，`tuned_ranked=true` |
| `smallmol_denovo_simple` | denovo + simple | `succ=2`，`molecule_count=2` |
| `smallmol_fragment` | fragment | `succ=1, bad=1`，`molecule_count=1` |
| `smallmol_linking` | linking（`part1_atom_groups="0-6;23-37"` + anchors） | `succ=2`，`molecule_count=2` |
| `smallmol_optimize` | optimize（全分子） | `succ=1, incomp=1`，`molecule_count=2` |
| `smallmol_optimize_partial` | optimize（局部） | `succ=2`，`molecule_count=2` |
| `smallmol_dock` | dock | `succ=2`，`molecule_count=2` |
| `peptide_pep_denovo` | pep_denovo（len 6） | `succ=2`，`peptide_count=2` |
| `peptide_pep_cyclic_denovo` | pep_cyclic_denovo（len 6） | `succ=2`，`peptide_count=2` |
| `peptide_pep_invfold` | pep_invfold（P73） | `succ=1, nonstd=1`，`sdf2pdb_robust` 产出 `PDB_robust/0-nonstd.pdb` |
| `peptide_pep_invfold_bbflex` | pep_invfold_bbflex | `succ=2` |
| `peptide_pep_sc_pack` | pep_sc_pack | `succ=2` |
| `peptide_pep_opt` | pep_opt | `succ=1, nonstd=1`，`PDB_robust` 产出 1 个修正 PDB |
| `peptide_pep_constrained` | pep_constrained（`fix_pos_res_bb=0,1,8,9; fix_pos_res_sc=0,1; fix_pos_atoms=73-78`） | `succ=1, nonstd=1`，`PDB_robust` 产出 1 个修正 PDB |
| `peptide_pep_dock` | pep_dock（`peptide_sequence=DTVDFFEVFL`） | `succ=2`，`peptide_count=2` |
