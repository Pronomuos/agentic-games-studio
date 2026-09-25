#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${1:-backups/$STAMP}"
mkdir -p "$DEST"

COMPOSE=(docker compose --env-file .env -f infra/docker-compose.prod.yml)
"${COMPOSE[@]}" exec -T postgres \
  pg_dump -U flumen --format=custom flumen_games > "$DEST/postgres.dump"
"${COMPOSE[@]}" run --rm --no-deps worker \
  tar -C /app/data/releases -czf - . > "$DEST/releases.tar.gz"

printf 'Backup written to %s\n' "$DEST"
