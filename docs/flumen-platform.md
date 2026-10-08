# Flumen Platform

Новый web-first продукт изолирован от legacy Telegram/harness stack. Основной discovery UX — вертикальная playable clip-лента; Explore сохраняет компактную сетку для поиска игр.

- `apps/web` — публичный каталог, player, social UX и Creator Studio;
- `apps/platform-api` — Better Auth (Google), discovery, social, Studio и scoped Creator API;
- `apps/platform-worker` — проверка архивов, immutable releases, reconciliation и trending;
- `packages/platform-db` — схема отдельной БД `flumen_platform`;
- `packages/creator-tools` — локальный stdio MCP и CLI, единственный канал загрузки build-файлов.

## Реальные игры в mock-ленте (dev)

Скопируй `local-games.manifest.example.json` → `local-games.manifest.json` в корне репо и поправь пути к локальным `dist/` (сборки с `index.html`).

Запуск: `pnpm dev:platform:mock`. Карточки mock-каталога открывают `/local-play/<slug>/index.html` через Vite; без manifest остаётся заглушка `mock-play.html`.

Найденные на машине примеры путей — в `local-games.manifest.example.json` (echo-station, three-js-8, capybara-slide, volt-mosquito, threejs-template).

Для **настоящего** API: положи build в `data/platform-releases/releases/<releaseId>/`, `PLATFORM_RELEASE_STORAGE=local`, миграции platform DB, либо `pnpm import:platform:legacy <game-id>` из legacy `@flumen/db`.

## Локальный запуск

1. Скопируйте `.env.platform.local.example` → `.env.platform.local` (локальные URL, dev-секреты, **GOOGLE_CLIENT_ID** / **GOOGLE_CLIENT_SECRET**).
2. Выполните `pnpm setup:platform:local` (Postgres + Redis, БД `flumen_platform`, миграции, сборка `@flumen/platform-db`, каталоги releases).
3. Mock-лента с локальными билдами: скопируйте `local-games.manifest.example.json` → `local-games.manifest.json` и поправьте пути.
4. Запустите `pnpm dev:platform:mock` (web + mock API) или `pnpm dev:platform` (web + platform-api + platform-worker).

Web открывается на `http://localhost:5175`, API — на `http://localhost:3200`. Build-файлы находятся на отдельном origin в production и всегда открываются внутри sandboxed iframe без auth cookies.

### Авторизация

Сейчас только **Google OAuth** (Better Auth, cookie-сессия, `/api/auth/*`).

Регистрация **email + код** (черновик под `flumen_backend` в `apps/platform-api/src/routes/auth-legacy.ts`) **отключена** — роуты не подключены в `app.ts`. Включим снова, когда заработает доставка писем.

### Звук в playable feed

Поскольку игра работает в изолированном iframe, она принимает состояние общей громкости через безопасный `postMessage`-контракт:

```js
window.addEventListener("message", (event) => {
  if (event.data?.type !== "flumen:audio") return;
  const { muted, volume } = event.data;
  // Применить muted и volume (0..1) к master audio mixer игры.
});
```

Выбранные пользователем mute и volume сохраняются между играми в ленте. Платформа не передаёт через это сообщение токены или пользовательские данные.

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
