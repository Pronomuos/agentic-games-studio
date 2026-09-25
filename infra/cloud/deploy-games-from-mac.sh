#!/usr/bin/env bash
# Deploy production Docker stack to the active cloud VM (GCP by default).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

IP="${GAMES_IP:-$(bash "$CLOUD_TF_SCRIPT" output -raw games_external_ip 2>/dev/null || true)}"
if [[ -z "$IP" ]]; then
  echo "Could not resolve VM IP. Set GAMES_IP or run terraform apply." >&2
  exit 1
fi

SSH_KEY="$CLOUD_SSH_KEY"
HOST="${CLOUD_SSH_USER}@${IP}"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=60 -o ServerAliveInterval=15)

echo "Cloud: $FLUMEN_CLOUD_PROVIDER"
echo "SSH → $HOST"
ssh "${SSH_OPTS[@]}" "$HOST" "echo connected"

echo "Rsync flumen-games…"
rsync -avz --delete \
  --exclude node_modules --exclude .git --exclude data --exclude dist --exclude .env \
  --exclude 'infra/yandex/terraform/.terraform' --exclude 'infra/yandex/.ssh' \
  --exclude 'infra/gcp/terraform/.terraform' --exclude 'infra/gcp/.ssh' \
  -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=no -o ConnectTimeout=60" \
  "$GAMES_ROOT/" "$HOST:~/flumen-games/"

if [[ ! -f "$GAMES_ROOT/.env" ]]; then
  echo "Missing local .env" >&2
  exit 1
fi

echo "Upload production environment…"
scp "${SSH_OPTS[@]}" "$GAMES_ROOT/.env" "$HOST:~/flumen-games/.env"
ssh "${SSH_OPTS[@]}" "$HOST" "chmod 600 ~/flumen-games/.env"

echo "Deploy on VM…"
ssh "${SSH_OPTS[@]}" "$HOST" "bash ~/flumen-games/scripts/deploy-server.sh"

if [[ "${RUN_WEBHOOK:-0}" == "1" ]]; then
  (cd "$GAMES_ROOT" && pnpm telegram:webhook) || echo "Webhook failed — try VPN or pnpm run telegram:webhook:vm"
fi

echo ""
echo "Done. VM: ssh -i $SSH_KEY $HOST"
echo "DNS A records → $IP"
echo "Health: curl -sS https://games-api.flumen.tech/health"
