#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${1:-backups/$STAMP}"
mkdir -p "$DEST"

COMPOSE=(docker compose --env-file .env -f infra/docker-compose.prod.yml)
restart_services() {
  "${COMPOSE[@]}" up -d --wait forgejo >/dev/null
  "${COMPOSE[@]}" up -d worker chat-agent >/dev/null
}
trap restart_services EXIT
"${COMPOSE[@]}" stop worker chat-agent forgejo
"${COMPOSE[@]}" exec -T postgres \
  pg_dump -U flumen --format=custom flumen_games > "$DEST/postgres.dump"
"${COMPOSE[@]}" exec -T postgres \
  pg_dump -U flumen --format=custom forgejo > "$DEST/forgejo-postgres.dump"
"${COMPOSE[@]}" run --rm --no-deps worker \
  tar -C /app/data/releases -czf - . > "$DEST/releases.tar.gz"
"${COMPOSE[@]}" run --rm --no-deps --entrypoint tar forgejo \
  -C /data -czf - . > "$DEST/forgejo-data.tar.gz"

trap - EXIT
restart_services

printf 'Backup written to %s\n' "$DEST"
