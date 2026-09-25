# Yandex Cloud — Flumen Games dev VM

Всё для infra и деплоя живёт **в этом репозитории** под `infra/yandex/`.

## Layout

| Path | Назначение |
|------|------------|
| `scripts/deploy-games-from-mac.sh` | **Обычный деплой** (rsync + build + tmux + Caddy) |
| `scripts/setup-server-from-mac.sh` | **Первый раз** на чистой VM (Ansible + deploy) |
| `scripts/destroy-games-stack.sh` | Снять VM/VPC, **статический IP остаётся** |
| `scripts/terraform.sh` | Terraform через Docker |
| `scripts/bootstrap-new-cloud.sh` | Folder + `terraform.tfvars` |
| `terraform/` | VM, static IP, VPC, state (локально) |
| `ansible/` | Docker, Node, pnpm на VM |
| `docs/STACK.md`, `docs/NEW_CLOUD.md`, `docs/SSH.md` | Runbook |
| `.ssh/flumen_games` | SSH-ключ (gitignored) |

## Quick start

```bash
# Repo root
export YC_TOKEN=$(yc iam create-token)

# Infra (once)
infra/yandex/scripts/terraform.sh apply

# First VM setup
pnpm setup:vm

# Every code change
pnpm deploy

# Webhook after HTTPS works
RUN_WEBHOOK=1 pnpm deploy
```

DNS: `games.flumen.tech`, `games-api.flumen.tech` → `terraform output -raw games_external_ip`.

Prod-like Docker stack (optional): `pnpm deploy:server` → `scripts/deploy-server.sh`.

Local fallback: `pnpm tunnel` + `pnpm tunnel:miniapp`.
