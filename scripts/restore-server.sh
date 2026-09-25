#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 backups/<timestamp>" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
SOURCE="$1"
[[ -f "$SOURCE/postgres.dump" ]] || { echo "Missing postgres.dump" >&2; exit 1; }
[[ -f "$SOURCE/releases.tar.gz" ]] || { echo "Missing releases.tar.gz" >&2; exit 1; }

COMPOSE=(docker compose --env-file .env -f infra/docker-compose.prod.yml)
"${COMPOSE[@]}" stop api worker
"${COMPOSE[@]}" exec -T postgres \
  pg_restore -U flumen --clean --if-exists --no-owner -d flumen_games \
  < "$SOURCE/postgres.dump"
cat "$SOURCE/releases.tar.gz" | "${COMPOSE[@]}" run --rm --no-deps -T worker \
  sh -c 'rm -rf /app/data/releases/* && tar -C /app/data/releases -xzf -'
"${COMPOSE[@]}" up -d api worker

echo "Restore completed."
