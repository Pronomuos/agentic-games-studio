# @flumen-publish/games

CLI and SDK for uploading interactive worlds to Flumen. Version 3 uploads a **private draft**, builds and validates it, then opens its editor. The author adds a title, personal story and video preview, tests the world, and clicks **Publish world**. Updating an existing world also creates a draft: its live build, text and public link remain available until publication.

```bash
npx @flumen-publish/games@3 login
npx @flumen-publish/games@3 games upload --dir ./dist --title "My little world"
npx @flumen-publish/games@3 games upload --source . --title "A garden"
npx @flumen-publish/games@3 games upload --game WORLD_ID --dir ./dist --title "My world" --no-open
npx @flumen-publish/games@3 games draft WORLD_ID
npx @flumen-publish/games@3 games update WORLD_ID --version 2 --description "What I made and wanted to share."
npx @flumen-publish/games@3 games update WORLD_ID --version 3 --video ./walkthrough.mp4
npx @flumen-publish/games@3 games update WORLD_ID --version 4 --thumbnail ./cover.png
```

A non-empty `--title` (up to 100 characters) is required for every upload, including updates. Folder and archive names are never used as fallback titles. The description is optional, may be empty, and is limited to 5,000 characters. Agents must ask the author to confirm the title and whether to include a description, and wait for an explicit answer before uploading or changing either field.

The upload result is `{ gameId, editorUrl, status: "draft" }`. `--no-open` and global `--json` suppress browser opening. If opening fails, the editor URL is still printed. A draft's default audience after publication is **Anyone with the link**. Uploading an update preserves the live audience. The CLI has no command to publish a prepared draft.

Video: MP4 with H.264 or WebM (VP8/VP9/AV1), up to 60 seconds and 100 MB; the server checks the actual file. A failed video replacement keeps the previous video. PNG/JPEG/WebP covers are optional; the editor can use a video frame as the cover. `games draft` returns the current version; updates use that version to reject conflicts instead of overwriting newer work.

SDK exports `uploadWorld`, `getWorldDraft` and `updateGame`. The compatibility names `publishGame` and `games publish` also **upload a draft**; they no longer publish or return `publicUrl`. This is a breaking change from version 2. Old clients cannot bypass the draft workflow on the updated server; upgrade to version 3 to use the editor URL and versioned updates. Keep `gameId` for subsequent uploads so the world link, reactions and comments remain together.

## Environment

| Variable | Purpose |
|----------|---------|
| `FLUMEN_API_URL` | Platform API origin (default `https://games.flumen.tech`) |
| `FLUMEN_GAMES_UPLOAD_RESOURCE_URL` | OAuth resource (default `${FLUMEN_API_URL}/api/games-upload`) |
| `FLUMEN_CLI_CLIENT_ID` | First-party OAuth client id (`flumen-cli`) |
| `FLUMEN_TOKEN` / `--token` | Bearer token for CI, overrides saved login |
| `FLUMEN_TOKEN_STORAGE` | `auto`, `file`, or `keyring` |
| `FLUMEN_CLI_ALLOW_DCR=1` | Dev only: dynamic client registration |

Credentials live in `~/.config/flumen/auth.json` or the OS keyring (`com.flumen.flumen-publish`). Neither credentials nor bearer tokens are placed in editor URLs or copied instructions.

## Release

Deploy API, worker and web with migration `0012_world_drafts.sql` before distributing version 3. The platform API image now includes ffprobe (ffmpeg package). Publishing the npm package is a separate release step:

```bash
pnpm --filter @flumen-publish/games publish --access public
```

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
flumen-publish games upload --source ./my-game --title "Together"
```

The server listens on `0.0.0.0:$PORT` and returns HTTP 200 at its health path. The browser obtains its server URL from `await window.Flumen.ready`; call `window.Flumen.reconnect()` after a disconnect. Set database credentials and other secrets in Studio, rather than uploading `.env` files. Hosting must be enabled on the target Flumen instance. An example is available in the Flumen repository under `templates/multiplayer`.
