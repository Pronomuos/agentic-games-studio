# shellcheck shell=bash
# Shared deploy paths. Default cloud: GCP.
_yandex_script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export REPO_ROOT="$(cd "${_yandex_script_dir}/../.." && pwd)"
export FLUMEN_CLOUD_PROVIDER="${FLUMEN_CLOUD_PROVIDER:-gcp}"

case "$FLUMEN_CLOUD_PROVIDER" in
  gcp)
    export CLOUD_ROOT="${REPO_ROOT}/infra/gcp"
    export CLOUD_SSH_USER="${CLOUD_SSH_USER:-yauser}"
    ;;
  yandex)
    export CLOUD_ROOT="${REPO_ROOT}/infra/yandex"
    export CLOUD_SSH_USER="${CLOUD_SSH_USER:-yauser}"
    ;;
  *)
    echo "Unknown FLUMEN_CLOUD_PROVIDER: $FLUMEN_CLOUD_PROVIDER (gcp|yandex)" >&2
    exit 1
    ;;
esac

export GAMES_ROOT="${GAMES_ROOT:-${REPO_ROOT}}"
export CLOUD_SSH_KEY="${SSH_KEY:-${CLOUD_ROOT}/.ssh/flumen_games}"
export CLOUD_TF_DIR="${CLOUD_ROOT}/terraform"
export CLOUD_TF_SCRIPT="${CLOUD_ROOT}/scripts/terraform.sh"
