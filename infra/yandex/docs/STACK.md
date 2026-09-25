# Flumen Games stack (Yandex)

## Почему отдельный каталог (folder)

Квоты Yandex считаются **на folder**. Prom (`b1g5s60sgcaa3b8i4o46`) уже занял VPC, static IP и SSD — новый стек в том же folder упирается в лимиты.  
Ресурсы в folder **`flumen-games`** (отдельное облако, не prom).

## Up

```bash
# Repo root: flumen-games
export YC_TOKEN=$(yc iam create-token)

# 1) Folder + tfvars (once)
infra/yandex/scripts/bootstrap-new-cloud.sh

# 2) Infra
infra/yandex/scripts/terraform.sh init -reconfigure
infra/yandex/scripts/terraform.sh apply

# 3) DNS → games_external_ip
# games.flumen.tech, games-api.flumen.tech

# 4) VM bootstrap + app
pnpm setup:vm

# 5) Later updates
pnpm deploy
```

## Down

```bash
infra/yandex/scripts/destroy-games-stack.sh
```

Снимает VM, диск, VPC; **зарезервированный IP `ip-flumen-games-dev` остаётся** (сейчас `81.26.187.209`, `deletion_protection = true`). Следующий `./scripts/terraform.sh apply` снова поднимет VM на том же адресе.

Полностью удалить статический IP (редко): в `address.tf` → `deletion_protection = false`, `apply`, затем  
`./scripts/terraform.sh destroy -target=yandex_vpc_address.games[0]`.

Не используйте голый `./scripts/terraform.sh destroy` — он попытается снять IP (API откажет, но план может мешать).

Prom не затрагивается.
