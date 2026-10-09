#!/usr/bin/env bash
# Rsync repo + .env to games VM and run platform production deploy (replaces legacy stack).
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

if ! grep -q '^PLATFORM_AUTH_SECRET=' "$GAMES_ROOT/.env"; then
  echo "Run: node scripts/configure-platform-production-env.mjs" >&2
  exit 1
fi

env_value() {
  grep "^$1=" "$GAMES_ROOT/.env" 2>/dev/null | head -1 | cut -d= -f2- || true
}

local_r2_ready() {
  [[ "$(env_value PLATFORM_RELEASE_STORAGE)" == "r2" ]] \
    && [[ -n "$(env_value R2_ACCOUNT_ID)" ]] \
    && [[ -n "$(env_value R2_ACCESS_KEY_ID)" ]] \
    && [[ -n "$(env_value R2_SECRET_ACCESS_KEY)" ]]
}

if local_r2_ready; then
  echo "Upload production environment…"
  scp "${SSH_OPTS[@]}" "$GAMES_ROOT/.env" "$HOST:~/flumen-games/.env"
  ssh "${SSH_OPTS[@]}" "$HOST" "chmod 600 ~/flumen-games/.env"
else
  echo "Skipping .env upload — local file lacks PLATFORM_RELEASE_STORAGE=r2 or R2 credentials; keeping existing server .env." >&2
fi

echo "Deploy platform stack on VM (this stops legacy api/miniapp/worker)…"
ssh "${SSH_OPTS[@]}" "$HOST" "bash ~/flumen-games/scripts/deploy-platform-server.sh"

echo ""
echo "Done. VM: ssh -i $SSH_KEY $HOST"
echo "Health: curl -sS https://games.flumen.tech/health"
echo "Upload: curl -sS -o /dev/null -w '%{http_code}' https://games.flumen.tech/api/games-upload/games"
echo "Smoke:  node --env-file=.env scripts/smoke-platform-production.mjs"
