# shellcheck shell=bash
# Sourced by infra/yandex/scripts/*.sh
_yandex_script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export YANDEX_ROOT="$(cd "${_yandex_script_dir}/.." && pwd)"
export REPO_ROOT="$(cd "${YANDEX_ROOT}/../.." && pwd)"
export YANDEX_SSH_KEY="${SSH_KEY:-${YANDEX_ROOT}/.ssh/flumen_games}"
export GAMES_ROOT="${GAMES_ROOT:-${REPO_ROOT}}"
