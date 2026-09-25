#!/usr/bin/env bash
# Deploy the production Docker stack to Yandex VM.
# First time: infra/yandex/scripts/setup-server-from-mac.sh
#
#   pnpm deploy
#   RUN_WEBHOOK=1 pnpm deploy
set -euo pipefail
# shellcheck source=_paths.sh
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

IP="${GAMES_IP:-$(bash "$YANDEX_ROOT/scripts/terraform.sh" -chdir=/tf output -raw games_external_ip)}"
SSH_KEY="$YANDEX_SSH_KEY"
HOST="yauser@${IP}"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=60 -o ServerAliveInterval=15)

if [[ ! -d "$GAMES_ROOT" ]]; then
  echo "Missing GAMES_ROOT: $GAMES_ROOT"
  exit 1
fi

echo "SSH → $HOST"
ssh "${SSH_OPTS[@]}" "$HOST" "echo connected"

echo "Rsync flumen-games…"
rsync -avz --delete \
  --exclude node_modules --exclude .git --exclude data --exclude dist --exclude .env \
  --exclude 'infra/yandex/terraform/.terraform' --exclude 'infra/yandex/.ssh' \
  -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=no -o ConnectTimeout=60" \
  "$GAMES_ROOT/" "$HOST:~/flumen-games/"

if [[ ! -f "$GAMES_ROOT/.env" ]]; then
  echo "Missing local .env; production deploy cannot continue." >&2
  exit 1
fi
echo "Upload production environment…"
scp "${SSH_OPTS[@]}" "$GAMES_ROOT/.env" "$HOST:~/flumen-games/.env"
ssh "${SSH_OPTS[@]}" "$HOST" "chmod 600 ~/flumen-games/.env"

echo "Deploy on VM…"
ssh "${SSH_OPTS[@]}" "$HOST" "bash ~/flumen-games/scripts/deploy-server.sh"

if [[ "${RUN_WEBHOOK:-0}" == "1" ]]; then
  echo "Register Telegram webhook from Mac…"
  (cd "$GAMES_ROOT" && pnpm telegram:webhook) || echo "Webhook failed — check https://games-api.flumen.tech/health"
fi

echo ""
echo "Done. VM: ssh -i $SSH_KEY $HOST"
echo "Logs:  ssh -i $SSH_KEY $HOST 'cd ~/flumen-games && docker compose --env-file .env -f infra/docker-compose.prod.yml logs -f'"
echo "Health: curl -sS https://games-api.flumen.tech/health"
echo "Webhook: RUN_WEBHOOK=1 pnpm deploy"
