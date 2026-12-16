# Agentic Games Studio

Agentic Games Studio is a platform for building, previewing, and sharing interactive 3D projects and browser games with AI agents.

## Agent architecture

```mermaid
flowchart TD
    Chat["Chat Agent"] -->|Brief via BullMQ| Builder["Builder Agent"]
    Builder -->|Progress and result| Chat
    Builder -->|Runs OpenCode| Sandbox["E2B sandbox"]
    Source["Git revision or workspace archive"] -->|Restore files| Sandbox
    Session["Saved OpenCode session"] -->|Resume| Sandbox
```

- The **Chat Agent** turns a request into an implementation brief. For an existing project it reads the project context and can inspect repository files before delegating. [Chat Agent](apps/chat-agent)
- The **Builder Agent** implements changes in a fresh E2B sandbox and feeds build errors back to OpenCode for bounded repair attempts. It can delegate Three.js visual work to a **Visual Designer** with edits scoped to `src/visual/`. [Builder Agent](apps/worker/src/agent)
- The builder restores the project files and the saved OpenCode session independently. If the session is unavailable, it reconstructs context from the project summary and recent agent events in PostgreSQL. Forgejo stores versioned source when configured. [Context recovery](apps/worker/src/agent/runtime.ts)
- PostgreSQL records runs and events, and BullMQ dispatches work and completion notifications. Pending work can be requeued after a restart. LangSmith tracing is configurable for both agents. [Queue recovery](apps/chat-agent/src/background.ts)

## Platform architecture

| Decision | Implementation |
| --- | --- |
| Share publishing and project detection | Fastify exposes REST and MCP. The TypeScript CLI and API share build detection rules for static exports and source projects. `studio.json` supplies explicit build settings. |
| Isolate builds and preview versions | A BullMQ worker validates uploads, builds source in E2B in production, and stores versioned artifacts in object storage. Signed previews let creators test drafts while the existing release remains live. |
| Stream large uploads directly | CLI and MCP can send ZIPs to object storage using signed upload URLs. Build progress, logs, and preview checks are available through both interfaces. |
| Support multiplayer servers | `studio.json` can describe a browser client and an isolated Node.js HTTP/WebSocket server. [Game server hosting](docs/game-runtime.md) |

The web app uses React and TypeScript. Better Auth handles sign-in, and publication state is stored in PostgreSQL. See [build diagnostics](docs/publish-preview-build.md) and [CDN delivery](docs/gcp-game-cdn.md).

## Usage

### Web Studio

Open **Publish a creation** in Studio. Upload a browser-ready ZIP with `index.html` at its root, add the HTTPS link to a project you already host, or choose **Copy instructions for AI** to publish with your coding assistant. The catalog and feed let you explore other creators’ work.

### CLI and SDK

The `@agentic-games-studio/publish` package provides the `studio-publish` command and a TypeScript SDK. To use the CLI from a local checkout, run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentic-games-studio/publish build
STUDIO_CLI=packages/games-publish/dist/cli.js
node "$STUDIO_CLI" games inspect ./my-project
node "$STUDIO_CLI" login
node "$STUDIO_CLI" games upload ./my-project --title "My creation"
```

The CLI detects source projects and browser exports. Use `--dir ./dist` for a ready export, `--source ./my-project` to request a build, or `--archive ./project.zip` to send an existing ZIP. Upload returns the draft’s preview and editor URLs. Use `games status GAME_ID` and `games check GAME_ID` to check the build and preview. Publish in Studio or use `games publish GAME_ID --version REVIEWED_VERSION` after reviewing the draft.

For programmatic access, the SDK exports `uploadWorld`, `getWorldDraft`, `updateGame`, and `publishWorldDraft`. See the [CLI and SDK guide](packages/games-publish/README.md).

### MCP

In ChatGPT or another MCP client, add [the Studio endpoint](https://games.flumen.tech/mcp) with **Streamable HTTP** and **OAuth**. Sign in and approve access to your projects. An agent can then inspect a build plan, upload files, check the preview, and publish a reviewed revision.

| Task | MCP tools |
| --- | --- |
| Inspect a project | `get_build_plan` |
| Upload a draft | `upload_game` for attachments or inline files, or `prepare_game_upload` and `complete_game_upload` for direct ZIP transfer |
| Follow a build | `get_publish_status`, `get_game_logs` |
| Check a preview | `get_game_draft`, `check_game_preview` |
| Publish a reviewed revision | `publish_game_draft` |

See the [HTTP MCP guide](docs/http-mcp.md) for tool inputs and upload limits.

## Local development

Use Node.js 20 or later and pnpm 9. To run Studio with mock data, install dependencies and run `pnpm dev:platform:mock`. For the full publishing stack, use Docker Compose and run these commands.

```bash
cp .env.platform.local.example .env.platform.local
pnpm install --frozen-lockfile
pnpm setup:platform:local
pnpm dev:platform
```

Studio runs at [localhost:5175](http://localhost:5175) and the API at [localhost:3200](http://localhost:3200). Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.platform.local` to enable Google sign-in. See [local setup and deployment](docs/platform.md) for environment options.

## Tests

```bash
pnpm test:agent-pipeline
pnpm test:games-upload
pnpm test:http-mcp
pnpm test:publish-resilience
```

## License

This project is licensed under the [MIT License](LICENSE).
