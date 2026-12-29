#!/usr/bin/env python3
"""将本地已下载的 CCD SMILES 表（如 Components-smiles-stereo-oe.smi）压缩为离线索引。

纯本地离线转换脚本，不发起任何网络请求。

用法:
    python scripts/build_ccd_smiles_index.py \
        --input /path/to/Components-smiles-stereo-oe.smi \
        --output backend/app/protein_preparation/data/ccd_smiles.tsv.gz
"""

from __future__ import annotations

import argparse
import gzip
from pathlib import Path


def build_index(input_path: Path, output_path: Path) -> int:
    entries: dict[str, str] = {}
    with input_path.open("r", encoding="utf-8", errors="ignore") as fh:
        for raw in fh:
            parts = raw.split("\t")
            if len(parts) < 2:
                continue
            smiles = parts[0].strip()
            comp_id = parts[1].strip().upper()
            if not comp_id or not smiles or len(comp_id) > 8:
                continue
            entries.setdefault(comp_id, smiles)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(output_path, "wt", encoding="utf-8", newline="\n", compresslevel=9) as fh:
        for comp_id in sorted(entries):
            fh.write(f"{comp_id}\t{entries[comp_id]}\n")
    return len(entries)


def main() -> int:
    parser = argparse.ArgumentParser(description="生成精简离线 CCD SMILES 索引 (.tsv.gz)")
    parser.add_argument("--input", type=Path, required=True, help="本地 CCD .smi 文件路径")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("backend/app/protein_preparation/data/ccd_smiles.tsv.gz"),
        help="输出的 gzipped TSV 文件路径",
    )
    args = parser.parse_args()
    count = build_index(args.input, args.output)
    size_kb = args.output.stat().st_size / 1024
    print(f"已写入 {count:,} 条 CCD 配体 SMILES -> {args.output} ({size_kb:.1f} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
