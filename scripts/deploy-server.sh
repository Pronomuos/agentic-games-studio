#!/usr/bin/env bash
# Production deploy on games VM (see infra/env.server.example).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  echo "Missing .env — copy from infra/env.server.example"
  exit 1
fi

COMPOSE=(docker compose --env-file .env -f infra/docker-compose.prod.yml)

run_node() {
  if command -v node >/dev/null 2>&1; then
    node "$@"
  else
    docker run --rm -v "$ROOT:/app" -w /app node:22-alpine node "$@"
  fi
}

run_node scripts/preflight-production.mjs .env
"${COMPOSE[@]}" config --quiet

failed() {
  echo "Deployment failed. Recent logs:" >&2
  "${COMPOSE[@]}" logs --tail=100 >&2 || true
  echo "After correcting the cause, rerun: bash scripts/deploy-server.sh" >&2
}
trap failed ERR

echo "Starting stateful services…"
"${COMPOSE[@]}" up -d postgres redis

echo "Building and applying migrations…"
"${COMPOSE[@]}" --profile tools run --rm --build migrate

echo "Building and starting application stack…"
"${COMPOSE[@]}" up -d --build --remove-orphans

echo "Waiting for API health…"
for attempt in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T api node -e \
    "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "API did not become healthy" >&2
    exit 1
  fi
  sleep 2
done

API_URL="$(awk -F= '$1=="API_PUBLIC_URL"{sub(/^[^=]*=/,""); print; exit}' .env)"
https_ok=0
if [[ -n "$API_URL" ]]; then
  echo "Waiting for public HTTPS (Caddy / Let's Encrypt)…"
  for attempt in $(seq 1 48); do
    if curl --fail --silent --show-error --max-time 15 \
      "${API_URL%/}/health" >/dev/null 2>&1; then
      https_ok=1
      break
    fi
    sleep 5
  done
  if [[ "$https_ok" -ne 1 ]]; then
    echo "Warning: public HTTPS not ready yet; containers are healthy internally." >&2
    echo "Check: docker compose --env-file .env -f infra/docker-compose.prod.yml logs caddy" >&2
  fi
fi
if [[ "$https_ok" -eq 1 ]]; then
  if command -v node >/dev/null 2>&1; then
    node --env-file=.env scripts/smoke-production.mjs
  else
    docker run --rm -v "$ROOT:/app" -w /app --env-file .env node:22-alpine \
      node scripts/smoke-production.mjs
  fi
fi

trap - ERR

echo "Deployment complete. API: ${API_URL:-http://127.0.0.1:3000/health}"
