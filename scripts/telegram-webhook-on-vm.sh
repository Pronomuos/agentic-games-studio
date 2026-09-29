#!/usr/bin/env bash
# Register Telegram webhook from the VM (use when api.telegram.org is blocked on your Mac).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=../infra/cloud/_paths.sh
source "$ROOT/infra/cloud/_paths.sh"

IP="${GAMES_IP:-$(bash "$CLOUD_TF_SCRIPT" output -raw games_external_ip 2>/dev/null || true)}"
if [[ -z "$IP" ]]; then
  echo "Set GAMES_IP or run terraform apply on the active cloud." >&2
  exit 1
fi
SSH_KEY="$CLOUD_SSH_KEY"
HOST="${CLOUD_SSH_USER}@${IP}"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=60)

ssh "${SSH_OPTS[@]}" "$HOST" bash -s <<'REMOTE'
set -euo pipefail
cd ~/flumen-games
set -a
# shellcheck disable=SC1091
source .env
set +a
if [[ -z "${TELEGRAM_BOT_TOKEN:-}" ]]; then
  echo "TELEGRAM_BOT_TOKEN missing in ~/flumen-games/.env" >&2
  exit 1
fi
BASE="${LLM_GATEWAY_PUBLIC_URL:-${API_PUBLIC_URL:-}}"
WEBHOOK_URL="${BASE%/}/telegram/webhook"
SECRET="${TELEGRAM_WEBHOOK_SECRET:-}"
if [[ -z "$SECRET" ]]; then
  SECRET="$(openssl rand -hex 24)"
  echo "Generated TELEGRAM_WEBHOOK_SECRET on VM — copy into local .env if needed."
  if grep -q '^TELEGRAM_WEBHOOK_SECRET=' .env; then
    sed -i.bak "s|^TELEGRAM_WEBHOOK_SECRET=.*|TELEGRAM_WEBHOOK_SECRET=${SECRET}|" .env
  else
    echo "TELEGRAM_WEBHOOK_SECRET=${SECRET}" >> .env
  fi
fi
curl -fsS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -d "url=${WEBHOOK_URL}" \
  -d "secret_token=${SECRET}" \
  -d 'allowed_updates=["message","callback_query","pre_checkout_query"]' \
  -d 'drop_pending_updates=true'
echo ""
curl -fsS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setMyCommands" \
  --data-urlencode 'commands=[{"command":"start","description":"Открыть Flumen Games"},{"command":"buy","description":"Пополнить баланс"},{"command":"balance","description":"Показать баланс"},{"command":"terms","description":"Условия оплаты"},{"command":"paysupport","description":"Поддержка по платежам"}]'
echo ""
curl -fsS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getWebhookInfo"
echo ""
REMOTE
