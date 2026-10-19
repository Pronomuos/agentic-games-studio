# Flumen Platform

Web-first продукт изолирован от legacy Telegram/harness stack. В v3 главная — социальная лента миров, Explore — сетка с фильтрами, а профиль — личное пространство автора. Мир может быть моделью, садом, атмосферной сценой, экспериментом или игрой. Описание доступно в карточке и перед входом в мир. Предыдущая вертикальная playable clip-лента сохранена на `/play`.

Концепция, адреса мокового превью и границы реализации: [Platform v3](platform-v3.md).

- `apps/web` — публичный каталог, player, social UX и Creator Studio;
- `apps/platform-api` — Better Auth (Google), discovery, social, Studio и scoped Creator API;
- `apps/platform-worker` — сборка исходников, проверка архивов, атомарное переключение текущей версии, reconciliation и trending;
- `packages/platform-db` — схема отдельной БД `flumen_platform`;
- `packages/games-publish` — npm `@flumen-publish/games`, CLI (`flumen-publish`) и SDK; единственный канал загрузки (`/api/games-upload/*`).

## Реальные игры в mock-ленте (dev)

Скопируй `local-games.manifest.example.json` → `local-games.manifest.json` в корне репо и поправь пути к локальным `dist/` (сборки с `index.html`).

Запуск: `pnpm dev:platform:mock`. Карточки mock-каталога открывают `/local-play/<slug>/index.html` через Vite; без manifest остаётся заглушка `mock-play.html`.

Найденные на машине примеры путей — в `local-games.manifest.example.json` (echo-station, three-js-8, capybara-slide, volt-mosquito, threejs-template).

Для **настоящего** API используйте CLI или `pnpm import:platform:legacy <game-id>` из legacy `@flumen/db`. Локальные артефакты хранятся под `data/platform-releases/games/<gameId>/<generation>/`, но поколение является внутренней деталью.

## Локальный запуск

1. Скопируйте `.env.platform.local.example` → `.env.platform.local` (локальные URL, dev-секреты, **GOOGLE_CLIENT_ID** / **GOOGLE_CLIENT_SECRET**).
2. Выполните `pnpm setup:platform:local` (Postgres + Redis, БД `flumen_platform`, миграции, сборка `@flumen/platform-db`, каталоги releases).
3. Mock-лента с локальными билдами: скопируйте `local-games.manifest.example.json` → `local-games.manifest.json` и поправьте пути.
4. Запустите `pnpm dev:platform:mock` (web + mock API) или `pnpm dev:platform` (web + platform-api + platform-worker).

Web открывается на `http://localhost:5175`, API — на `http://localhost:3200`. Build-файлы находятся на отдельном origin в production и всегда открываются внутри sandboxed iframe без auth cookies.

### Авторизация

**Google OAuth** и **email + пароль с OTP** (Better Auth, cookie-сессия, `/api/auth/*`). CLI использует OAuth 2.0 device flow (`/device`, `/sign-in`, `/oauth/consent`).

Черновик **email + код** из `apps/platform-api/src/routes/auth-legacy.ts` по-прежнему **не подключён** в `app.ts` — отдельный flow от Better Auth email OTP.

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

## Публикация (Games Upload CLI)

```bash
npx @flumen-publish/games login
flumen-publish games publish --dir ./dist --title "My Game"
flumen-publish games status GAME_ID
```

OAuth device login; REST API: `POST /api/games-upload/publish` (создать/обновить игру, опционально `thumbnailContentType` + `thumbnailBase64`, начать публикацию), `PUT .../games/:gameId/publish/archive` (локальный storage), `GET .../games/:gameId/publish` (статус). Статусы снаружи: `idle`, `uploading`, `processing`, `ready`, `failed` (`building`/`validating` сливаются в `processing`). Отдельного `complete` и `generation` в протоколе нет — после загрузки worker сам подхватывает архив. У игры одна текущая версия; CLI возвращает `{ gameId, publicUrl, status: "ready" }`. Resource для токенов: `FLUMEN_GAMES_UPLOAD_RESOURCE_URL` (prod: `https://games.flumen.tech/api/games-upload`).

CLI предлагает тот же flow:

```bash
flumen-publish login
flumen-publish games publish --dir ./dist --title "My Game"
flumen-publish games list
flumen-publish games status <game-id>
flumen-publish logout
```

## Creator Studio: удаление игры

`DELETE /api/studio/games/:gameId` **безвозвратно** удаляет строку игры (каскадом — лайки, комментарии, метрики). Артефакты, превью и upload-zip ставятся в очередь на очистку storage. Повторный `flumen-publish games publish` с тем же title создаёт **новую** игру с новым `gameId`. Publish во время удаления допустим: worker не переключит live-версию, если строки игры уже нет.

## Production

Деплой: [`infra/docker-compose.platform-prod.yml`](../infra/docker-compose.platform-prod.yml) + `bash scripts/deploy-platform-server.sh` (Postgres/Redis/Caddy/API/worker/web в Docker).

**Хранение игр:** только **Cloudflare R2** (`PLATFORM_RELEASE_STORAGE=r2`, upload + release buckets, `R2_*` keys). Docker volumes для upload/release **не используются** — опубликованные билды и zip-загрузки живут в R2; play origin `PLATFORM_PLAY_BASE_URL` (cookie-free).

Перед запуском: Google OAuth, SMTP, длинные `PLATFORM_AUTH_SECRET` / `PLATFORM_VISITOR_SECRET`, `node scripts/configure-platform-production-env.mjs` (упадёт без R2).

Legacy-игры импортируются только явным списком:

```bash
DATABASE_URL=... PLATFORM_DATABASE_URL=... pnpm import:platform:legacy game_1 game_2
```

Команда идемпотентна, копирует только опубликованный live build и записывает соответствие в `platform_legacy_imports`.
