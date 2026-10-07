# Flumen Platform

Новый web-first продукт изолирован от legacy Telegram/harness stack. Основной discovery UX — вертикальная playable clip-лента; Explore сохраняет компактную сетку для поиска игр.

- `apps/web` — публичный каталог, player, social UX и Creator Studio;
- `apps/platform-api` — Better Auth, discovery, social, Studio и scoped Creator API;
- `apps/platform-worker` — проверка архивов, immutable releases, email OTP, reconciliation и trending;
- `packages/platform-db` — схема отдельной БД `flumen_platform`;
- `packages/creator-tools` — локальный stdio MCP и CLI, единственный канал загрузки build-файлов.

## Локальный запуск

1. Создайте БД `flumen_platform` и Redis либо запустите инфраструктуру из `infra/docker-compose.platform.yml`.
2. Скопируйте значения из `infra/env.platform.example` в локальный `.env`. Для разработки можно использовать local storage и адреса `http://localhost:5175`, `http://localhost:3200`.
3. Выполните `pnpm db:migrate:platform`.
4. Запустите `pnpm dev:platform`.

Web открывается на `http://localhost:5175`, API — на `http://localhost:3200`. Build-файлы находятся на отдельном origin в production и всегда открываются внутри sandboxed iframe без auth cookies.

## Публикация из агента

Конфигурация MCP:

```json
{
  "mcpServers": {
    "flumen": {
      "command": "npx",
      "args": ["-y", "@flumen/creator-tools", "mcp"]
    }
  }
}
```

После `connect_flumen` пользователь вручную подтверждает устройство и scopes в Studio. `publish_game` принимает директорию готового Web build с корневым `index.html`; исходники и credentials загружать не нужно.

CLI предлагает тот же flow:

```bash
flumen login
flumen publish --dir ./dist --title "My Game"
flumen games
flumen status <deployment-id>
flumen logout
```

## Production

`infra/docker-compose.platform.yml` — самостоятельный стек без Chat Agent, Builder, E2B и Forgejo. Перед запуском обязательно настройте два независимых R2 bucket, Google OAuth, SMTP, длинные auth/visitor secrets и cookie-free `PLATFORM_PLAY_BASE_URL`.

Legacy-игры импортируются только явным списком:

```bash
DATABASE_URL=... PLATFORM_DATABASE_URL=... pnpm import:platform:legacy game_1 game_2
```

Команда идемпотентна, копирует только опубликованный live build и записывает соответствие в `platform_legacy_imports`.
