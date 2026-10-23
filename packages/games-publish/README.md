# Flumen Publish CLI

**Publish browser games to Flumen with one CLI command.**

Sign in once, publish from your terminal, get a public play URL on [games.flumen.tech](https://games.flumen.tech).

## Install

No global install required:

```bash
npx --package=@flumen-publish/games@latest flumen-publish --help
```

Optional global install (command **`flumen-publish`**):

```bash
npm install -g @flumen-publish/games
flumen-publish --help
```

Requires **Node.js 20+**.

## Quick start

```bash
# 1. Sign in (opens the browser)
flumen-publish login

# 2. Publish a built folder (must contain index.html)
flumen-publish games publish --dir ./dist --title "My Game"
```

Use `npx --package=@flumen-publish/games flumen-publish …` if the CLI is not installed globally.

Output is JSON, for example:

```json
{
  "gameId": "…",
  "publicUrl": "https://share-games.flumen.tech/games/…/…/index.html",
  "status": "ready"
}
```

## Publish

| Mode | Command | When to use |
|------|---------|-------------|
| **Static build** | `games publish --dir <folder> --title "…"` | You already ran `npm run build`; folder has `index.html`. |
| **Source project** | `games publish --source <folder> --title "…"` | Flumen installs deps and runs the project build on the server. |
| **ZIP** | `games publish --archive game.zip --title "…"` | Pre-packaged upload. |

Common options:

```bash
flumen-publish games publish --dir ./dist \
  --title "My Game" \
  --description "Short blurb" \
  --category "arcade" \
  --engine threejs \
  --thumbnail ./cover.png \
  --visibility public
```

- **`--game <id>`** — update an existing game instead of creating by title.
- **`--visibility`** — `public` (default) or `unlisted`.

Run `flumen-publish games publish --help` for the full list.

Folders like `node_modules`, `.git`, and `.turbo` are excluded from uploads automatically.

## Multiplayer servers

Publish the browser client and a Node.js 24 HTTP/WebSocket server together with `--source`. Add `flumen.json` at the project root; each directory contains its own `package.json`:

```json
{
  "version": 1,
  "client": { "rootDirectory": "client", "outputDirectory": "dist" },
  "server": { "rootDirectory": "server", "startCommand": "npm start", "healthPath": "/health" }
}
```

```bash
flumen-publish games publish --source ./my-game --title "Together"
```

The server listens on `0.0.0.0:$PORT` and returns HTTP 200 at its health path. The browser obtains its server URL from `await window.Flumen.ready`; call `window.Flumen.reconnect()` after a disconnect. Set database credentials and other secrets in Studio, rather than uploading `.env` files. Hosting must be enabled on the target Flumen instance. An example is available in the Flumen repository under `templates/multiplayer`.

## Commands

```bash
flumen-publish login              # Browser sign-in (device flow)
flumen-publish whoami             # Current account
flumen-publish logout             # Clear saved credentials

flumen-publish games list         # Your games (JSON)
flumen-publish games publish …    # Upload, build if needed, publish
flumen-publish games status <id>  # Latest publish status for a game
```

Global flags (before the command):

- **`--json`** — machine-readable messages where supported (e.g. login).
- **`--token <jwt>`** — use a token instead of saved login (pipelines).

`login` stores credentials in **`~/.config/flumen/auth.json`** or the OS keyring. Production API defaults to **`https://games.flumen.tech`** — nothing to configure for the usual flow.

---

**Maintainers:** from repo root, `pnpm publish:games` (publishes `@flumen-publish/games`).
