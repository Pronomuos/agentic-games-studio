# Flumen Games HTTP MCP

Endpoint: `https://games.flumen.tech/mcp` (Streamable HTTP, stateless).

## Connect ChatGPT

Create a custom MCP connection in ChatGPT's app/developer settings. Enter the endpoint above and choose OAuth. Client registration is automatic; a manually created client ID or secret is not required. Sign in to Flumen and approve the requested access. Refresh the connection's tools after server updates.

The server advertises `get_account`, `list_games`, `upload_world`, `prepare_world_upload`, `complete_world_upload`, `get_publish_status`, `get_world_draft`, `update_world_draft`, and `publish_world_draft`. The legacy `publish_game` tool remains an alias for `upload_world`; it no longer publishes directly. OAuth replaces CLI login/logout. Reading requires `games:read`; publishing requires `games:publish`. MCP tokens target `/mcp`, CLI tokens target `/api/games-upload`; neither audience substitutes for the other.

The account connection can be revoked in Flumen Studio's connected clients. Revoked clients remain blocked; reconnect using a new OAuth client registration.

## Publish

The full project limits match CLI: **1 GiB ZIP, 15,000 files, 2 GiB expanded** by default. Configure `PLATFORM_MAX_ARCHIVE_BYTES`, `PLATFORM_MAX_FILES` and `PLATFORM_MAX_EXTRACTED_BYTES`; production Compose passes them to API and worker. `get_account` exposes active `uploadLimits`. These defaults use [Vercel Pro's 1 GB / 15,000 source-file limits](https://vercel.com/docs/limits) as a reference. [Railway's CLI](https://github.com/railwayapp/cli/blob/master/src/controllers/upload.rs) uploads a separate compressed archive; its current public documentation does not establish a universal numeric upload allowance.

For projects on local disk, use **prepare_world_upload** with normal metadata, `kind`, and the local ZIP's `sha256` and exact `sizeBytes`. Create and hash the ZIP locally; never put ZIP bytes or base64 assets in model context. The tool reserves a private draft and returns `gameId`, `generation`, limits and an `upload` descriptor. Stream the ZIP directly to `upload.url` with its returned headers, without a Flumen bearer token. The URL expires after 15 minutes and is signed for the declared Content-Length. Never log or share it. Then call **complete_world_upload** with `gameId` and `generation`, poll status and obtain the preview. Completion checks ownership, generation and stored size; the worker checks SHA-256 and all existing archive validations. Repeated preparation reuses the generation and refreshes the URL; repeated completion is safe. Direct transfers use metadata-only quota receipts and share the ten-new-MCP-uploads-per-user-per-hour allowance. Without R2 this path returns `direct_upload_unavailable`; ZIP attachments and inline files still work.

The 10 MiB inline limit and 16 MiB JSON request limit are control-message limits, not a limit on game size. Inline files are for small text-only projects; use a ZIP attachment or direct upload for binary assets and large games. The tool descriptions and schemas advertise this distinction.

Supply exactly one of `archive` (ZIP attachment) or `files` (inline files). The attachment schema follows ChatGPT's file parameters: `{download_url, file_id, mime_type?, file_name?}`. `thumbnail` accepts the same file object, for PNG/JPEG/WebP. Inline files are `{path, content, encoding?: "utf8" | "base64"}` with a combined decoded limit of 10 MiB and 15,000 files. ZIP limits use `PLATFORM_MAX_ARCHIVE_BYTES` (default 1 GiB) and the existing expanded archive limits.

Supply an author-confirmed `title` for every upload, including updates; use `gameId` to update your own existing creation. Confirm whether the author wants a description (optional, at most 5,000 characters). Other metadata: `description`, `category`, `tags`, `engine`, `visibility`, optional `kind`. New drafts default to `unlisted`. Omitting visibility on an update preserves the draft/live audience. `unlisted` means accessible by link and on the author’s profile, but excluded from feeds and search. ZIPs may contain the project at their root or inside a single outer folder, as in GitHub downloads. Flumen removes one unambiguous project wrapper after validating all original paths and archive limits. `package.json` or `flumen.json` selects a source build; otherwise root `index.html` selects static hosting. `flumen.json` uses the existing client/server build pipeline and E2B sandbox.

`upload_world` returns immediately with `gameId`, `status: "uploading"`, `draft: true`, `publicUrl: null`, and `editorUrl`. Poll `get_publish_status` until `ready` or `failed`. Ready means the private draft build is ready, not public. `get_world_draft` returns the exact current version, signed playable preview, metadata, audience, video and cover. Preview links expire; obtain a fresh DTO when needed. Existing live content and metadata stay unchanged during draft uploads and edits.

Default Vite builds use `npm run build -- --base=./` for versioned game paths. Custom project build commands are preserved. External script/style/font CDN imports are restricted by the existing game-origin CSP; include dependencies in the game bundle. This is independent of whether the upload/build status is ready: verify the actual preview in a browser.

`update_world_draft` accepts `gameId`, the current `version`, and either metadata (`title`, `description`, `visibility`) or one attachment (`video` or `thumbnail`). Send metadata and media in separate calls. Attachments use the same file schema; video must be MP4 H.264 or WebM VP8/VP9/AV1, up to 60 seconds and 100 MiB, cover up to 10 MiB. The API downloads securely and validates actual media using ffprobe before changing the revision. A failed replacement retains the existing media. Each edit returns a new version; a stale version fails with `draft_conflict`.

To publish, show the author the final draft fields, video and audience, and obtain explicit approval of that exact version. Call `publish_world_draft` with `gameId` and the reviewed `version`. It uses the same service as CLI and Studio, requires a ready build and video, and returns `publicUrl`. Approval to upload or edit is not publication approval. If the revision changes, re-read and obtain approval again. The same input reuses the current in-flight or unpublished ready draft. Rotating a file’s signed URL does not create a second job when its file ID is unchanged.


Attachment downloads run in the worker, allow HTTPS only, and pin public IPs while retaining TLS hostname verification. Every redirect is checked. Caller credentials are never forwarded. Signed URLs and source content are private database inputs; job payloads in Redis contain only an ingest ID. Inputs are cleared on success, failure or supersession. Pending inputs expire after one hour. Each user can start 10 new MCP publications per hour.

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

The suite also tests metadata-only descriptors at 1 GiB, direct ZIPs above 10 MiB, signed Content-Length, retries, shared quota and checksum-failure preservation. It exercises DCR, PKCE, consent, token refresh, audience separation, inline/ZIP/source publication, retry recovery, expired inputs, supersession, failed replacements, revocation and a complete CLI REST upload. Reviewed-draft publication, version conflicts, live-content preservation, and private covers are tested alongside existing authorization and ingestion checks. ZIP download transport is supplied as a fixture in the integration suite; the production downloader separately enforces public address and TLS checks.

The final acceptance step is a real ChatGPT connection: sign in, publish a test game, poll for ready and open its URL. This requires access to the user's ChatGPT browser session.

### Tool name compatibility

The deployed `upload_game`, `prepare_game_upload`, `complete_game_upload`, `get_game_draft`, `update_game_draft` and `publish_game_draft` tools also accept their earlier `world` names. `publish_game` remains an upload-only compatibility alias. Both names use identical input schemas, OAuth permissions and handlers. Public copy calls hosted projects creations; publication requires author approval of the reviewed version, and video is optional.
