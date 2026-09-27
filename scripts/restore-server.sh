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
[[ -f "$SOURCE/forgejo-postgres.dump" ]] || { echo "Missing forgejo-postgres.dump" >&2; exit 1; }
[[ -f "$SOURCE/forgejo-data.tar.gz" ]] || { echo "Missing forgejo-data.tar.gz" >&2; exit 1; }

COMPOSE=(docker compose --env-file .env -f infra/docker-compose.prod.yml)
"${COMPOSE[@]}" stop api worker chat-agent forgejo
"${COMPOSE[@]}" exec -T postgres \
  pg_restore -U flumen --clean --if-exists --no-owner -d flumen_games \
  < "$SOURCE/postgres.dump"
"${COMPOSE[@]}" exec -T postgres \
  pg_restore -U flumen --clean --if-exists --no-owner -d forgejo \
  < "$SOURCE/forgejo-postgres.dump"
cat "$SOURCE/releases.tar.gz" | "${COMPOSE[@]}" run --rm --no-deps -T worker \
  sh -c 'rm -rf /app/data/releases/* && tar -C /app/data/releases -xzf -'
cat "$SOURCE/forgejo-data.tar.gz" | "${COMPOSE[@]}" run --rm --no-deps -T --entrypoint sh forgejo \
  -c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar -C /data -xzf -'
"${COMPOSE[@]}" up -d --wait forgejo
"${COMPOSE[@]}" up -d api worker chat-agent

echo "Restore completed."
