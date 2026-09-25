#!/usr/bin/env bash
# Run on games VM (yauser): build workspace, DB, migrations, tmux dev + Caddy.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  cp infra/env.server.example .env
  echo "Created .env from infra/env.server.example — add secrets and re-deploy from Mac."
fi

mkdir -p apps/miniapp
cat > apps/miniapp/.env.development <<'MINI'
VITE_API_URL=https://games-api.flumen.tech
VITE_BOT_USERNAME=flumen_games_bot
MINI

corepack enable 2>/dev/null || true
command -v tmux >/dev/null || { echo "tmux missing — run ansible bootstrap"; exit 1; }

echo "→ pnpm install"
pnpm install

echo "→ pnpm build:runtime (api, worker, miniapp, multiplayer + deps)"
pnpm build:runtime

echo "→ postgres + redis"
pnpm dev:db

echo "→ migrate"
node scripts/wait-postgres.mjs
node scripts/migrate.mjs

echo "→ stop old dev processes / free ports"
tmux kill-session -t flumen 2>/dev/null || true
for port in 3000 5174 2567; do
  fuser -k "${port}/tcp" 2>/dev/null || true
done
sleep 2

echo "→ tmux: pnpm dev (build already done — no turbo ^build)"
tmux new-session -d -s flumen -n dev "cd $ROOT && exec pnpm dev"

echo "→ wait for API :3000 (up to ~6 min on 2 vCPU)"
ok=0
for _ in $(seq 1 120); do
  if curl -sf http://127.0.0.1:3000/health >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 3
done
if [[ "$ok" != 1 ]]; then
  echo "API not ready. Last tmux output:"
  tmux capture-pane -t flumen:0 -p -S -40 2>/dev/null || true
  echo "Attach: tmux attach -t flumen"
  exit 1
fi
curl -s http://127.0.0.1:3000/health
echo ""

API_DOMAIN="$(grep -E '^GAMES_API_DOMAIN=' .env 2>/dev/null | cut -d= -f2- | tr -d \"'\" || true)"
API_DOMAIN="${API_DOMAIN:-games-api.flumen.tech}"
echo "→ Caddy (TLS :443)"
pnpm caddy:dev
sleep 3

echo "→ wait for HTTPS :443"
ok=0
for _ in $(seq 1 60); do
  if curl -sfS --max-time 5 "https://${API_DOMAIN}/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 2
done
if [[ "$ok" != 1 ]]; then
  echo "HTTPS not ready. Logs:"
  docker compose -p flumen-caddy -f infra/docker-compose.caddy-dev.yml logs --tail=40 || true
  ss -tlnp | grep -E ':80|:443' || true
  exit 1
fi

curl -sS "https://${API_DOMAIN}/health"
echo ""
echo "OK — logs: tmux attach -t flumen  |  Caddy: docker compose -f infra/docker-compose.caddy-dev.yml logs -f"
