#!/usr/bin/env bash
# Legacy: destroy VM/VPC only, keep static IP (deprecated).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
cd "$YANDEX_ROOT/terraform"
TARGETS=(
  -target=yandex_compute_instance.games
  -target=yandex_compute_disk.boot
  -target=yandex_vpc_security_group.games
  -target=yandex_vpc_subnet.games
  -target=yandex_vpc_network.games
)
"$YANDEX_ROOT/scripts/terraform.sh" destroy -auto-approve "${TARGETS[@]}"
