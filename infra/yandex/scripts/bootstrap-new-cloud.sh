#!/usr/bin/env bash
# Create folder in current yc profile cloud and write terraform.tfvars.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
TFVARS="${YANDEX_ROOT}/terraform/terraform.tfvars"
PUB_FILE="${YANDEX_ROOT}/.ssh/flumen_games.pub"
PRIVATE_FILE="${YANDEX_ROOT}/.ssh/flumen_games"
mkdir -p "$(dirname "$PRIVATE_FILE")"
chmod 700 "$(dirname "$PRIVATE_FILE")"
if [[ ! -f "$PRIVATE_FILE" ]]; then
  echo "Generating a dedicated SSH key for the games VM…"
  ssh-keygen -t ed25519 -f "$PRIVATE_FILE" -N "" -C "yauser@flumen-games"
fi
SSH_KEY="${SSH_PUBLIC_KEY:-$(cat "$PUB_FILE")}"

export YC_TOKEN="${YC_TOKEN:-$(yc iam create-token)}"
CLOUD_ID="$(yc config get cloud-id)"
FOLDER_NAME="${FOLDER_NAME:-flumen-games}"

echo "Cloud ID: ${CLOUD_ID}"
echo "Profile: ${YC_PROFILE:-default}"

if yc resource-manager folder get --name "$FOLDER_NAME" &>/dev/null; then
  FOLDER_ID="$(yc resource-manager folder get --name "$FOLDER_NAME" --format json | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")"
  echo "Folder exists: $FOLDER_ID"
else
  FOLDER_ID="$(yc resource-manager folder create --name "$FOLDER_NAME" --cloud-id "$CLOUD_ID" --format json | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")"
  echo "Created folder: $FOLDER_ID"
fi

cat > "$TFVARS" <<EOF
folder_id = "$FOLDER_ID"
zone      = "ru-central1-d"
vm_name   = "flumen-games-prod"
cores     = 4
memory_gb = 8

ssh_public_key = "$SSH_KEY"

reserve_static_ip       = true
use_secondary_data_disk = false
boot_disk_gb            = 30
ssh_cidr_allow          = "${SSH_CIDR_ALLOW:-0.0.0.0/0}"
EOF

echo "Wrote $TFVARS"
echo "Next: infra/yandex/scripts/terraform.sh init -reconfigure && apply"
