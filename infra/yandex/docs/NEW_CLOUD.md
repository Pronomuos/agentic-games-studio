# Новое облако Yandex Cloud (Flumen Games)

Старое облако (`b1g5oucqntih5kcefra0`) исчерпало квоты VPC/SSD. Games поднимаем в **отдельном cloud** со свежими лимитами.

## 1. Создать cloud (вручную, один раз)

1. [console.cloud.yandex.ru](https://console.cloud.yandex.ru) → **Создать облако** (или новый billing / организация).
2. Запомните **Cloud ID** (строка `b1g...`).

## 2. CLI-профиль (на Mac)

```bash
yc init --profile flumen-games-cloud
# выберите НОВОЕ облако, folder можно default или создайте flumen-games
```

Проверка:

```bash
yc --profile flumen-games-cloud config list
export YC_PROFILE=flumen-games-cloud
export YC_TOKEN=$(yc iam create-token)
export YC_CLOUD_ID=$(yc config get cloud-id)
```

## 3. Folder и Terraform

```bash
cd ~/PycharmProjects/flumen-games
export YC_PROFILE=flumen-games-cloud
infra/yandex/scripts/bootstrap-new-cloud.sh
pnpm terraform:games init -reconfigure
pnpm terraform:games apply
pnpm terraform:games output games_external_ip
```

`bootstrap-new-cloud.sh` создаёт folder `flumen-games` и пишет `infra/yandex/terraform/terraform.tfvars`.

## 4. DNS и приложение

- A-записи: `games.flumen.tech`, `games-api.flumen.tech` → `games_external_ip`
- Ansible + flumen-games: [STACK.md](STACK.md)

## 5. Снести

```bash
export YC_PROFILE=flumen-games-cloud
infra/yandex/scripts/destroy-games-stack.sh
```

Prom и старое облако **не затрагиваются**.

## Примечание

Folder `flumen-games` в **старом** cloud (`b1gpf720gse551hfcche`) можно удалить в консоли, если не нужен.
