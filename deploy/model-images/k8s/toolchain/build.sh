#!/usr/bin/env bash
# 从临时上下文构建，避免把仓库其它内容打进镜像。
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${here}/../../../.." && pwd)"

context="$(mktemp -d)"
trap 'rm -rf -- "$context"' EXIT

mkdir -p "${context}/toolchain"
cp -R "${repo_root}/backend/app" "${context}/backend_app"
mkdir -p "${context}/backend"
mv "${context}/backend_app" "${context}/backend/app"
cp -R "${here}/runner" "${context}/toolchain/runner"
cp "${here}/entrypoint.sh" "${context}/toolchain/entrypoint.sh"
cp -R "${here}/vendor" "${context}/toolchain/vendor"
cp "${here}/Dockerfile" "${context}/Dockerfile"

docker build -f "${context}/Dockerfile" "$@" "${context}"
