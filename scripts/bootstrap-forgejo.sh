#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[[ -f .env ]] || { echo "Missing .env" >&2; exit 1; }
set -a
source .env
set +a

: "${FORGEJO_WRITE_PASSWORD:?FORGEJO_WRITE_PASSWORD is required for bootstrap}"
: "${FORGEJO_READ_PASSWORD:?FORGEJO_READ_PASSWORD is required for bootstrap}"

COMPOSE_FILE="${1:-infra/docker-compose.prod.yml}"
COMPOSE=(docker compose --env-file .env -f "$COMPOSE_FILE")
WRITE_USER="${FORGEJO_WRITE_USER:-flumen-worker}"
READ_USER="${FORGEJO_READ_USER:-flumen-chat}"
OWNER="${FORGEJO_OWNER:-flumen-games}"

"${COMPOSE[@]}" up -d postgres forgejo
for _ in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T forgejo wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
"${COMPOSE[@]}" exec -T forgejo wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null
"${COMPOSE[@]}" exec -T -u git forgejo forgejo admin user create \
  --username "$WRITE_USER" --password "$FORGEJO_WRITE_PASSWORD" \
  --email "${FORGEJO_WRITE_EMAIL:-worker@flumen.internal}" \
  --must-change-password=false >/dev/null 2>&1 || true
"${COMPOSE[@]}" exec -T -u git forgejo forgejo admin user create \
  --username "$READ_USER" --password "$FORGEJO_READ_PASSWORD" \
  --email "chat@flumen.internal" --must-change-password=false >/dev/null 2>&1 || true

WRITE_TOKEN="$("${COMPOSE[@]}" exec -T -u git forgejo forgejo admin user generate-access-token \
  --username "$WRITE_USER" --token-name flumen-worker \
  --scopes write:repository,write:organization --raw)"
READ_TOKEN="$("${COMPOSE[@]}" exec -T -u git forgejo forgejo admin user generate-access-token \
  --username "$READ_USER" --token-name flumen-chat --scopes read:repository --raw)"

"${COMPOSE[@]}" exec -T forgejo wget -qO- \
  --header="Authorization: token $WRITE_TOKEN" \
  --header="Content-Type: application/json" \
  --post-data="{\"username\":\"$OWNER\",\"visibility\":\"private\"}" \
  http://127.0.0.1:3000/api/v1/orgs >/dev/null 2>&1 || true

printf 'Forgejo bootstrap complete. Store these only in server secrets:\n'
printf 'FORGEJO_WRITE_TOKEN=%s\n' "$WRITE_TOKEN"
printf 'FORGEJO_READ_TOKEN=%s\n' "$READ_TOKEN"
printf 'You may now remove FORGEJO_WRITE_PASSWORD and FORGEJO_READ_PASSWORD from .env.\n'
