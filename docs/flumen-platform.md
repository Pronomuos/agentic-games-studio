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

### Размер плеера на странице creation

Для всех creations действует единое правило без настройки размера через CLI: на странице плеер имеет стандартный размер **960 × 540 CSS-пикселей**, одинаковый для всех игр и независимый от высоты окна. На узких экранах он пропорционально уменьшается до доступной ширины. В fullscreen плеер заполняет весь экран без внешних полей. При входе в fullscreen и выходе сохраняются тот же iframe, документ и игровая сессия; изменяется размер его окна. Тестовый плеер черновика вписывается в свою колонку с теми же пропорциями **16:9** и аналогично разворачивается на весь экран.

Игра должна обрабатывать `window.resize`: обновлять размер canvas, соотношение сторон камеры и расположение интерфейса, сохраняя текущую сцену и прогресс. Для Three.js нужно вызвать `renderer.setSize(width, height)`, обновить `camera.aspect = width / height` и `camera.updateProjectionMatrix()`. Пересоздавать игру, сцену или загружать страницу заново при изменении размера не нужно.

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

## CLI upload, drafts and manual publication

CLI/SDK version 3 uploads a private draft and returns `{ gameId, editorUrl, status: "draft" }`. The editor opens at `/workspace/worlds/:gameId/draft`; `--no-open` or global `--json` suppresses browser opening. The compatibility names `games publish` and `publishGame` also upload drafts. Old clients cannot bypass this server-side rule; use version 3 for the editor URL and versioned updates.

```bash
npx @flumen-publish/games@3 login
npx @flumen-publish/games@3 games upload --dir ./dist --title "My little creation"
npx @flumen-publish/games@3 games draft WORLD_ID
npx @flumen-publish/games@3 games update WORLD_ID --version VERSION --video ./preview.mp4
```

The upload transport remains `POST /api/games-upload/publish`, local `PUT .../games/:gameId/publish/archive` or a signed R2 upload, and `GET .../games/:gameId/publish`. Its `ready` status means the build is ready, not published. Source projects still build through the worker. Draft metadata is saved independently of published title, story, build and video.

Owner APIs: `GET/PATCH /api/{studio|games-upload}/games/:gameId/draft`; PATCH requires the current `version` and returns 409 `draft_conflict` for stale edits. `PUT .../draft/video` and `PUT .../draft/cover` require `X-Draft-Version`. The API checks video using ffprobe: MP4 H.264 or WebM VP8/VP9/AV1, up to 60 seconds and 100 MB. Invalid replacement media leaves the previous file and version intact. The API Docker image includes ffmpeg; local non-Docker API development needs ffprobe in PATH.

An owner browser cookie session can call `POST /api/studio/games/:gameId/draft/publish`; an owner CLI token with `games:publish` can call `POST /api/games-upload/games/:gameId/draft/publish`. Both require the explicitly reviewed positive integer `version`, reject changed generations, and use the same publication transaction. Publication requires a ready build, a title and a valid visibility (public or unlisted); description, cover and video are optional. Upload accepts title, description, category, tags, engine, cover and intended visibility in one command, populating the draft for review. It is idempotent for the same version. Published unlisted creations appear on the author’s public profile and open by link, but are excluded from Feed, Explore and search. Private creations remain owner-only. New drafts default to unlisted after publication; updates retain the intended audience unless upload explicitly supplies a new visibility. Drafts can be published without a video or cover.

Draft revisions live in `platform_games.draft_revision`. Files live under `drafts/` in the private upload bucket (local: uploads root). Exclude this prefix from automatic upload-expiration rules. Owner preview URLs contain a short-lived signature (30-60 minutes), never login credentials; the editor refreshes them. On production's separate play origin the sandbox can support ordinary creation asset loading; same-origin API development remains more restricted. The public asset endpoint rejects draft paths. Publishing copies files to the release bucket, then atomically switches public metadata. Failed builds and stale edits leave the live creation intact. Comments, likes and the creation ID remain attached to that creation.

The editor has no tags. Title is required (1–100 characters) and description is optional (up to 5,000 characters). CLI uploads require an explicit title, including updates; folder and archive names are never fallback titles. Both copied agent prompts require the author to explicitly confirm the title and whether to include a description before the agent writes these fields. The editor supports autosaved details, video upload/replacement, a video frame or image cover, testing/fullscreen, and a single review page containing details and visibility, with a two-step Upload → Review & publish indicator. The agreed details are shown for review and can be edited with Edit details; media uploads are compact optional actions. Agents can prepare and publish drafts. Before publication, copied prompts require explicit approval for the exact reviewed version and audience; metadata/upload approval does not count as publication approval. Browser recording is outside this version. Public cards preview video muted on hover/expansion, with image covers retained for older creations.

Mock examples: `/workspace/worlds/world-cli-garden-draft/draft` and `/workspace/worlds/world-ship-study/draft`. Draft changes and files persist in this browser's IndexedDB.

Checks: `pnpm test`; SDK checks use `node --import tsx --test tests/games-upload.test.mjs tests/game-publish.test.mjs tests/cli-auth.test.mjs tests/platform-env.test.mjs`. Run the integration test only against a migrated local database containing `flumen_test` in its name:

```bash
RUN_WORLD_DRAFTS_INTEGRATION=1 TEST_PLATFORM_DATABASE_URL=postgresql://.../flumen_test_drafts \
  node --experimental-test-module-mocks --import tsx --test tests/world-drafts.integration.mjs
RUN_WORLD_DRAFTS_BROWSER=1 PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
  node --test tests/world-drafts.browser.mjs
```

The integration check exercises real PostgreSQL, HTTP, JWT verification, private files, ffprobe and the build worker. Redis delivery is replaced with synchronous worker invocation; browser cookie-session lookup uses a test adapter. Deploy API/worker/web with migration `0012_world_drafts.sql` before releasing CLI 3.0.0. Production deployment and npm publication are separate release steps.

## Creator Studio: удаление игры

`DELETE /api/studio/games/:gameId` **безвозвратно** удаляет строку игры (каскадом — лайки, комментарии, метрики). Артефакты, превью и upload-zip ставятся в очередь на очистку storage. Повторный `flumen-publish games publish` с тем же title создаёт **новую** игру с новым `gameId`. Publish во время удаления допустим: worker не переключит live-версию, если строки игры уже нет.

## Production

Деплой: [`infra/docker-compose.platform-prod.yml`](../infra/docker-compose.platform-prod.yml) + `bash scripts/deploy-platform-server.sh` (Postgres/Redis/Caddy/API/worker/web в Docker).

Game assets and signed draft previews have a separate limit of 2,000 requests per minute per client; API routes retain their existing limits. `PLATFORM_TRUSTED_PROXY_CIDRS` is empty by default. Production Compose sets it to the current Docker frontend subnet, `172.19.0.0/16`; override it if that subnet changes (inspect `flumen-platform-prod_frontend`). Only the immediate peer in that CIDR is trusted; earlier forwarded hops are ignored. Keep the API port internal and expose it through Caddy. Run `node --import tsx --test tests/asset-rate-limit.test.mjs` to check asset/API isolation, client separation, proxy spoofing, private paths and the retained asset limit.

The worker streams up to eight artifact files to R2 concurrently and includes file count, byte count and upload duration in the build log (`[artifact-upload]`). On the first upload error it stops scheduling new files and waits for started requests to settle before staging cleanup. The generation prefix is recorded before uploading, so partially uploaded artifacts are also cleaned up. The previous live revision is still switched only after the entire upload and final generation check succeed. Tests: `node --import tsx --test tests/artifact-upload.test.mjs tests/game-publish.test.mjs`.

**Хранение игр:** только **Cloudflare R2** (`PLATFORM_RELEASE_STORAGE=r2`, upload + release buckets, `R2_*` keys). Docker volumes для upload/release **не используются** — опубликованные билды и zip-загрузки живут в R2; play origin `PLATFORM_PLAY_BASE_URL` (cookie-free).

Перед запуском: Google OAuth, SMTP, длинные `PLATFORM_AUTH_SECRET` / `PLATFORM_VISITOR_SECRET`, `node scripts/configure-platform-production-env.mjs` (упадёт без R2).

### Game sharing and X Player Cards

Share is available in creation pages, Feed and Explore as well as the legacy clip player. Share → **Post on X** opens the X composer with `/share/<gameId>`. Posting is confirmed by the user in X; no X API token is needed. **Copy link** copies the same public URL.

The API server renders share metadata directly into HTML for crawlers. Player cards use a landscape 640 × 360 viewport. `/embed/<gameId>` serves a compact Flumen player. Both routes accept public/unlisted games with a published artifact and reject private/missing games. Game code loads only after **Play**, and that click records a play through the existing deduplicated endpoint. **Expand** requests fullscreen on the existing player, preserving its running iframe. Where an outer iframe denies fullscreen, it opens a standalone player in a new tab; game state is not transferred between tabs. Standalone mobile browsers without fullscreen support use an expanded viewport.

`PLATFORM_X_PLAYER_CARDS_ENABLED=true` adds experimental `twitter:card=player` metadata when a thumbnail exists. Set it to `false` for an ordinary image card. X decides whether to render a Player Card: metadata alone does not guarantee inline gameplay, approval, or support across clients. Historical Player Card rules limited the format to linear video/audio and excluded games; do not treat the experiment as an officially supported game integration. Validate a real HTTPS URL in X on desktop/mobile before announcing inline support. Localhost cannot be crawled by X.

The app domain proxies `/share/*` and `/embed/*` to platform-api. Builds continue to run on the current per-release isolated play origin where configured, with the legacy play origin as fallback; its CSP permits the app and explicitly listed X ancestors so the nested iframe can load. The player sends no auth tokens to game code. Share HTML is not cached so a visibility change is checked on the next request. An already running iframe is not revoked mid-session.

Legacy-игры импортируются только явным списком:

```bash
DATABASE_URL=... PLATFORM_DATABASE_URL=... pnpm import:platform:legacy game_1 game_2
```

Команда идемпотентна, копирует только опубликованный live build и записывает соответствие в `platform_legacy_imports`.

Multiplayer runtime hosting is documented in `docs/game-runtime.md`; OAuth HTTP MCP publishing is documented in `docs/http-mcp.md`. Both transports use the shared `@flumen/platform-publish` service. CLI uploads remain private drafts until the author publishes in the editor or authorizes `games publish <id> --version <reviewed-version>`.
