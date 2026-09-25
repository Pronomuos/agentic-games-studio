# SSH to games VM

Dedicated key (not in git):

```bash
ssh -i ~/PycharmProjects/flumen-games/infra/yandex/.ssh/flumen_games yauser@81.26.187.209
```

After `terraform apply`, IP may change — check `infra/yandex/scripts/terraform.sh output games_external_ip`.

Private key: `infra/yandex/.ssh/flumen_games` (mode 600). Do not commit.

From repo root:

```bash
pnpm setup:vm    # first time
pnpm deploy      # updates
```
