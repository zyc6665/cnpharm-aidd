"""扩展计算模型（LDDM / GNINA / PocketXMol）的平台播种定义。

与 ``toolchain_tool_definitions.py`` 一致，以静态 Python 数据随后端镜像发布，
由 ``platform_tool_seeding.py`` 在启动期幂等落库为 ``published``，避免新环境或
重建库时仍需手工导入 ToolPackage。契约与
``example/{lddm,gnina,pocketxmol}/tool-package/tool.yaml`` 保持同步。
"""

from __future__ import annotations

import copy
from typing import Any

# 与 backend/alembic/versions/20261031_09_model_packages.py 等现存种子保持一致的内网镜像仓库。
REGISTRY = "10.202.2.228:30500"
_PLACEHOLDER_REGISTRY = "registry.example"


def _rewrite_registry(image: str, *, registry: str = REGISTRY) -> str:
    """将离线参考模板中的占位域名 registry.example 替换为内网镜像仓库地址。"""
    if image.startswith(f"{_PLACEHOLDER_REGISTRY}/"):
        return f"{registry}/{image[len(_PLACEHOLDER_REGISTRY) + 1:]}"
    return image


def _build_extended_model(
    manifest: dict[str, Any],
    *,
    changelog: str,
    timeout_minutes: int,
    gpu_memory_mb: int,
    memory_gb: int,
    cpu: int = 4,
    registry: str = REGISTRY,
) -> dict[str, Any]:
    resolved_manifest = copy.deepcopy(manifest)
    meta = resolved_manifest["metadata"]

    # 统一改写 primary 与各 variant 的镜像地址，确保 config.image / primary / variants 三处一致。
    for variant in resolved_manifest.get("variants") or []:
        if isinstance(variant, dict) and isinstance(variant.get("image"), str):
            variant["image"] = _rewrite_registry(variant["image"], registry=registry)

    image = resolved_manifest["variants"][0]["image"]
    primary = (
        resolved_manifest.get("runtime", {})
        .get("artifacts", {})
        .get("primary")
    )
    if isinstance(primary, dict) and isinstance(primary.get("image"), str):
        primary["image"] = image

    return {
        "slug": meta["slug"],
        "name": meta["name"],
        "description": meta["description"],
        "version": meta["version"],
        "changelog": changelog,
        "category": "model",
        "provider": "platform",
        "gpu_required": True,
        "gpu_memory_mb": gpu_memory_mb,
        "timeout_sec": timeout_minutes * 60,
        "config": {
            "type": "k8s_job",
            "image": image,
            "timeout_sec": timeout_minutes * 60,
            "gpu_required": True,
            "gpu_memory_required_mb": gpu_memory_mb,
            "parameters_schema": copy.deepcopy(resolved_manifest["parameters_schema"]),
            "runtime": {},
            "resource_profile": {
                "tier": "gpu",
                "cpu": cpu,
                "memory_gb": memory_gb,
                "gpu_required": True,
                "gpu_memory_gb": gpu_memory_mb // 1024,
                "timeout_minutes": timeout_minutes,
                "parallelism": 1,
            },
            "tool_package_manifest": resolved_manifest,
        },
    }


_LDDM_MANIFEST: dict[str, Any] = {
  "api_version": "aidd.platform/tool-package",
  "kind": "ToolPackage",
  "metadata": {
    "slug": "lddm-pocket-ligand-generation",
    "name": "LDDM 口袋条件分子生成",
    "version": "1.0.2",
    "description": "基于 LPDI-EPFL LDDM 的统一 3D 口袋条件分子生成模型，支持 De novo 生成、片段生长、片段连接、口袋对接与局部对接。"
  },
  "artifacts": {
    "inputs": [
      {
        "name": "protein_pdb",
        "title": "蛋白结构",
        "type": "protein_structure@1",
        "required": True,
        "role_preferences": [
          "prepared_pdb",
          "structure_file"
        ]
      },
      {
        "name": "pocket",
        "title": "结合口袋",
        "type": "binding_pocket@1",
        "required": False
      },
      {
        "name": "fragment_sdf",
        "title": "片段或配体结构（片段生长 / 片段连接 / 对接模式必填）",
        "type": "ligand_structure@1",
        "required": False,
        "role_preferences": [
          "structure_file",
          "structure_3d_sdf"
        ]
      },
      {
        "name": "ref_ligand",
        "title": "参考配体（可选，未传时由口袋中心自动生成）",
        "type": "ligand_structure@1",
        "required": False,
        "role_preferences": [
          "structure_file",
          "structure_3d_sdf"
        ]
      }
    ],
    "outputs": [
      {
        "name": "molecules",
        "type": "molecule_table@1",
        "cardinality": "one",
        "required": True
      },
      {
        "name": "ligands",
        "type": "ligand_structure@1",
        "cardinality": "one",
        "required": True
      },
      {
        "name": "report",
        "type": "run_report@1",
        "cardinality": "one",
        "required": False
      }
    ]
  },
  "parameters_schema": {
    "type": "object",
    "properties": {
      "generation_mode": {
        "type": "string",
        "enum": [
          "denovo",
          "fragment",
          "linking",
          "dock"
        ],
        "default": "denovo",
        "title": "生成模式",
        "description": "denovo：从头分子生成；fragment：固定一个或多个片段生长；linking：同一条 SDF 记录内恰好两个不连通片段，模型在两者之间生成连接子；dock：口袋内全配体或局部对接。"
      },
      "device": {
        "type": "string",
        "enum": [
          "auto",
          "gpu",
          "cpu"
        ],
        "default": "auto",
        "title": "计算设备",
        "description": "默认 auto：有 GPU 时用 cuda:0，否则退回 CPU。"
      },
      "n_samples": {
        "type": "integer",
        "minimum": 1,
        "maximum": 500,
        "default": 10,
        "title": "生成数量",
        "description": "本次希望生成的分子总数。"
      },
      "batch_size": {
        "type": "integer",
        "minimum": 1,
        "maximum": 64,
        "default": 10,
        "title": "并行批大小",
        "description": "单次前向并行采样的分子数；显存紧张时可调小。"
      },
      "n_steps": {
        "type": "integer",
        "minimum": 10,
        "maximum": 1000,
        "default": 100,
        "title": "采样步数",
        "description": "ODE 积分步数，越高通常几何质量更好但耗时略增。"
      },
      "sampler": {
        "type": "string",
        "enum": [
          "ForwardEuler",
          "HeunSampler"
        ],
        "default": "ForwardEuler",
        "title": "积分采样器",
        "description": "ODE 积分器（ForwardEuler 更快，HeunSampler 精度更高）。"
      },
      "sampling_noise": {
        "type": "number",
        "minimum": 0.0,
        "maximum": 50.0,
        "default": 5.0,
        "title": "采样噪声尺度",
        "description": "坐标采样过程注入随机噪声尺度。"
      },
      "molecule_size": {
        "type": "string",
        "default": "",
        "title": "目标分子大小",
        "description": "留空则按口袋尺寸直方图自适应采样；也可填固定原子数（如 25）或 uniform_15_30。"
      },
      "atoms_to_dock": {
        "type": "string",
        "default": "",
        "title": "局部对接原子索引",
        "description": "仅 dock 模式生效；留空则全配体对接，填写逗号或空格分隔的 0 基原子索引可做局部/共价对接。"
      },
      "seed": {
        "type": "integer",
        "minimum": 0,
        "default": 2020,
        "title": "随机种子"
      },
      "center_x": {
        "type": "number",
        "title": "口袋中心 X"
      },
      "center_y": {
        "type": "number",
        "title": "口袋中心 Y"
      },
      "center_z": {
        "type": "number",
        "title": "口袋中心 Z"
      }
    },
    "additionalProperties": False
  },
  "adapter": {
    "input": [
      {
        "input": "protein_pdb",
        "method": "mount_protein_structure_pdb"
      },
      {
        "input": "pocket",
        "method": "mount_binding_pocket_primary_pdb_and_metadata"
      },
      {
        "input": "fragment_sdf",
        "method": "mount_ligand_structure_sdf"
      },
      {
        "input": "ref_ligand",
        "method": "mount_reference_ligand_sdf"
      }
    ],
    "output": [
      {
        "output": "molecules",
        "method": "collect_generated_molecule_table",
        "validator_profile": "molecule_table_v1_core"
      },
      {
        "output": "ligands",
        "method": "collect_combined_ligand_sdf",
        "validator_profile": "ligand_structure_v1_core"
      },
      {
        "output": "report",
        "method": "collect_adapter_report_json",
        "validator_profile": "run_report_v1_core"
      }
    ]
  },
  "exposure": {
    "agent": True,
    "workflow": True,
    "direct_run": True
  },
  "runtime": {
    "python": "3.11",
    "cuda": "12.4",
    "executor_support": [
      "k8s_job"
    ],
    "selection_policy": "prefer container image by immutable digest; checkpoint lddm.ckpt bundled in image",
    "artifacts": {
      "primary": {
        "kind": "container",
        "image": "registry.example/aidd/compute-lddm:1.0.2",
        "image_digest": "sha256:0ae09214d11704dd097ced85e0269484420032cb8fc0ed42ac45b0ba8d8bdb16",
        "includes": [
          "python",
          "cuda_runtime",
          "dependencies",
          "runtime_wrapper",
          "weights"
        ]
      },
      "fallback": {
        "kind": "conda_pack",
        "uri": "artifacts://model-envs/lddm-pocket-ligand-generation/1.0.1/conda-env.tar.gz",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "includes": [
          "python",
          "dependencies"
        ]
      }
    },
    "cache_policy": {
      "key_fields": [
        "metadata.slug",
        "metadata.version",
        "runtime.artifacts.selected.digest_or_sha256"
      ],
      "mutable_host_paths_forbidden": True
    }
  },
  "variants": [
    {
      "name": "nvidia-cuda",
      "accelerator": "nvidia_cuda",
      "executor_types": [
        "container"
      ],
      "image": "registry.example/aidd/compute-lddm@sha256:0ae09214d11704dd097ced85e0269484420032cb8fc0ed42ac45b0ba8d8bdb16",
      "entrypoint": [
        "/usr/bin/tini",
        "--",
        "/opt/aidd/platform_adaptor/entrypoint.sh"
      ],
      "resources": {
        "cpu": 4,
        "memory_mb": 16384,
        "gpu_memory_mb": 16384,
        "devices": [
          "nvidia.com/gpu"
        ],
        "driver": ">=535"
      },
      "validation_status": "unvalidated",
      "hardware_validated": False
    }
  ]
}

_GNINA_MANIFEST: dict[str, Any] = {
  "api_version": "aidd.platform/tool-package",
  "kind": "ToolPackage",
  "metadata": {
    "slug": "gnina-docking",
    "name": "GNINA 分子对接与重打分",
    "version": "1.0.0",
    "description": "基于 GNINA 1.3（CNN 打分）的分子对接、模板约束对接、局部优化与原位重打分，支持显式盒子、模板配体自动开盒与口袋中心三种定位方式。"
  },
  "artifacts": {
    "inputs": [
      {
        "name": "protein_pdb",
        "title": "蛋白结构",
        "type": "protein_structure@1",
        "required": True,
        "role_preferences": [
          "prepared_pdb",
          "structure_file"
        ]
      },
      {
        "name": "binding_pocket",
        "title": "结合口袋（可选，未给显式中心与模板配体时用于开盒）",
        "type": "binding_pocket@1",
        "required": False
      },
      {
        "name": "ligand_sdf",
        "title": "待对接配体（SDF，可多条记录）",
        "type": "ligand_structure@1",
        "required": False,
        "role_preferences": [
          "structure_file",
          "structure_3d_sdf"
        ]
      },
      {
        "name": "ligand_smiles",
        "title": "待对接配体表（CSV，含 SMILES 列；与 ligand_sdf 二选一）",
        "type": "molecule_table@1",
        "required": False,
        "role_preferences": [
          "table_file"
        ]
      },
      {
        "name": "template_ligand",
        "title": "模板配体（模板对接必填；常规对接时用于自动开盒）",
        "type": "ligand_structure@1",
        "required": False,
        "role_preferences": [
          "structure_file",
          "structure_3d_sdf"
        ]
      }
    ],
    "outputs": [
      {
        "name": "docking_results",
        "type": "molecule_table@1",
        "cardinality": "one",
        "required": True
      },
      {
        "name": "docked_poses",
        "type": "ligand_structure@1",
        "cardinality": "one",
        "required": True
      },
      {
        "name": "report",
        "type": "run_report@1",
        "cardinality": "one",
        "required": False
      }
    ]
  },
  "parameters_schema": {
    "type": "object",
    "properties": {
      "mode": {
        "type": "string",
        "enum": [
          "dock",
          "template_dock",
          "minimize",
          "score_only"
        ],
        "default": "dock",
        "title": "运行模式",
        "description": "dock：常规全局对接/筛选；template_dock：按模板母核生成受限初始构象后 --minimize 并按母核 RMSD 过滤；minimize：对输入构象做局部优化；score_only：原位重打分（不移动配体）。"
      },
      "cnn_scoring": {
        "type": "string",
        "enum": [
          "rescore",
          "refinement",
          "all",
          "none"
        ],
        "default": "rescore",
        "title": "CNN 打分方式",
        "description": "rescore 仅对最终构象重打分（最快）；refinement 在优化过程中使用 CNN；all 全程使用；none 关闭 CNN 只用经验打分函数。"
      },
      "exhaustiveness": {
        "type": "integer",
        "minimum": 1,
        "maximum": 128,
        "default": 8,
        "title": "搜索彻底程度",
        "description": "越大采样越充分、耗时线性增长；大规模筛选建议 4~8。"
      },
      "n_poses": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 9,
        "title": "输出构象数",
        "description": "每个配体保留的构象数（GNINA --num_modes）。"
      },
      "box_size": {
        "type": "number",
        "minimum": 10.0,
        "maximum": 40.0,
        "default": 22.0,
        "title": "盒子边长（Å）",
        "description": "显式中心与口袋中心开盒时三轴使用同一边长；模板配体自动开盒时由 --autobox_add 决定外扩量。"
      },
      "autobox_add": {
        "type": "number",
        "minimum": 0.0,
        "maximum": 20.0,
        "default": 4.0,
        "title": "自动开盒外扩（Å）",
        "description": "以模板配体为参照时，盒子在配体外接盒基础上向各方向外扩的距离。"
      },
      "max_core_rmsd": {
        "type": "number",
        "minimum": 0.1,
        "maximum": 10.0,
        "default": 2.0,
        "title": "母核 RMSD 上限（Å）",
        "description": "仅 template_dock 生效；超过该值的构象视为丢失模板结合模式而被过滤。"
      },
      "pharmacophore_filter": {
        "type": "boolean",
        "default": False,
        "description": "Filter docked poses by matches to a 3D reference ligand (template_ligand)."
      },
      "pharmacophore_tolerance": {
        "type": "number",
        "minimum": 0.5,
        "maximum": 4.0,
        "default": 1.8,
        "description": "Maximum same-family feature distance in angstroms."
      },
      "pharmacophore_min_match_ratio": {
        "type": "number",
        "minimum": 0.0,
        "maximum": 1.0,
        "default": 0.5,
        "description": "Minimum fraction of reference features matched by a pose when filtering."
      },
      "template_mode": {
        "type": "string",
        "enum": [
          "mcs",
          "shape"
        ],
        "default": "mcs",
        "title": "模板约束方式",
        "description": "mcs：按模板与配体的最大公共子结构约束；shape：按模板形状对齐，不做母核 RMSD 过滤。"
      },
      "core_smarts": {
        "type": "string",
        "default": "",
        "title": "母核 SMARTS",
        "description": "留空时由模板与配体自动求 MCS；显式给出可避免大配体上 MCS 计算过慢。"
      },
      "template_num_confs": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 10,
        "title": "模板构象数",
        "description": "仅 template_dock 生效；每个配体生成的受限初始构象数量，最终取母核 RMSD 与打分最优者。"
      },
      "seed": {
        "type": "integer",
        "minimum": 0,
        "default": 42,
        "title": "随机种子"
      },
      "device": {
        "type": "string",
        "enum": [
          "auto",
          "gpu",
          "cpu"
        ],
        "default": "auto",
        "title": "计算设备",
        "description": "默认 auto：检测到 NVIDIA GPU 时用 GPU，否则自动加 --no_gpu 走 CPU（海光 K100 DCU 无 CUDA 后端，按 CPU 运行）。"
      },
      "output_poses": {
        "type": "string",
        "enum": [
          "best",
          "all"
        ],
        "default": "best",
        "title": "输出构象策略",
        "description": "best：每个配体仅导出择优后的 Top-1 构象；all：保留通过过滤的全部候选构象（最多 n_poses 个）。"
      },
      "center_x": {
        "type": "number",
        "title": "盒子中心 X",
        "description": "与 center_y / center_z 同时给出时优先于模板配体与口袋中心。"
      },
      "center_y": {
        "type": "number",
        "title": "盒子中心 Y"
      },
      "center_z": {
        "type": "number",
        "title": "盒子中心 Z"
      }
    },
    "required": [
      "mode"
    ],
    "additionalProperties": False
  },
  "adapter": {
    "input": [
      {
        "input": "protein_pdb",
        "method": "mount_protein_structure_pdb"
      },
      {
        "input": "binding_pocket",
        "method": "mount_binding_pocket_primary_pdb_and_metadata"
      },
      {
        "input": "ligand_sdf",
        "method": "mount_ligand_structure_sdf"
      },
      {
        "input": "ligand_smiles",
        "method": "mount_molecule_table_csv"
      },
      {
        "input": "template_ligand",
        "method": "mount_reference_ligand_sdf"
      }
    ],
    "output": [
      {
        "output": "docking_results",
        "method": "collect_generated_molecule_table",
        "validator_profile": "molecule_table_v1_core"
      },
      {
        "output": "docked_poses",
        "method": "collect_combined_ligand_sdf",
        "validator_profile": "ligand_structure_v1_core"
      },
      {
        "output": "report",
        "method": "collect_adapter_report_json",
        "validator_profile": "run_report_v1_core"
      }
    ]
  },
  "exposure": {
    "agent": True,
    "workflow": True,
    "direct_run": True
  },
  "runtime": {
    "python": "3.11",
    "cuda": "12.4",
    "executor_support": [
      "k8s_job"
    ],
    "selection_policy": "prefer container image by immutable digest; gnina binary and dependencies bundled in image, no runtime download",
    "artifacts": {
      "primary": {
        "kind": "container",
        "image": "registry.example/aidd/compute-gnina:1.0.0",
        "image_digest": "sha256:3b1c0d9e7a54f2680c9d1b4e6a8f2d5c7e9b1a3d5f708192a4c6e8b0d2f4a6c8",
        "includes": [
          "python",
          "gnina_binary",
          "dependencies",
          "runtime_wrapper"
        ]
      },
      "fallback": {
        "kind": "conda_pack",
        "uri": "artifacts://model-envs/gnina-docking/1.0.0/conda-env.tar.gz",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "includes": [
          "python",
          "dependencies"
        ]
      }
    },
    "cache_policy": {
      "key_fields": [
        "metadata.slug",
        "metadata.version",
        "runtime.artifacts.selected.digest_or_sha256"
      ],
      "mutable_host_paths_forbidden": True
    }
  },
  "variants": [
    {
      "name": "nvidia-cuda",
      "accelerator": "nvidia_cuda",
      "executor_types": [
        "container"
      ],
      "image": "registry.example/aidd/compute-gnina@sha256:3b1c0d9e7a54f2680c9d1b4e6a8f2d5c7e9b1a3d5f708192a4c6e8b0d2f4a6c8",
      "entrypoint": [
        "/usr/bin/tini",
        "--",
        "/opt/aidd/platform_adaptor/entrypoint.sh"
      ],
      "resources": {
        "cpu": 4,
        "memory_mb": 8192,
        "gpu_memory_mb": 4096,
        "devices": [
          "nvidia.com/gpu"
        ],
        "driver": ">=535"
      },
      "validation_status": "unvalidated",
      "hardware_validated": False
    },
    {
      "name": "haiguang-dcu",
      "accelerator": "haiguang_dcu",
      "executor_types": [
        "container"
      ],
      "image": "registry.example/aidd/compute-gnina@sha256:3b1c0d9e7a54f2680c9d1b4e6a8f2d5c7e9b1a3d5f708192a4c6e8b0d2f4a6c8",
      "entrypoint": [
        "/usr/bin/tini",
        "--",
        "/opt/aidd/platform_adaptor/entrypoint.sh"
      ],
      "resources": {
        "cpu": 8,
        "memory_mb": 16384
      },
      "validation_status": "adapted_pending_hardware_validation",
      "hardware_validated": False
    }
  ]
}

_POCKETXMOL_SMALLMOL_MANIFEST: dict[str, Any] = {'api_version': 'aidd.platform/tool-package',
 'kind': 'ToolPackage',
 'metadata': {'slug': 'pocketxmol-pocket-ligand-generation',
              'name': 'PocketXMol 小分子口袋设计',
              'version': '1.0.0',
              'description': '基于 PocketXMol（Cell 2026）的 3D 原子相互作用统一生成模型，支持口袋内从头药物设计、片段生长、片段连接、分子优化与分子对接。'},
 'artifacts': {'inputs': [{'name': 'protein_pdb',
                           'title': '蛋白结构',
                           'type': 'protein_structure@1',
                           'required': True,
                           'role_preferences': ['prepared_pdb', 'structure_file']},
                          {'name': 'pocket', 'title': '结合口袋', 'type': 'binding_pocket@1', 'required': False},
                          {'name': 'fragment_sdf',
                           'title': '片段或配体结构（片段生长 / 片段连接 / 优化 / 对接模式必填）',
                           'type': 'ligand_structure@1',
                           'required': False,
                           'role_preferences': ['structure_file', 'structure_3d_sdf']},
                          {'name': 'ref_ligand',
                           'title': '参考配体（可选；未传时由口袋/输入配体/口袋中心自动确定）',
                           'type': 'ligand_structure@1',
                           'required': False,
                           'role_preferences': ['structure_file', 'structure_3d_sdf']}],
               'outputs': [{'name': 'molecules',
                            'type': 'molecule_table@1',
                            'cardinality': 'one',
                            'required': True},
                           {'name': 'ligands',
                            'type': 'ligand_structure@1',
                            'cardinality': 'one',
                            'required': True},
                           {'name': 'report',
                            'type': 'run_report@1',
                            'cardinality': 'one',
                            'required': False}]},
 'parameters_schema': {'type': 'object',
                       'properties': {'generation_mode': {'type': 'string',
                                                          'enum': ['denovo',
                                                                   'fragment',
                                                                   'linking',
                                                                   'optimize',
                                                                   'dock'],
                                                          'default': 'denovo',
                                                          'title': '生成模式',
                                                          'description': 'denovo：口袋内从头分子生成（可选 ar 自回归细化 / '
                                                                         'simple '
                                                                         '单次生成）；fragment：固定片段生长（maskfill + '
                                                                         'variable_mol_size）；linking：在显式分组或至少两个不连通片段之间生成连接子；optimize：全分子（part1_atom_groups '
                                                                         '留空，task=sbdd）或局部（提供 '
                                                                         'part1_atom_groups，task=maskfill）优化；dock：口袋内分子对接。'},
                                      'model_variant': {'type': 'string',
                                                        'enum': ['pxm_use', 'pxm'],
                                                        'default': 'pxm_use',
                                                        'title': '模型权重变体',
                                                        'description': 'pxm_use（默认，推理推荐）或 pxm（通用训练权重），对应 '
                                                                       'data/trained_models/<variant>/checkpoints/pocketxmol.ckpt。'},
                                      'device': {'type': 'string',
                                                 'enum': ['auto', 'gpu', 'cpu'],
                                                 'default': 'auto',
                                                 'title': '计算设备',
                                                 'description': 'auto：有 GPU 时用 cuda:0，否则退回 CPU；gpu 强制 '
                                                                'cuda:0；cpu 走 CPU。'},
                                      'n_samples': {'type': 'integer',
                                                    'minimum': 1,
                                                    'maximum': 500,
                                                    'default': 10,
                                                    'title': '生成数量',
                                                    'description': '本次生成总数（映射 sample.num_mols）。'},
                                      'batch_size': {'type': 'integer',
                                                     'minimum': 1,
                                                     'maximum': 100,
                                                     'default': 10,
                                                     'title': '并行批大小',
                                                     'description': '单批并行采样数（映射 sample.batch_size / '
                                                                    '--batch_size），运行时自动取 min(batch_size, '
                                                                    'n_samples)。'},
                                      'num_steps': {'type': 'integer',
                                                    'minimum': 10,
                                                    'maximum': 500,
                                                    'default': 100,
                                                    'title': '采样步数',
                                                    'description': '映射 noise.num_steps（10~500）。optimize '
                                                                   '模式上游示例推荐 50 步：参数未显式传入时默认 '
                                                                   '50，显式传入则按传入值忠实执行。'},
                                      'init_step': {'type': 'number',
                                                    'minimum': 0.05,
                                                    'maximum': 1.0,
                                                    'default': 1.0,
                                                    'title': '初始噪声强度',
                                                    'description': '映射 noise.init_step（0.05~1.0）。1.0 '
                                                                   '从纯噪声起步；optimize 模式推荐 '
                                                                   '0.5（越小越接近输入结构），未显式传入时默认 '
                                                                   '0.5，显式传入则按传入值忠实执行。'},
                                      'seed': {'type': 'integer',
                                               'minimum': 0,
                                               'default': 2024,
                                               'title': '随机种子',
                                               'description': '映射 sample.seed 与 CLI --seed。'},
                                      'pocket_radius': {'type': 'number',
                                                        'minimum': 5.0,
                                                        'maximum': 30.0,
                                                        'default': 15.0,
                                                        'title': '口袋提取半径（Å）',
                                                        'description': '映射 data.pocket_args.radius（5~30）。'},
                                      'pocket_criterion': {'type': 'string',
                                                           'enum': ['center_of_mass', 'min'],
                                                           'default': 'center_of_mass',
                                                           'title': '口袋距离判据',
                                                           'description': '映射 '
                                                                          'data.pocket_args.criterion：center_of_mass（残基质心）或 '
                                                                          'min（最近原子）。'},
                                      'center_x': {'type': 'number',
                                                   'title': '口袋中心 X',
                                                   'description': '可选；与 center_y/center_z 同时给出时映射 '
                                                                  'data.pocket_args.pocket_coord 与 '
                                                                  'transforms.featurizer_pocket.center。'},
                                      'center_y': {'type': 'number',
                                                   'title': '口袋中心 Y',
                                                   'description': '与 center_x/center_z 同时给出。'},
                                      'center_z': {'type': 'number',
                                                   'title': '口袋中心 Z',
                                                   'description': '与 center_x/center_y 同时给出。'},
                                      'use_mol_as_pocket_center': {'type': 'boolean',
                                                                   'default': False,
                                                                   'title': '以输入配体质心为中心',
                                                                   'description': '映射 '
                                                                                  'transforms.featurizer.mol_as_pocket_center。'},
                                      'sbdd_strategy': {'type': 'string',
                                                        'enum': ['ar', 'simple'],
                                                        'default': 'ar',
                                                        'title': 'SBDD 生成策略',
                                                        'description': '仅 denovo 生效：ar = '
                                                                       '自回归细化（task.transform.name=ar + '
                                                                       'noise.name=maskfill + '
                                                                       'ar_config，开销更高）；simple = '
                                                                       '单次生成（task.transform.name=sbdd + '
                                                                       'noise.name=sbdd）。'},
                                      'ar_r': {'type': 'integer',
                                               'minimum': 1,
                                               'maximum': 10,
                                               'default': 3,
                                               'title': 'AR 细化半径',
                                               'description': '映射 noise.ar_config.r（仅 denovo+ar，1~10）。'},
                                      'ar_threshold_node': {'type': 'number',
                                                            'minimum': 0.5,
                                                            'maximum': 1.0,
                                                            'default': 0.98,
                                                            'title': 'AR 原子类型收敛阈值',
                                                            'description': '映射 '
                                                                           'noise.ar_config.threshold_node（仅 '
                                                                           'denovo+ar）。'},
                                      'ar_threshold_pos': {'type': 'number',
                                                           'minimum': 0.5,
                                                           'maximum': 1.0,
                                                           'default': 0.91,
                                                           'title': 'AR 坐标收敛阈值',
                                                           'description': '映射 '
                                                                          'noise.ar_config.threshold_pos（仅 '
                                                                          'denovo+ar）。'},
                                      'ar_threshold_bond': {'type': 'number',
                                                            'minimum': 0.5,
                                                            'maximum': 1.0,
                                                            'default': 0.98,
                                                            'title': 'AR 键类型收敛阈值',
                                                            'description': '映射 '
                                                                           'noise.ar_config.threshold_bond（仅 '
                                                                           'denovo+ar）。'},
                                      'ar_max_step': {'type': 'integer',
                                                      'minimum': 1,
                                                      'maximum': 30,
                                                      'default': 10,
                                                      'title': 'AR 最大细化轮数',
                                                      'description': '映射 noise.ar_config.max_ar_step（仅 '
                                                                     'denovo+ar，1~30）。'},
                                      'mol_size_strategy': {'type': 'string',
                                                            'enum': ['mol_atoms_based', 'pocket_atoms_based'],
                                                            'default': 'mol_atoms_based',
                                                            'title': '分子尺寸策略',
                                                            'description': '映射 '
                                                                           'transforms.variable_mol_size.num_atoms_distri.strategy。'},
                                      'mol_size_mean': {'type': 'number',
                                                        'minimum': 5.0,
                                                        'maximum': 120.0,
                                                        'default': 28.0,
                                                        'title': '目标原子数均值',
                                                        'description': '映射 num_atoms_distri.mean.bias。'},
                                      'mol_size_mean_coef': {'type': 'number',
                                                             'minimum': 0.0,
                                                             'maximum': 2.0,
                                                             'default': 0.0,
                                                             'title': '目标原子数均值系数',
                                                             'description': '映射 num_atoms_distri.mean.coef。'},
                                      'mol_size_std': {'type': 'number',
                                                       'minimum': 0.0,
                                                       'maximum': 30.0,
                                                       'default': 2.0,
                                                       'title': '目标原子数标准差',
                                                       'description': '映射 num_atoms_distri.std.bias（std.coef '
                                                                      '固定为 0.0）。'},
                                      'mol_size_min': {'type': 'integer',
                                                       'minimum': 2,
                                                       'maximum': 100,
                                                       'default': 5,
                                                       'title': '最少原子数',
                                                       'description': '映射 num_atoms_distri.min。'},
                                      'part1_pert': {'type': 'string',
                                                     'enum': ['fixed', 'free', 'small'],
                                                     'default': 'fixed',
                                                     'title': '片段扰动模式',
                                                     'description': 'fragment/linking/optimize(partial) 映射 '
                                                                    'task.transform.settings.part1_pert；denovo+ar '
                                                                    '上游仅支持 small/free，默认按 small 执行（fixed '
                                                                    '不支持）；denovo+simple 与 dock 忽略。'},
                                      'part1_from_prior': {'type': 'boolean',
                                                           'default': False,
                                                           'title': '片段从先验分布初始化',
                                                           'description': '仅 part1_pert=free 生效，映射 '
                                                                          'noise.prior.part1.from_prior（true '
                                                                          '从未知位姿先验采样，false 从输入坐标起步）。'},
                                      'part1_level_min': {'type': 'number',
                                                          'minimum': 0.0,
                                                          'maximum': 1.0,
                                                          'default': 0.0,
                                                          'title': '片段信息水平下限',
                                                          'description': '映射 noise.level.part1.min（0~1）。默认 '
                                                                         '0.0 '
                                                                         '表示采用模式官方默认：denovo+ar=0.6、part1_pert=small=0.8、其余=0.0；填 '
                                                                         '>0 的值则显式覆盖。'},
                                      'part1_atom_groups': {'type': 'string',
                                                            'default': '',
                                                            'title': '已知片段原子分组',
                                                            'description': '如 `0-6;23-37`（分号分组；组内支持逗号/空格与 '
                                                                           '`a-b` 区间），映射 '
                                                                           'preset_partition.grouped_node_p1 '
                                                                           '并写入 '
                                                                           'variable_mol_size.not_remove。留空时 '
                                                                           'fragment/linking 自动按输入 SDF '
                                                                           '连通分量提取；linking 要求连通分量数或显式分组数 >= '
                                                                           '2；optimize 留空走全分子优化、填写则走局部优化。'},
                                      'anchor_atom_groups': {'type': 'string',
                                                             'default': '',
                                                             'title': '连接锚点原子分组',
                                                             'description': '如 `6;23`，映射 '
                                                                            'preset_partition.grouped_anchor_p1 '
                                                                            '并设置 '
                                                                            'settings.known_anchor={all:1}；留空则 '
                                                                            'known_anchor={none:1}。'},
                                      'ligand_smiles': {'type': 'string',
                                                        'default': '',
                                                        'title': '对接配体 SMILES',
                                                        'description': '仅 dock 可选：直接用 SMILES 作为 '
                                                                       'data.input_ligand，与 fragment_sdf '
                                                                       '二选一。SMILES 输入建议同时提供口袋/参考配体或口袋中心。'},
                                      'dock_noise_mode': {'type': 'string',
                                                          'enum': ['free', 'flexible'],
                                                          'default': 'free',
                                                          'title': '对接噪声模式',
                                                          'description': '仅 dock '
                                                                         '生效：free=高斯位置噪声（settings.free=1），flexible=柔性噪声（settings.flexible=1）。'},
                                      'fixed_atoms': {'type': 'string',
                                                      'default': '',
                                                      'title': '对接固定原子',
                                                      'description': '仅 dock 生效：0 基原子索引（如 `0,1` 或 `0-3`），映射 '
                                                                     'task.transform.fix_some.atom 与 '
                                                                     'noise.pre_process=fix_some。'},
                                      'atom_space_constraints': {'type': 'string',
                                                                 'default': '',
                                                                 'title': '对接空间约束',
                                                                 'description': '仅 dock 生效：JSON 数组如 '
                                                                                '`[{"atom":0,"coord":[x,y,z],"radius":2.0}]`，映射 '
                                                                                'noise.post_process={name:know_some, '
                                                                                'atom_space:[...]}；coord '
                                                                                '可省略表示沿用输入配体坐标。'},
                                      'save_traj_prob': {'type': 'number',
                                                         'minimum': 0.0,
                                                         'maximum': 1.0,
                                                         'default': 0.0,
                                                         'title': '轨迹保存比例',
                                                         'description': '映射 sample.save_traj_prob（0 不保存，1 '
                                                                        '保存全部轨迹到 artifacts/trajectories）。'},
                                      'run_tuned_ranker': {'type': 'boolean',
                                                           'default': False,
                                                           'title': '运行 tuned ranker 重打分',
                                                           'description': '采样完成后运行 '
                                                                          'scripts/believe_use_pdb.py（configs/sample/confidence/tuned_cfd.yml），将 '
                                                                          'tuned_cfd 列合并进 molecules 表与 '
                                                                          'report。'}},
                       'additionalProperties': False},
 'adapter': {'input': [{'input': 'protein_pdb', 'method': 'mount_protein_structure_pdb'},
                       {'input': 'pocket', 'method': 'mount_binding_pocket_primary_pdb_and_metadata'},
                       {'input': 'fragment_sdf', 'method': 'mount_ligand_structure_sdf'},
                       {'input': 'ref_ligand', 'method': 'mount_reference_ligand_sdf'}],
             'output': [{'output': 'molecules',
                         'method': 'collect_generated_molecule_table',
                         'validator_profile': 'molecule_table_v1_core'},
                        {'output': 'ligands',
                         'method': 'collect_combined_ligand_sdf',
                         'validator_profile': 'ligand_structure_v1_core'},
                        {'output': 'report',
                         'method': 'collect_adapter_report_json',
                         'validator_profile': 'run_report_v1_core'}]},
 'exposure': {'agent': True, 'workflow': True, 'direct_run': True},
 'runtime': {'python': '3.11',
             'cuda': '12.4',
             'executor_support': ['k8s_job'],
             'selection_policy': 'prefer container image by immutable digest; pocketxmol code, weights '
                                 '(pxm/pxm_use/tuned_ranker) and data/ccd bundled in image',
             'artifacts': {'primary': {'kind': 'container',
                                       'image': 'registry.example/aidd/compute-pocketxmol:1.0.0',
                                       'image_digest': 'sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730',
                                       'includes': ['python',
                                                    'cuda_runtime',
                                                    'dependencies',
                                                    'runtime_wrapper',
                                                    'weights']},
                           'fallback': {'kind': 'conda_pack',
                                        'uri': 'artifacts://model-envs/pocketxmol-pocket-ligand-generation/1.0.0/conda-env.tar.gz',
                                        'sha256': '0000000000000000000000000000000000000000000000000000000000000000',
                                        'includes': ['python', 'dependencies']}},
             'cache_policy': {'key_fields': ['metadata.slug',
                                             'metadata.version',
                                             'runtime.artifacts.selected.digest_or_sha256'],
                              'mutable_host_paths_forbidden': True}},
 'variants': [{'name': 'nvidia-cuda',
               'accelerator': 'nvidia_cuda',
               'executor_types': ['container'],
               'image': 'registry.example/aidd/compute-pocketxmol@sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730',
               'entrypoint': ['/usr/bin/tini', '--', '/opt/aidd/platform_adaptor/entrypoint.sh'],
               'resources': {'cpu': 4,
                             'memory_mb': 16384,
                             'gpu_memory_mb': 16384,
                             'devices': ['nvidia.com/gpu'],
                             'driver': '>=535'},
               'validation_status': 'unvalidated',
               'hardware_validated': False}]}

_POCKETXMOL_PEPTIDE_MANIFEST: dict[str, Any] = {'api_version': 'aidd.platform/tool-package',
 'kind': 'ToolPackage',
 'metadata': {'slug': 'pocketxmol-peptide-design',
              'name': 'PocketXMol 多肽口袋设计',
              'version': '1.0.0',
              'description': '基于 PocketXMol（Cell 2026）的多肽设计模型，支持线性/环肽从头设计、反折叠、骨架柔性反折叠、侧链堆积、多肽优化、约束设计与多肽对接。'},
 'artifacts': {'inputs': [{'name': 'protein_pdb',
                           'title': '蛋白结构',
                           'type': 'protein_structure@1',
                           'required': True,
                           'role_preferences': ['prepared_pdb', 'structure_file']},
                          {'name': 'pocket', 'title': '结合口袋', 'type': 'binding_pocket@1', 'required': False},
                          {'name': 'peptide_pdb',
                           'title': '多肽结构（反折叠 / 侧链堆积 / 优化 / 约束设计 / 对接使用）',
                           'type': 'ligand_structure@1',
                           'required': False,
                           'role_preferences': ['structure_file']},
                          {'name': 'ref_ligand',
                           'title': '参考配体（可选，用于口袋提取）',
                           'type': 'ligand_structure@1',
                           'required': False,
                           'role_preferences': ['structure_file', 'structure_3d_sdf']}],
               'outputs': [{'name': 'peptides',
                            'type': 'molecule_table@1',
                            'cardinality': 'one',
                            'required': True},
                           {'name': 'ligands',
                            'type': 'ligand_structure@1',
                            'cardinality': 'one',
                            'required': True},
                           {'name': 'report',
                            'type': 'run_report@1',
                            'cardinality': 'one',
                            'required': False}]},
 'parameters_schema': {'type': 'object',
                       'properties': {'peptide_mode': {'type': 'string',
                                                       'enum': ['pep_denovo',
                                                                'pep_cyclic_denovo',
                                                                'pep_invfold',
                                                                'pep_invfold_bbflex',
                                                                'pep_sc_pack',
                                                                'pep_opt',
                                                                'pep_constrained',
                                                                'pep_dock'],
                                                       'default': 'pep_denovo',
                                                       'title': '多肽设计模式',
                                                       'description': 'pep_denovo：线性多肽从头设计（input_ligand=peplen_<peptide_length>，full）；pep_cyclic_denovo：环肽从头设计（cycpeplen_<N>，full）；pep_invfold：给定骨架的反折叠（mode=sc）；pep_invfold_bbflex：带骨架柔性的反折叠（mode=full，官方 '
                                                                      'bb 信息水平 '
                                                                      '0.95）；pep_sc_pack：侧链堆积（mode=packing，给定骨架+序列，不使用 '
                                                                      'variable_sc_size）；pep_opt：多肽优化（mode=full，官方 '
                                                                      'init_step=0.3/num_steps=30，参数显式传入值优先）；pep_constrained：带 '
                                                                      'fix_pos/fix_type '
                                                                      '约束的肽设计；pep_dock：多肽对接（peptide_sequence '
                                                                      '或 peptide_pdb，task=dock）。'},
                                      'model_variant': {'type': 'string',
                                                        'enum': ['pxm_use', 'pxm'],
                                                        'default': 'pxm_use',
                                                        'title': '模型权重变体',
                                                        'description': 'pxm_use（默认，推理推荐）或 pxm（通用训练权重），对应 '
                                                                       'data/trained_models/<variant>/checkpoints/pocketxmol.ckpt。'},
                                      'device': {'type': 'string',
                                                 'enum': ['auto', 'gpu', 'cpu'],
                                                 'default': 'auto',
                                                 'title': '计算设备',
                                                 'description': 'auto：有 GPU 时用 cuda:0，否则退回 CPU；gpu 强制 '
                                                                'cuda:0；cpu 走 CPU。'},
                                      'n_samples': {'type': 'integer',
                                                    'minimum': 1,
                                                    'maximum': 500,
                                                    'default': 10,
                                                    'title': '生成数量',
                                                    'description': '本次生成总数（映射 sample.num_mols）。'},
                                      'batch_size': {'type': 'integer',
                                                     'minimum': 1,
                                                     'maximum': 100,
                                                     'default': 10,
                                                     'title': '并行批大小',
                                                     'description': '单批并行采样数（映射 sample.batch_size / '
                                                                    '--batch_size），运行时自动取 min(batch_size, '
                                                                    'n_samples)。'},
                                      'peptide_length': {'type': 'integer',
                                                         'minimum': 3,
                                                         'maximum': 30,
                                                         'default': 10,
                                                         'title': '多肽长度（残基数）',
                                                         'description': 'pep_denovo / pep_cyclic_denovo 映射 '
                                                                        'data.input_ligand=peplen_<N> / '
                                                                        'cycpeplen_<N>。输入 peptide_pdb '
                                                                        '的模式由适配器以 PDB 实际残基数为准（记录 '
                                                                        'effective_peptide_length 供 '
                                                                        'sdf2pdb_robust --len_pep 使用）。'},
                                      'peptide_sequence': {'type': 'string',
                                                           'default': '',
                                                           'title': '多肽序列',
                                                           'description': '仅 pep_dock 可选：单字母氨基酸序列（如 '
                                                                          '`DTVDFFEVFL`），映射 '
                                                                          'data.input_ligand=pepseq_<SEQ>；与 '
                                                                          'peptide_pdb 二选一，优先使用 '
                                                                          'peptide_sequence。'},
                                      'num_steps': {'type': 'integer',
                                                    'minimum': 10,
                                                    'maximum': 500,
                                                    'default': 100,
                                                    'title': '采样步数',
                                                    'description': '映射 noise.num_steps（10~500）。pep_opt '
                                                                   '上游示例推荐 30 步：未显式传入时默认 30，显式传入则按传入值忠实执行。'},
                                      'init_step': {'type': 'number',
                                                    'minimum': 0.05,
                                                    'maximum': 1.0,
                                                    'default': 1.0,
                                                    'title': '初始噪声强度',
                                                    'description': '映射 noise.init_step（0.05~1.0）。1.0 '
                                                                   '从纯噪声起步；pep_opt 推荐 0.2~0.4（上游示例 '
                                                                   '0.3，越小越接近输入多肽），未显式传入时 pep_opt 默认 '
                                                                   '0.3，显式传入则按传入值忠实执行。'},
                                      'seed': {'type': 'integer',
                                               'minimum': 0,
                                               'default': 2024,
                                               'title': '随机种子',
                                               'description': '映射 sample.seed 与 CLI --seed。'},
                                      'pocket_radius': {'type': 'number',
                                                        'minimum': 5.0,
                                                        'maximum': 30.0,
                                                        'default': 20.0,
                                                        'title': '口袋提取半径（Å）',
                                                        'description': '映射 data.pocket_args.radius（5~30）。'},
                                      'pocket_criterion': {'type': 'string',
                                                           'enum': ['center_of_mass', 'min'],
                                                           'default': 'center_of_mass',
                                                           'title': '口袋距离判据',
                                                           'description': '映射 '
                                                                          'data.pocket_args.criterion：center_of_mass '
                                                                          '或 min。'},
                                      'center_x': {'type': 'number',
                                                   'title': '口袋中心 X',
                                                   'description': '可选；与 center_y/center_z 同时给出时映射 '
                                                                  'data.pocket_args.pocket_coord 与 '
                                                                  'transforms.featurizer_pocket.center。'},
                                      'center_y': {'type': 'number',
                                                   'title': '口袋中心 Y',
                                                   'description': '与 center_x/center_z 同时给出。'},
                                      'center_z': {'type': 'number',
                                                   'title': '口袋中心 Z',
                                                   'description': '与 center_x/center_y 同时给出。'},
                                      'use_mol_as_pocket_center': {'type': 'boolean',
                                                                   'default': False,
                                                                   'title': '以输入配体质心为中心',
                                                                   'description': '映射 '
                                                                                  'transforms.featurizer.mol_as_pocket_center。'},
                                      'sc_size_mean': {'type': 'number',
                                                       'minimum': 1.0,
                                                       'maximum': 20.0,
                                                       'default': 8.0,
                                                       'title': '侧链原子数均值系数',
                                                       'description': '映射 '
                                                                      'transforms.variable_sc_size.num_atoms_distri.mean（每残基侧链原子数期望）。'},
                                      'sc_size_std_coef': {'type': 'number',
                                                           'minimum': 0.0,
                                                           'maximum': 2.0,
                                                           'default': 0.3817,
                                                           'title': '侧链原子数标准差系数',
                                                           'description': '映射 '
                                                                          'transforms.variable_sc_size.num_atoms_distri.std.coef。'},
                                      'sc_size_std_bias': {'type': 'number',
                                                           'minimum': 0.0,
                                                           'maximum': 10.0,
                                                           'default': 1.8727,
                                                           'title': '侧链原子数标准差偏置',
                                                           'description': '映射 '
                                                                          'transforms.variable_sc_size.num_atoms_distri.std.bias。'},
                                      'bb_level_min': {'type': 'number',
                                                       'minimum': 0.0,
                                                       'maximum': 1.0,
                                                       'default': 0.0,
                                                       'title': '主链信息水平下限',
                                                       'description': '映射 noise.level.bb.min（0~1）。默认 0.0 '
                                                                      '表示采用模式官方默认：pep_invfold_bbflex=0.95、pep_opt=0.8、其余=0.0；填 '
                                                                      '>0 的值则显式覆盖。'},
                                      'sc_level_min': {'type': 'number',
                                                       'minimum': 0.0,
                                                       'maximum': 1.0,
                                                       'default': 0.0,
                                                       'title': '侧链信息水平下限',
                                                       'description': '映射 noise.level.sc.min（0~1）。默认 0.0 '
                                                                      '表示采用模式官方默认：pep_opt=0.2、其余=0.0；填 >0 '
                                                                      '的值则显式覆盖。'},
                                      'fix_pos_res_bb': {'type': 'string',
                                                         'default': '',
                                                         'title': '固定坐标的残基主链索引',
                                                         'description': '0 基残基索引列表（如 `0,1,8,9`）；pepdesign '
                                                                        '模式映射 '
                                                                        'task.transform.fix_pos.res_bb，pep_dock '
                                                                        '映射 fix_some.res_bb + '
                                                                        'noise.pre_process=fix_some。'},
                                      'fix_pos_res_sc': {'type': 'string',
                                                         'default': '',
                                                         'title': '固定坐标的残基侧链索引',
                                                         'description': '0 基残基索引列表（如 `0,1`）；映射 '
                                                                        'fix_pos.res_sc（pepdesign）或 '
                                                                        'fix_some.res_sc（pep_dock），并自动把对应侧链重原子加入 '
                                                                        'variable_sc_size.not_remove。'},
                                      'fix_pos_atoms': {'type': 'string',
                                                        'default': '',
                                                        'title': '固定坐标的原子索引',
                                                        'description': '0 基原子索引列表（如 `73-78`）；映射 '
                                                                       'fix_pos.atom（pepdesign）或 '
                                                                       'fix_some.atom（pep_dock），并加入 '
                                                                       'not_remove。'},
                                      'fix_type_res_bb': {'type': 'string',
                                                          'default': '',
                                                          'title': '固定类型的残基主链索引',
                                                          'description': '0 基残基索引列表；映射 '
                                                                         'task.transform.fix_type_only.res_bb（仅 '
                                                                         'pepdesign 类模式）。'},
                                      'fix_type_res_sc': {'type': 'string',
                                                          'default': '',
                                                          'title': '固定类型的残基侧链索引',
                                                          'description': '0 基残基索引列表；映射 '
                                                                         'fix_type_only.res_sc，并自动把对应侧链重原子加入 '
                                                                         'variable_sc_size.not_remove。'},
                                      'fix_type_atoms': {'type': 'string',
                                                         'default': '',
                                                         'title': '固定类型的原子索引',
                                                         'description': '0 基原子索引列表；映射 fix_type_only.atom，并加入 '
                                                                        'not_remove。'},
                                      'not_remove_atoms': {'type': 'string',
                                                           'default': '',
                                                           'title': '不删除的侧链原子索引',
                                                           'description': '可选覆盖 '
                                                                          'variable_sc_size.not_remove；留空时由适配器基于 '
                                                                          'peptide_pdb 自动解析 '
                                                                          'fix_pos_res_sc/fix_type_res_sc '
                                                                          '对应侧链重原子索引，并合并 '
                                                                          'fix_pos_atoms/fix_type_atoms。'},
                                      'dock_noise_mode': {'type': 'string',
                                                          'enum': ['free', 'flexible'],
                                                          'default': 'free',
                                                          'title': '对接噪声模式',
                                                          'description': '仅 pep_dock '
                                                                         '生效：free=高斯位置噪声，flexible=柔性噪声。'},
                                      'atom_space_constraints': {'type': 'string',
                                                                 'default': '',
                                                                 'title': '对接空间约束',
                                                                 'description': '仅 pep_dock 生效：JSON 数组如 '
                                                                                '`[{"atom":0,"coord":[x,y,z],"radius":2.0}]`，映射 '
                                                                                'noise.post_process={name:know_some, '
                                                                                'atom_space:[...]}。'},
                                      'enable_naa_robust_pdb': {'type': 'boolean',
                                                                'default': True,
                                                                'title': '自动修正非标准氨基酸 PDB',
                                                                'description': '产物存在 nonstd（非标准氨基酸）时自动调用 '
                                                                               'scripts/sdf2pdb_robust.py（data/ccd '
                                                                               '参考库）生成 PDB_robust 修正 PDB。'},
                                      'save_traj_prob': {'type': 'number',
                                                         'minimum': 0.0,
                                                         'maximum': 1.0,
                                                         'default': 0.0,
                                                         'title': '轨迹保存比例',
                                                         'description': '映射 sample.save_traj_prob（0 不保存，1 '
                                                                        '保存全部轨迹到 artifacts/trajectories）。'},
                                      'run_tuned_ranker': {'type': 'boolean',
                                                           'default': False,
                                                           'title': '运行 tuned ranker 重打分',
                                                           'description': '采样完成后运行 '
                                                                          'scripts/believe_use_pdb.py（configs/sample/confidence/tuned_cfd.yml），将 '
                                                                          'tuned_cfd 列合并进 peptides 表与 '
                                                                          'report。'}},
                       'additionalProperties': False},
 'adapter': {'input': [{'input': 'protein_pdb', 'method': 'mount_protein_structure_pdb'},
                       {'input': 'pocket', 'method': 'mount_binding_pocket_primary_pdb_and_metadata'},
                       {'input': 'peptide_pdb', 'method': 'mount_ligand_structure_sdf'},
                       {'input': 'ref_ligand', 'method': 'mount_reference_ligand_sdf'}],
             'output': [{'output': 'peptides',
                         'method': 'collect_generated_molecule_table',
                         'validator_profile': 'molecule_table_v1_core'},
                        {'output': 'ligands',
                         'method': 'collect_combined_ligand_sdf',
                         'validator_profile': 'ligand_structure_v1_core'},
                        {'output': 'report',
                         'method': 'collect_adapter_report_json',
                         'validator_profile': 'run_report_v1_core'}]},
 'exposure': {'agent': True, 'workflow': True, 'direct_run': True},
 'runtime': {'python': '3.11',
             'cuda': '12.4',
             'executor_support': ['k8s_job'],
             'selection_policy': 'prefer container image by immutable digest; pocketxmol code, weights '
                                 '(pxm/pxm_use/tuned_ranker) and data/ccd bundled in image',
             'artifacts': {'primary': {'kind': 'container',
                                       'image': 'registry.example/aidd/compute-pocketxmol:1.0.0',
                                       'image_digest': 'sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730',
                                       'includes': ['python',
                                                    'cuda_runtime',
                                                    'dependencies',
                                                    'runtime_wrapper',
                                                    'weights']},
                           'fallback': {'kind': 'conda_pack',
                                        'uri': 'artifacts://model-envs/pocketxmol-peptide-design/1.0.0/conda-env.tar.gz',
                                        'sha256': '0000000000000000000000000000000000000000000000000000000000000000',
                                        'includes': ['python', 'dependencies']}},
             'cache_policy': {'key_fields': ['metadata.slug',
                                             'metadata.version',
                                             'runtime.artifacts.selected.digest_or_sha256'],
                              'mutable_host_paths_forbidden': True}},
 'variants': [{'name': 'nvidia-cuda',
               'accelerator': 'nvidia_cuda',
               'executor_types': ['container'],
               'image': 'registry.example/aidd/compute-pocketxmol@sha256:7e348f0c13a4abfd98839481467a4242a4d1e91a1e7b67915317c74c738ba730',
               'entrypoint': ['/usr/bin/tini', '--', '/opt/aidd/platform_adaptor/entrypoint.sh'],
               'resources': {'cpu': 4,
                             'memory_mb': 16384,
                             'gpu_memory_mb': 16384,
                             'devices': ['nvidia.com/gpu'],
                             'driver': '>=535'},
               'validation_status': 'unvalidated',
               'hardware_validated': False}]}

EXTENDED_MODEL_TOOL_MODELS: list[dict[str, Any]] = [
    _build_extended_model(
        _LDDM_MANIFEST,
        changelog="LDDM 口袋条件分子生成 1.0.2（支持 denovo / fragment / linking / dock，内置启动播种）",
        timeout_minutes=720,
        gpu_memory_mb=16384,
        memory_gb=16,
    ),
    _build_extended_model(
        _GNINA_MANIFEST,
        changelog="GNINA 1.3 分子对接与重打分 1.0.0（支持 dock / template_dock / minimize / score_only，内置启动播种）",
        timeout_minutes=240,
        gpu_memory_mb=4096,
        memory_gb=8,
    ),
    _build_extended_model(
        _POCKETXMOL_SMALLMOL_MANIFEST,
        changelog="PocketXMol 小分子口袋设计 1.0.0（支持 denovo / fragment / linking / optimize / dock，内置启动播种）",
        timeout_minutes=720,
        gpu_memory_mb=16384,
        memory_gb=16,
    ),
    _build_extended_model(
        _POCKETXMOL_PEPTIDE_MANIFEST,
        changelog="PocketXMol 多肽口袋设计 1.0.0（支持 pep_denovo / pep_cyclic_denovo / pep_invfold / pep_invfold_bbflex / pep_sc_pack / pep_opt / pep_constrained / pep_dock，内置启动播种）",
        timeout_minutes=720,
        gpu_memory_mb=16384,
        memory_gb=16,
    ),
]
