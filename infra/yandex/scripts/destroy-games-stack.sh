#!/usr/bin/env bash
# Tear down VM, VPC, disks, and reserved static IP on Yandex.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
cd "$YANDEX_ROOT/terraform"
TF="$YANDEX_ROOT/scripts/terraform.sh"

echo "Destroying full Yandex flumen-games stack…"
if "$TF" state list 2>/dev/null | grep -q 'yandex_vpc_address.games'; then
  echo "Disabling static IP deletion protection (terraform apply)…"
  "$TF" apply -auto-approve -target=yandex_vpc_address.games[0] || true
fi
"$TF" destroy -auto-approve
echo "Done."
