#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"
cd "$CLOUD_TF_DIR"
echo "Destroying GCP flumen-games VM (reserved static IP flumen-games-prod-ip is kept unless removed in terraform)…"
"$CLOUD_ROOT/scripts/terraform.sh" destroy -auto-approve
echo "Done."
