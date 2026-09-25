# Flumen E2B sandbox template

We extend E2B’s official **[`opencode`](https://e2b.dev/docs/agents/opencode)** template (OpenCode preinstalled, correct `user`, permissions) and add:

- `/home/user/template/threejs` (with `pnpm install` at build time)
- `/home/user/workspace/AGENTS.md` for the agent (matches E2B `opencode` layout)

## Build (recommended)

From repo root, with `E2B_API_KEY` in `.env` or env:

```bash
pnpm install
pnpm run e2b:template
```

This runs `infra/e2b/build.ts` (`Template().fromTemplate("opencode")` + copies).

Set `E2B_TEMPLATE_ID=flumen-game-sandbox` in `.env` (or the name you pass via `E2B_TEMPLATE_NAME`).

## Legacy Dockerfile

`infra/e2b/Dockerfile` is kept as fallback:

```bash
pnpm run e2b:template:docker
```

## Plain `opencode` template (no game templates)

For experiments only — worker still expects `/template/threejs`:

```bash
E2B_TEMPLATE_ID=opencode
```

Use the custom `flumen-game-sandbox` build for real agent runs.
