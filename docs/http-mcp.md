# Flumen Games HTTP MCP

Endpoint: `https://games.flumen.tech/mcp` (Streamable HTTP, stateless).

## Connect ChatGPT

Create a custom MCP connection in ChatGPT's app/developer settings. Enter the endpoint above and choose OAuth. Client registration is automatic; a manually created client ID or secret is not required. Sign in to Flumen and approve the requested access. Refresh the connection's tools after server updates.

The server advertises four tools: `get_account`, `list_games`, `publish_game`, and `get_publish_status`. OAuth replaces CLI login/logout. Reading requires `games:read`; publishing requires `games:publish`. MCP tokens target `/mcp`, CLI tokens target `/api/games-upload`; neither audience substitutes for the other.

The account connection can be revoked in Flumen Studio's connected clients. Revoked clients remain blocked; reconnect using a new OAuth client registration.

## Publish

Supply exactly one of `archive` (ZIP attachment) or `files` (inline files). The attachment schema follows ChatGPT's file parameters: `{download_url, file_id, mime_type?, file_name?}`. `thumbnail` accepts the same file object, for PNG/JPEG/WebP. Inline files are `{path, content, encoding?: "utf8" | "base64"}` with a combined decoded limit of 10 MiB and 10,000 files. ZIP limits use `PLATFORM_MAX_ARCHIVE_BYTES` (default 1 GiB) and the existing expanded archive limits.

Supply `title` for a new game; use `gameId` to update your own existing game. Other metadata: `description`, `category`, `tags`, `engine`, `visibility`, optional `kind`. Visibility defaults to `public`; use `unlisted` for link-only access. ZIPs must contain the project at their root. `package.json` or `flumen.json` selects a source build; otherwise root `index.html` selects static hosting. `flumen.json` uses the existing client/server build pipeline and E2B sandbox.

Publication returns immediately with `gameId`, `status: "uploading"`, and the game's URL. Poll `get_publish_status` until `ready` or `failed`. The URL becomes playable when ready. A failed update preserves the previous playable artifact. The same input reuses the current in-flight or ready publication. Rotating a file's signed URL does not create a second job when its file ID is unchanged.

Downloads run in the worker, allow HTTPS only, and pin public IPs while retaining TLS hostname verification. Every redirect is checked. Caller credentials are never forwarded. Signed URLs and source content are private database inputs; job payloads in Redis contain only an ingest ID. Inputs are cleared on success, failure or supersession. Pending inputs expire after one hour. Each user can start 10 new MCP publications per hour.

## Deployment and recovery

Migration `0011_http_mcp.sql` is additive. Build `@flumen/shared`, `@flumen/platform-db`, `@flumen/platform-publish`, then the API and worker. Production Dockerfiles include the shared publishing package. Caddy routes `/mcp` to the existing API. No Terraform, DNS, runtime-node or npm package changes are required.

`platform_mcp_ingest_jobs` is the durable outbox. The worker reconciles pending records at startup and once per minute, restoring missing Redis jobs. An ingest reserves the game's generation before download; reconciliation cannot advance an unfinished ingest. Source checksum and detected project kind are committed before the existing publishing queue runs. Superseded generations cannot replace a newer game.

`node scripts/smoke-mcp.mjs` verifies the public endpoint, metadata, PKCE/DCR discovery, tool schemas and the anonymous authentication challenge.

Keep previous API/worker image IDs and Caddy configuration for rollback. After migration, rolling back the images is compatible with the additive table. Finish pending MCP ingests before removing the worker's new handler; retain the table and migration record.

## Verification

`pnpm test:games-upload` checks existing CLI behavior. `pnpm test:game-runtime` checks the existing server pipeline and gateway. `pnpm test:http-mcp` builds dependencies and tests MCP discovery, tool permissions, inputs and download address validation.

For full integration tests, start disposable PostgreSQL and Redis instances, migrate a database whose name includes `flumen_test`, then run:

```sh
PLATFORM_DATABASE_URL=postgresql://flumen:flumen@127.0.0.1:15434/flumen_test_mcp node scripts/migrate-platform.mjs
TEST_MCP_DATABASE_URL=postgresql://flumen:flumen@127.0.0.1:15434/flumen_test_mcp \
TEST_MCP_REDIS_URL=redis://127.0.0.1:16380 pnpm test:http-mcp
```

The integration suite exercises DCR, PKCE, consent, token refresh, audience separation, inline/ZIP/source publication, retry recovery, expired inputs, supersession, failed replacements, revocation and a complete CLI REST upload. ZIP download transport is supplied as a fixture in the integration suite; the production downloader separately enforces public address and TLS checks.

The final acceptance step is a real ChatGPT connection: sign in, publish a test game, poll for ready and open its URL. This requires access to the user's ChatGPT browser session.
