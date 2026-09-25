#!/usr/bin/env bash
# Write terraform.tfvars and SSH key for GCP VM (reserved static IP).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

TFVARS="${CLOUD_TF_DIR}/terraform.tfvars"
PRIVATE_FILE="${CLOUD_ROOT}/.ssh/flumen_games"
PUB_FILE="${PRIVATE_FILE}.pub"
mkdir -p "$(dirname "$PRIVATE_FILE")"
chmod 700 "$(dirname "$PRIVATE_FILE")"

YANDEX_KEY="${REPO_ROOT}/infra/yandex/.ssh/flumen_games"
if [[ ! -f "$PRIVATE_FILE" && -f "$YANDEX_KEY" ]]; then
  cp "$YANDEX_KEY" "$PRIVATE_FILE"
  cp "${YANDEX_KEY}.pub" "$PUB_FILE"
  chmod 600 "$PRIVATE_FILE"
elif [[ ! -f "$PRIVATE_FILE" ]]; then
  echo "Generating SSH key…"
  ssh-keygen -t ed25519 -f "$PRIVATE_FILE" -N "" -C "yauser@flumen-games-gcp"
fi

PROJECT_ID="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null)}"
if [[ -z "$PROJECT_ID" || "$PROJECT_ID" == "(unset)" ]]; then
  echo "Set GCP_PROJECT_ID or run: gcloud config set project YOUR_PROJECT" >&2
  exit 1
fi

SSH_KEY="$(cat "$PUB_FILE")"
cat > "$TFVARS" <<EOF
project_id = "$PROJECT_ID"
region     = "${GCP_REGION:-europe-west1}"
zone       = "${GCP_ZONE:-europe-west1-b}"
instance_name = "flumen-games-prod"
machine_type  = "e2-standard-4"
boot_disk_gb  = 50
ssh_user = "yauser"
ssh_public_key = "$SSH_KEY"
ssh_cidr_allow = "${SSH_CIDR_ALLOW:-0.0.0.0/0}"
EOF

echo "Wrote $TFVARS"
echo ""
echo "Prerequisites (project owner or Editor on $PROJECT_ID):"
echo "  gcloud config set project $PROJECT_ID"
echo "  gcloud auth application-default set-quota-project $PROJECT_ID"
echo "  gcloud services enable compute.googleapis.com"
echo ""
echo "If apply returns 403, grant your user roles/editor on the project in GCP Console → IAM."
echo ""
echo "Next:"
echo "  infra/gcp/scripts/terraform.sh init"
echo "  infra/gcp/scripts/terraform.sh apply -auto-approve"
