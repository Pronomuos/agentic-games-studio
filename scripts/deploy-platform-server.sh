#!/usr/bin/env bash
# Replace legacy games stack with Flumen Platform on the same VM and domains.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  echo "Missing .env — add PLATFORM_* keys (see infra/env.platform-prod.example)."
  exit 1
fi

LEGACY=(docker compose --env-file .env -f infra/docker-compose.prod.yml)
PLATFORM=(docker compose --env-file .env -f infra/docker-compose.platform-prod.yml)

if ! grep -q '^PLATFORM_AUTH_SECRET=' .env || grep -q 'development-only-platform-secret' .env 2>/dev/null; then
  echo "Set PLATFORM_AUTH_SECRET and PLATFORM_VISITOR_SECRET (≥32 chars) in .env before platform deploy."
  exit 1
fi

require_env() {
  local key="$1"
  if ! grep -q "^${key}=" .env; then
    echo "Missing ${key} in .env (production game storage requires Cloudflare R2)." >&2
    exit 1
  fi
  local value
  value="$(grep "^${key}=" .env | head -1 | cut -d= -f2-)"
  if [[ -z "${value// /}" || "${value}" == CHANGE_ME* || "${value}" == REPLACE_WITH* ]]; then
    echo "Set ${key} in .env before platform deploy." >&2
    exit 1
  fi
}

if ! grep -q '^PLATFORM_RELEASE_STORAGE=r2' .env; then
  echo "PLATFORM_RELEASE_STORAGE must be r2 in .env (Docker volumes are not used for game artifacts)." >&2
  exit 1
fi
for key in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY PLATFORM_UPLOAD_BUCKET PLATFORM_RELEASE_BUCKET; do
  require_env "$key"
done

echo "Stopping legacy stack (api, miniapp, worker, …)…"
"${LEGACY[@]}" down --remove-orphans 2>/dev/null || true

export COMPOSE_PARALLEL_LIMIT="${COMPOSE_PARALLEL_LIMIT:-1}"

echo "Starting postgres/redis…"
"${PLATFORM[@]}" up -d postgres redis

echo "Ensuring flumen_platform database…"
"${PLATFORM[@]}" up platform-db-init

echo "Running platform migrations…"
"${PLATFORM[@]}" --profile tools run --rm --build migrate-platform

echo "Building and starting platform…"
"${PLATFORM[@]}" up -d --build --remove-orphans
"${PLATFORM[@]}" restart caddy

echo "Waiting for platform API…"
for attempt in $(seq 1 30); do
  if "${PLATFORM[@]}" exec -T platform-api node -e \
    "fetch('http://127.0.0.1:3200/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "platform-api did not become healthy" >&2
    exit 1
  fi
  sleep 2
done

API_URL="${PLATFORM_API_PUBLIC_URL:-https://games.flumen.tech}"
API_URL="${API_URL%/}"
echo "Checking public HTTPS ${API_URL}/health …"
for attempt in $(seq 1 48); do
  if curl --fail --silent --max-time 15 "${API_URL}/health" | grep -q flumen-platform-api; then
    echo "Platform is live."
    exit 0
  fi
  sleep 5
done

echo "Warning: HTTPS health check failed; containers may still be starting or Caddy needs DNS." >&2
"${PLATFORM[@]}" logs --tail=40 caddy platform-api >&2 || true
exit 1
