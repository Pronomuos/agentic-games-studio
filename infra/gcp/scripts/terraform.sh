#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
TF_DIR="$CLOUD_TF_DIR"
IMAGE="${TERRAFORM_IMAGE:-hashicorp/terraform:1.11}"

run_local() {
  (cd "$TF_DIR" && terraform "$@")
}

run_docker() {
  docker run --rm \
    -w /tf \
    -v "${TF_DIR}:/tf" \
    -v "${HOME}/.config/gcloud:/root/.config/gcloud:ro" \
    -e GOOGLE_APPLICATION_CREDENTIALS="${GOOGLE_APPLICATION_CREDENTIALS:-}" \
    -e TF_IN_AUTOMATION=1 \
    "${IMAGE}" "$@"
}

if command -v terraform >/dev/null 2>&1; then
  run_local "$@"
elif command -v docker >/dev/null 2>&1; then
  run_docker "$@"
else
  echo "Install terraform or Docker to run GCP infra." >&2
  exit 1
fi
