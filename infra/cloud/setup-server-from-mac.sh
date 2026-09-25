#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

IP="${GAMES_IP:-$(bash "$CLOUD_TF_SCRIPT" output -raw games_external_ip)}"
SSH_KEY="$CLOUD_SSH_KEY"
HOST="${CLOUD_SSH_USER}@${IP}"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=30 -o BatchMode=yes)

echo "Waiting for SSH and Docker on $HOST…"
for attempt in $(seq 1 60); do
  if ssh "${SSH_OPTS[@]}" "$HOST" "command -v docker >/dev/null"; then
    break
  fi
  sleep 10
done

bash "$(dirname "$0")/deploy-games-from-mac.sh"
