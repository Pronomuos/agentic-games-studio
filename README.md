# Flumen Games

Telegram-first platform: describe a game in chat, an AI agent builds it in a sandbox, you play the draft in the Mini App, then **Publish** with a title and share.

Repository: [github.com/Pronomuos/flumen-games](https://github.com/Pronomuos/flumen-games)

## How it works

1. User sends a prompt to the Telegram bot. One private conversation can contain many games; each request identifies its game explicitly.
2. The persistent **Chat Agent** stores the message in a durable inbox, answers simple questions directly, creates a game when asked, or delegates a change to that game's Builder queue. It runs OpenCode as a service on a persistent volume and does not create an E2B sandbox.
3. **Builder Worker** clones the game's `main` revision from internal Forgejo, creates a fresh E2B VM, sends only the working tree, and imports that game's previous Builder OpenCode session.
4. **OpenCode** edits sources in the sandbox; LLM calls go directly to your provider (Fireworks / OpenRouter). Progress and questions are returned to the Chat Agent asynchronously.
5. After a successful build, the worker validates the returned tree, creates a fast-forward Git commit, uploads **`dist`**, exports the OpenCode session, and updates the compact project context.
6. Inbox, activation, event mirror, usage, Git run trailers and Telegram outbox records make restarts and retries durable. New game creation is keyed to the source Telegram message, so retrying an agent turn returns the same game.
7. **Publish** in Telegram asks for a **game title**, then promotes draft → live (catalog / share links).

## Stack

| Layer | Tech |
| --- | --- |
| Monorepo | pnpm, Turborepo, TypeScript |
| API | Fastify, Telegram webhook / polling |
| Data | PostgreSQL, Redis, BullMQ, private Forgejo 15 LTS repositories |
| Agent | Persistent Chat OpenCode service; E2B Builder sandbox; Three.js template |
| Artifacts | Cloudflare R2 or local `data/releases` (`RELEASE_STORAGE`) |
| Client | Telegram Mini App, Colyseus multiplayer (optional) |
| Prod | Docker Compose on GCP VM, Caddy TLS |

## Quick start (local)

```bash
cp .env.example .env   # fill TELEGRAM_*, E2B_*, LLM_PROVIDER_* as needed
pnpm install
pnpm run setup:local   # postgres + redis + migrate
pnpm bootstrap:forgejo infra/docker-compose.yml # once; prints service tokens
pnpm build
pnpm dev               # api, chat-agent, worker, miniapp, multiplayer
```

To develop the Mini App against an isolated showcase catalog (without the API,
database or Telegram), run `pnpm dev:miniapp:mock`. The mock catalog and its
artwork live in `packages/mock_data` and are loaded only when
`VITE_USE_MOCK_DATA=true`; the regular build continues to use `VITE_API_URL`.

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

The persistent Chat Agent and the sandboxed Builder use separate providers:

```bash
# Primary Builder: Fireworks + DeepSeek V4.1 Flash
LLM_PROVIDER_API_KEY=fw_...
LLM_PROVIDER_BASE_URL=https://api.fireworks.ai/inference/v1
LLM_DEFAULT_MODEL=deepseek-v4p1-flash

# Chat Agent: OpenRouter + GLM 5.3 Flash
OPENROUTER_API_KEY=sk-or-...
CHAT_AGENT_MODEL=z-ai/glm-5.3-flash

# Optional visual subagent: OpenRouter + GPT-6.1 Sol. Disabled by default.
VISUAL_AGENT_ENABLED=false
VISUAL_AGENT_MODEL=openai/gpt-6.1-sol
VISUAL_AGENT_REASONING_EFFORT=medium
```

When enabled, the primary Builder decides whether a task needs the visual
subagent. The subagent can read the project but can only edit
`src/visual/**`; DeepSeek owns gameplay, integration, and the final build.

For direct Fireworks usage, Flumen injects the official Standard serverless
price of supported models into OpenCode. OpenCode combines that price with the
token usage returned by Fireworks and writes the resulting USD cost into each
assistant message; `usage_events` and Agent Credit charging continue to use
that native OpenCode cost. Production startup fails for an unpriced Fireworks
model instead of silently recording zero cost.

Set `FLUMEN_SKIP_OPENCODE=1` only if you want build-only tests without the agent.

E2B sandboxes must reach your LLM provider over the public internet (no in-repo LLM gateway).

Optional tracing: LangSmith via the official `@langchain/langsmith-opencode` plugin for both Chat and Builder agents (`TRACE_TO_LANGSMITH`, `LANGSMITH_API_KEY`). Both write to `LANGSMITH_PROJECT` by default. Root traces are named `Flumen · Chat Agent` and `Flumen · Builder Agent`, tagged by agent and environment, and carry product correlation fields such as `run_id`, `agent_instance_id`, `conversation_id`, `game_id`, activation reason/attempt and OpenCode session ID. Optional `LANGSMITH_CHAT_PROJECT` and `LANGSMITH_BUILDER_PROJECT` overrides can split them into separate projects.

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

## Flumen Platform (web catalog + clip feed)

Separate from the Telegram stack — see [docs/flumen-platform.md](docs/flumen-platform.md).

```bash
cp .env.platform.local.example .env.platform.local   # GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
pnpm install
pnpm setup:platform:local
pnpm dev:platform          # docker + platform-db build + web :5175, api :3200, worker
# or mock API only:
pnpm dev:platform:mock
```

**Local game files:** `PLATFORM_RELEASE_STORAGE=local` → `data/platform-uploads` and `data/platform-releases`. **Production platform** (`pnpm deploy:platform:vm`) requires **R2 only** — no Docker volumes for game artifacts; see [infra/env.platform-prod.example](infra/env.platform-prod.example).

**Auth:** Google OAuth via Better Auth (`/api/auth/*`). Email+code registration is **disabled** for now (legacy routes commented out in `platform-api`).

## Production deploy

Copy [infra/env.server.example](infra/env.server.example) → `.env` (secrets never committed).

| Command | Purpose |
| --- | --- |
| `pnpm run deploy` | Rsync + Docker build on GCP games VM |
| `pnpm run setup:vm` | First-time VM bootstrap |
| `pnpm run preflight:server` | Validate production `.env` |
| `pnpm e2b:template` | Rebuild E2B template (`flumen-game-sandbox`) |
| `pnpm e2b:template:creator` | Rebuild platform creator build template (`flumen-creator-build`) |

Yandex/GCP details: [infra/yandex/docs/STACK.md](infra/yandex/docs/STACK.md), [infra/gcp/](infra/gcp/).

**Release storage:** `RELEASE_STORAGE=r2` (default in server example) or `local` (artifacts under Docker volume / `data/releases`; workspace archives under `data/sources`).

### Repository rollout

Forgejo is internal-only in production. Run `pnpm bootstrap:forgejo` once after filling the temporary `FORGEJO_WRITE_PASSWORD` and `FORGEJO_READ_PASSWORD`; store the printed tokens as `FORGEJO_WRITE_TOKEN` and `FORGEJO_READ_TOKEN`, then remove the passwords. Start with `REPOSITORY_BACKEND=dual` so successful runs write Git and retain the legacy archive fallback. After verifying migrated games and backups, switch to `REPOSITORY_BACKEND=forgejo`. Backups include both the Forgejo database and `/data` volume.

### Publish a game built by an external agent

In the Telegram Mini App, **Create → Publish from your agent** creates a game draft and displays a one-time connection code. The user must approve the requesting device in the Mini App. A connected device can list that user's external games and upload a ready browser build, but it cannot make a game public. Only the user can preview and press **Publish**. Revoking the device in the Mini App disables further uploads.

Flumen Platform game uploads use `@flumen-publish/games` CLI **`flumen-publish`** (`login`, `whoami`, `games publish`, `games list`, `games status`, `logout`). Credentials: `~/.config/flumen/auth.json` or OS keyring; CI: `FLUMEN_TOKEN`.

Pass either a finished Web export directory with `index.html` at its root, or a source project with `package.json`. HTML/Three.js, Unity WebGL and Godot Web exports are supported. Source projects are built in the isolated build environment. The CLI rejects links, secrets and oversized trees; the Worker verifies SHA-256, safely extracts the archive, checks its entrypoint and referenced static assets, and atomically switches the game to the new files. A failed publication reports an actionable error and build log while the previous working version stays online.

Production setup additionally requires a public artifact bucket, a private upload bucket, and a cookie-free play origin. The R2 credentials must be able to put/get/delete objects in both buckets; the custom domain must serve the `games/` key prefix. The Mini App/API domains must never serve uploaded game HTML with application cookies.

## Monorepo layout

```
apps/api          Telegram webhook, REST, static releases
apps/chat-agent   Persistent conversational OpenCode service; src stays compact, assets/tools holds OpenCode tools
apps/worker       Builder orchestration in agent/, persistence in storage/, E2B adapters in sandbox/
apps/miniapp      Telegram WebApp player + catalog
apps/multiplayer  Colyseus server
apps/web          Platform web UI (feed, studio)
apps/platform-api Platform REST + Better Auth (Google, email OTP) + OAuth Games Upload
apps/platform-worker Platform email queue, game publish, artifact cleanup, trending
packages/platform-db Platform Postgres schema (Better Auth + social)
packages/db       Drizzle schema + repos; Chat/Builder control plane is grouped in repos/agents/
packages/queue    Server-only BullMQ queue names, policies and producers
packages/repository Forgejo API and safe simple-git operations
packages/games-publish (`@flumen-publish/games`, CLI `flumen-publish`) for external game uploads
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

### Multiplayer game servers

Source projects can include `flumen.json` to publish a browser client and an isolated Node.js 24 HTTP/WebSocket server together. Servers start on player demand and sleep after 15 idle minutes. See [game server hosting](docs/game-runtime.md) for the author contract, the Colyseus example, runtime VM setup, limits and validation. Hosting is disabled until the dedicated runtime is configured and checked.
