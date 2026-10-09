# @flumen-publish/games

CLI and SDK for publishing games to Flumen Platform. One command creates or reuses the game, uploads, builds when needed, validates, publishes, and waits for the public URL.

```bash
npx -y @flumen-publish/games login
flumen-publish whoami
flumen-publish games publish --dir ./dist --title "My Game"
flumen-publish games publish --source . --title "My Source Game"
flumen-publish games status GAME_ID
flumen-publish logout
```

Successful output is only `{ gameId, publicUrl, status: "ready" }`; failed builds include the cause, corrective action, and build log.

## Environment

| Variable | Purpose |
|----------|---------|
| `FLUMEN_API_URL` | Platform API origin (default `https://games.flumen.tech`) |
| `FLUMEN_GAMES_UPLOAD_RESOURCE_URL` | OAuth resource for tokens (default `${FLUMEN_API_URL}/api/games-upload`) |
| `FLUMEN_CLI_CLIENT_ID` | First-party OAuth client id (default `flumen-cli`) |
| `FLUMEN_TOKEN` / `--token` | Bearer token for CI (overrides stored login) |
| `FLUMEN_TOKEN_STORAGE` | `auto` (keyring then file), `file`, or `keyring` |
| `FLUMEN_CLI_ALLOW_DCR=1` | Dev only: dynamic client registration instead of fixed client id |

Credentials: `~/.config/flumen/auth.json` or OS keyring (`com.flumen.flumen-publish`).

After upgrading from `@flumen-publish/games-publish`, `@flumen/games-upload`, or older builds, run `flumen-publish logout` once and `flumen-publish login` again.

## npm

Publish under the **`@flumen-publish`** org:

```bash
npm login
pnpm --filter @flumen-publish/games publish --access public
```
