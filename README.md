# Flumen Games

Telegram-first platform: describe a game in chat, an AI agent builds it in a sandbox, you play the draft in the Mini App, then **Publish** with a title and share.

Repository: [github.com/Pronomuos/flumen-games](https://github.com/Pronomuos/flumen-games)

## How it works

1. User sends a prompt to the Telegram bot (one active game per chat).
2. **Worker** creates a fresh E2B VM, restores the last successful **workspace archive** for that `game_id` (or seeds the Three.js template on first run).
3. **OpenCode** edits sources in the sandbox; LLM calls go directly to your provider (Fireworks / OpenRouter) via `OPENAI_*` on `opencode serve`.
4. After a successful build, the worker uploads **`dist`** as a release and saves a **workspace tarball** (`sources/{gameId}/workspace.tar.gz`) for the next iteration.
5. Failed runs do not overwrite the workspace archive.
6. **Publish** in Telegram asks for a **game title**, then promotes draft → live (catalog / share links).

## Stack

| Layer | Tech |
| --- | --- |
| Monorepo | pnpm, Turborepo, TypeScript |
| API | Fastify, Telegram webhook / polling |
| Data | PostgreSQL, Redis, BullMQ |
| Agent | E2B sandbox, OpenCode, Three.js (Vite) template |
| Artifacts | Cloudflare R2 or local `data/releases` (`RELEASE_STORAGE`) |
| Client | Telegram Mini App, Colyseus multiplayer (optional) |
| Prod | Docker Compose on GCP VM, Caddy TLS |

## Quick start (local)

```bash
cp .env.example .env   # fill TELEGRAM_*, E2B_*, LLM_PROVIDER_* as needed
pnpm install
pnpm run setup:local   # postgres + redis + migrate
pnpm build
pnpm dev               # api, worker, miniapp, multiplayer
```

**Dev agent run without Telegram:**

```bash
curl -X POST http://localhost:3000/dev/agent-run \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Сделай простую 2D игру на three.js"}'

# when the worker finishes:
curl http://localhost:3000/dev/games/<gameId>
# Mini App: http://localhost:5174/?startapp=game_<id>
```

### LLM (OpenCode in sandbox)

OpenCode uses an OpenAI-compatible API. Configure **one** of:

```bash
# Fireworks (typical prod)
LLM_PROVIDER_API_KEY=fw_...
LLM_PROVIDER_BASE_URL=https://api.fireworks.ai/inference/v1
LLM_DEFAULT_MODEL=glm-5p3-flash

# Or OpenRouter
OPENROUTER_API_KEY=sk-or-...
LLM_PROVIDER_BASE_URL=https://openrouter.ai/api/v1
LLM_DEFAULT_MODEL=google/gemini-3.8-flash
```

Set `FLUMEN_SKIP_OPENCODE=1` only if you want build-only tests without the agent.

E2B sandboxes must reach your LLM provider over the public internet (no in-repo LLM gateway).

Optional tracing: LangSmith via `@langchain/langsmith-opencode` in the game template (`TRACE_TO_LANGSMITH`, `LANGSMITH_API_KEY`).

### Telegram (local)

1. [@BotFather](https://t.me/BotFather) → `/newbot` → put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` in `.env`.
2. `TELEGRAM_POLLING=1`, restart `pnpm dev`, message the bot (e.g. «Сделай Snake»).
3. For **Play** / Mini App buttons you need HTTPS:

```bash
pnpm tunnel:miniapp   # MINIAPP_PUBLIC_URL in .env
pnpm tunnel           # API_PUBLIC_URL for E2B callbacks if needed
```

Configure BotFather **Menu Button** → Mini App URL = your `MINIAPP_PUBLIC_URL`.

Production uses webhook (`TELEGRAM_POLLING=0`, `pnpm telegram:webhook` or deploy script).

## Production deploy

Copy [infra/env.server.example](infra/env.server.example) → `.env` (secrets never committed).

| Command | Purpose |
| --- | --- |
| `pnpm run deploy` | Rsync + Docker build on GCP games VM |
| `pnpm run setup:vm` | First-time VM bootstrap |
| `pnpm run preflight:server` | Validate production `.env` |
| `pnpm e2b:template` | Rebuild E2B template (`flumen-game-sandbox`) |

Yandex/GCP details: [infra/yandex/docs/STACK.md](infra/yandex/docs/STACK.md), [infra/gcp/](infra/gcp/).

**Release storage:** `RELEASE_STORAGE=r2` (default in server example) or `local` (artifacts under Docker volume / `data/releases`; workspace archives under `data/sources`).

## Monorepo layout

```
apps/api          Telegram webhook, REST, static releases
apps/worker       BullMQ consumer, E2B, OpenCode, R2/local uploads
apps/miniapp      Telegram WebApp player + catalog
apps/multiplayer  Colyseus server
packages/db       Drizzle schema + repos
packages/shared   IDs, jobs, R2 keys, LLM env helpers
packages/telegram Messages + inline keyboards
templates/threejs Default game template copied into sandbox
infra/            Docker Compose, Caddy, E2B Dockerfile, Terraform
```

## Tests

```bash
pnpm test
pnpm run test:agent-pipeline   # template build smoke (no LLM)
```

## License

Private / all rights reserved unless otherwise noted in the repository.
