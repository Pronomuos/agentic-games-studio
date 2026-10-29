#!/usr/bin/env bash
# Run on the platform host. Does not stop services or copy Redis OTP payloads.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
BACKUP_ROOT="${PLATFORM_BACKUP_ROOT:-$ROOT/backups/platform}"
mkdir -p "$BACKUP_ROOT"
exec 9>"$BACKUP_ROOT/.backup.lock"
flock -n 9 || { echo "Platform backup already running" >&2; exit 1; }
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_ROOT/platform-$STAMP"
mkdir "$DEST"
COMPOSE=(docker compose --env-file .env -f infra/docker-compose.platform-prod.yml)
trap 'rm -f "$DEST/postgres.dump.partial" "$DEST/deletions.ndjson.partial"' EXIT
"${COMPOSE[@]}" exec -T postgres pg_dump -U flumen --format=custom flumen_platform > "$DEST/postgres.dump.partial"
"${COMPOSE[@]}" exec -T postgres pg_restore --list < "$DEST/postgres.dump.partial" > /dev/null
"${COMPOSE[@]}" exec -T postgres psql -U flumen -d flumen_platform -At -c "SELECT json_build_object('kind','account','auth_user_id',auth_user_id,'deleted_at',deleted_at) FROM platform_privacy_account_deletions UNION ALL SELECT json_build_object('kind','game','game_id',game_id,'deleted_at',deleted_at) FROM platform_privacy_game_deletions" > "$DEST/deletions.ndjson.partial"
mv "$DEST/postgres.dump.partial" "$DEST/postgres.dump"
mv "$DEST/deletions.ndjson.partial" "$DEST/deletions.ndjson"
touch "$DEST/.flumen-platform-backup"
# A separate ledger survives normal 30-day DB snapshot rotation.
mkdir -p "$BACKUP_ROOT/deletion-ledger"
cp "$DEST/deletions.ndjson" "$BACKUP_ROOT/deletion-ledger/$STAMP.ndjson"
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'platform-*' -mtime +29 -exec sh -c 'test -f "$1/.flumen-platform-backup" && rm -rf -- "$1"' sh {} \;
find "$BACKUP_ROOT/deletion-ledger" -maxdepth 1 -type f -name '*.ndjson' -mtime +59 -delete
echo "Platform database backup verified: $DEST"
