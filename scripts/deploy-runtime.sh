#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${GAMES_RUNTIME_IP:?Set GAMES_RUNTIME_IP from the games_runtime_external_ip Terraform output}"
: "${RUNTIME_ENV_FILE:?Set RUNTIME_ENV_FILE to the dedicated runtime-only env file}"
SSH_KEY="${SSH_KEY:-$ROOT/infra/gcp/.ssh/flumen_games}"
RUNTIME_HOST="${CLOUD_SSH_USER:-yauser}@$GAMES_RUNTIME_IP"
# Never copy the platform .env to the untrusted workload host.
if rg -q '^(DATABASE_URL|PLATFORM_DATABASE_URL|R2_SECRET_ACCESS_KEY|PLATFORM_RUNTIME_SECRETS_KEY)=' "$RUNTIME_ENV_FILE"; then
  echo 'Use a dedicated runtime env file without platform credentials.' >&2
  exit 1
fi
pnpm --filter @flumen/runtime-agent build
ssh -i "$SSH_KEY" "$RUNTIME_HOST" 'mkdir -p ~/flumen-runtime-upload'
rsync -az --delete -e "ssh -i $SSH_KEY" apps/runtime-agent/dist infra/runtime/ "$RUNTIME_HOST:flumen-runtime-upload/"
scp -i "$SSH_KEY" tests/runtime-service.smoke.mjs "$RUNTIME_HOST:flumen-runtime-upload/runtime-service.smoke.mjs"
scp -i "$SSH_KEY" "$RUNTIME_ENV_FILE" "$RUNTIME_HOST:flumen-runtime.env.upload"
ssh -i "$SSH_KEY" "$RUNTIME_HOST" 'sudo install -m 0600 ~/flumen-runtime.env.upload /etc/flumen-runtime.env && rm ~/flumen-runtime.env.upload && sudo cp -a ~/flumen-runtime-upload/. /opt/flumen-runtime/ && echo "{\"type\":\"module\"}" | sudo tee /opt/flumen-runtime/package.json >/dev/null && sudo install -m 0644 /opt/flumen-runtime/flumen-runtime.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now flumen-runtime && sudo systemctl restart flumen-runtime && sudo docker compose -f /opt/flumen-runtime/compose.yml up -d'
