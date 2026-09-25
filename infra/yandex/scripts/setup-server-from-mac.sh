#!/usr/bin/env bash
# First-time VM bootstrap (Ansible + rsync + deploy).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/_paths.sh"

IP="${GAMES_IP:-$(bash "$YANDEX_ROOT/scripts/terraform.sh" -chdir=/tf output -raw games_external_ip)}"
SSH_KEY="$YANDEX_SSH_KEY"
HOST="yauser@${IP}"
SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=30 -o BatchMode=yes)

echo "SSH → $HOST"
ssh "${SSH_OPTS[@]}" "$HOST" "echo connected"

echo "Ansible bootstrap…"
cd "$YANDEX_ROOT/ansible"
ansible-galaxy collection install -r requirements.yml
ansible-playbook -i inventory/games.yml playbooks/games-bootstrap.yml \
  -e "games_external_ip=${IP}" \
  --private-key "$SSH_KEY"

echo "Rsync flumen-games (no node_modules)…"
rsync -avz --delete \
  --exclude node_modules --exclude .git --exclude data --exclude dist --exclude .env \
  --exclude 'infra/yandex/terraform/.terraform' --exclude 'infra/yandex/.ssh' \
  -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=no -o ConnectTimeout=30" \
  "$GAMES_ROOT/" "$HOST:~/flumen-games/"

if [[ ! -f "$GAMES_ROOT/.env" ]]; then
  echo "Missing local .env. Copy infra/env.server.example to .env and fill it." >&2
  exit 1
fi

echo "Upload production environment and deploy…"
scp "${SSH_OPTS[@]}" "$GAMES_ROOT/.env" "$HOST:~/flumen-games/.env"
ssh "${SSH_OPTS[@]}" "$HOST" \
  "chmod 600 ~/flumen-games/.env && bash ~/flumen-games/scripts/deploy-server.sh"

echo ""
echo "Next deploys: pnpm run deploy"
echo "DNS: games.flumen.tech + games-api.flumen.tech → ${IP}"
echo "Webhook: RUN_WEBHOOK=1 pnpm run deploy"
