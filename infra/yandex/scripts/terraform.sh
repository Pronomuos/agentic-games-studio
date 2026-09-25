#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
TF_DIR="${YANDEX_ROOT}/terraform"
IMAGE="${TERRAFORM_IMAGE:-hashicorp/terraform:1.11}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker required, or run terraform from ${TF_DIR}"
  exit 1
fi

if [[ -z "${YC_TOKEN:-}" && -z "${YC_IAM_TOKEN:-}" ]]; then
  echo "Set YC_TOKEN (yc iam create-token)" >&2
  exit 1
fi

DOCKER_ARGS=(
  --rm
  -w /tf
  -v "${TF_DIR}:/tf"
  -e TF_IN_AUTOMATION=1
  -e YC_TOKEN
  -e YC_CLOUD_ID
  -e YC_FOLDER_ID
  -e YC_IAM_TOKEN
)

[[ "${TERRAFORM_DOCKER_TTY:-0}" == "1" ]] && DOCKER_ARGS+=(-it)

exec docker run "${DOCKER_ARGS[@]}" "${IMAGE}" "$@"
