#!/usr/bin/env bash
set -euo pipefail

TASK_ID="unknown"
INPUT_DIR=""
OUTPUT_DIR=""
PARAMS_JSON=""
WORK_DIR=""
DEVICE="auto"
MODEL_ROOT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --task-id)
      TASK_ID="${2:-unknown}"
      shift 2
      ;;
    --input-dir)
      INPUT_DIR="${2:-}"
      shift 2
      ;;
    --output-dir)
      OUTPUT_DIR="${2:-}"
      shift 2
      ;;
    --params-json)
      PARAMS_JSON="${2:-}"
      shift 2
      ;;
    --work-dir)
      WORK_DIR="${2:-}"
      shift 2
      ;;
    --device)
      DEVICE="${2:-auto}"
      shift 2
      ;;
    --model-root)
      MODEL_ROOT="${2:-/opt/aidd/pocketxmol}"
      shift 2
      ;;
    *)
      echo "[pocketxmol_platform_run] unknown argument: $1" >&2
      shift
      ;;
  esac
done

MODEL_ROOT="${MODEL_ROOT:-${MODEL_PACKAGE_ROOT:-/opt/aidd/pocketxmol}}"
MODEL_PYTHON="${MODEL_PYTHON:-/opt/conda/bin/python}"
PLATFORM_PYTHON="${PLATFORM_PYTHON:-${MODEL_PYTHON}}"
PLATFORM_ADAPTOR_ROOT="${PLATFORM_ADAPTOR_ROOT:-/opt/aidd/platform_adaptor}"

mkdir -p "${OUTPUT_DIR}/artifacts" "${WORK_DIR}"
START_TS="$(date +%s)"

on_err() {
  local rc=$?
  "${PLATFORM_PYTHON}" "${MODEL_ROOT}/pocketxmol_platform.py" fail \
    --output-dir "${OUTPUT_DIR}" \
    --message "PocketXMol execution failed (exit ${rc})" \
    --start-ts "${START_TS}" || true
  exit "${rc}"
}
trap 'on_err' ERR

RUN_ENV="${WORK_DIR}/pocketxmol_env.sh"
META_JSON="${WORK_DIR}/pocketxmol_metadata.json"

"${PLATFORM_PYTHON}" "${MODEL_ROOT}/pocketxmol_platform.py" prepare \
  --task-id "${TASK_ID}" \
  --input-dir "${INPUT_DIR}" \
  --output-dir "${OUTPUT_DIR}" \
  --params-json "${PARAMS_JSON}" \
  --work-dir "${WORK_DIR}" \
  --device "${DEVICE}" \
  --env-out "${RUN_ENV}" \
  --metadata-out "${META_JSON}" \
  --model-root "${MODEL_ROOT}"

# shellcheck disable=SC1090
source "${RUN_ENV}"

echo "[pocketxmol_platform_run] task_family=${PXM_TASK_FAMILY} mode=${PXM_MODE} variant=${PXM_MODEL_VARIANT}"
echo "[pocketxmol_platform_run] device=${PXM_RUNTIME_DEVICE} n_samples=${PXM_N_SAMPLES} batch_size=${PXM_BATCH_SIZE} num_steps=${PXM_NUM_STEPS} seed=${PXM_SEED}"
echo "[pocketxmol_platform_run] config_task=${PXM_CONFIG_TASK}"

cd "${MODEL_ROOT}"
export PYTHONPATH="${MODEL_ROOT}:${PYTHONPATH:-}"
mkdir -p "${PXM_OUTDIR}"

"${MODEL_PYTHON}" "${MODEL_ROOT}/scripts/sample_use.py" \
  --config_task "${PXM_CONFIG_TASK}" \
  --config_model "${PXM_CONFIG_MODEL}" \
  --outdir "${PXM_OUTDIR}" \
  --device "${PXM_RUNTIME_DEVICE}" \
  --batch_size "${PXM_BATCH_SIZE}" \
  --seed "${PXM_SEED}"

EXP_DIR="$("${PLATFORM_PYTHON}" - "${PXM_OUTDIR}" <<'PY'
import os
import sys

root = sys.argv[1]
entries = [
    os.path.join(root, name)
    for name in os.listdir(root)
    if os.path.isdir(os.path.join(root, name))
]
entries.sort(key=lambda path: os.path.getmtime(path))
print(entries[-1] if entries else "")
PY
)"
if [[ -z "${EXP_DIR}" ]]; then
  echo "[pocketxmol_platform_run] no experiment output directory found under ${PXM_OUTDIR}" >&2
  exit 1
fi
echo "[pocketxmol_platform_run] exp_dir=${EXP_DIR}"

EXTRA_FINALIZE_ARGS=(--exp-dir "${EXP_DIR}")

if [[ "${PXM_RUN_TUNED_RANKER:-false}" == "true" ]]; then
  echo "[pocketxmol_platform_run] running tuned ranker"
  "${MODEL_PYTHON}" "${MODEL_ROOT}/scripts/believe_use_pdb.py" \
    --exp_name "${EXP_DIR##*/}" \
    --result_root "${PXM_OUTDIR}" \
    --config "configs/sample/confidence/tuned_cfd.yml" \
    --device "${PXM_RUNTIME_DEVICE}"
  TUNED_CSV="${EXP_DIR}/ranking/tuned_cfd.csv"
  if [[ ! -f "${TUNED_CSV}" ]]; then
    echo "[pocketxmol_platform_run] tuned ranker did not produce ${TUNED_CSV}" >&2
    exit 1
  fi
  EXTRA_FINALIZE_ARGS+=(--tuned-csv "${TUNED_CSV}")
fi

if [[ "${PXM_TASK_FAMILY}" == "peptide" && "${PXM_ENABLE_NAA_ROBUST_PDB:-true}" == "true" ]]; then
  echo "[pocketxmol_platform_run] running sdf2pdb_robust.py len_pep=${PXM_PEPTIDE_LENGTH_EFFECTIVE}"
  "${MODEL_PYTHON}" "${MODEL_ROOT}/scripts/sdf2pdb_robust.py" \
    --gen_path "${EXP_DIR}" \
    --len_pep "${PXM_PEPTIDE_LENGTH_EFFECTIVE}"
  if [[ -d "${EXP_DIR}/PDB_robust" ]]; then
    EXTRA_FINALIZE_ARGS+=(--robust-dir "${EXP_DIR}/PDB_robust")
  fi
fi

"${PLATFORM_PYTHON}" "${MODEL_ROOT}/pocketxmol_platform.py" finalize \
  --task-id "${TASK_ID}" \
  --output-dir "${OUTPUT_DIR}" \
  --metadata-json "${META_JSON}" \
  "${EXTRA_FINALIZE_ARGS[@]}" \
  --start-ts "${START_TS}" \
  --model-root "${MODEL_ROOT}"

echo "[pocketxmol_platform_run] done"
