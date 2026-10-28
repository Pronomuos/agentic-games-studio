# Preview and build diagnostics

CLI 3.1.0 and HTTP MCP 2.3.0 return `previewUrl` and `previewExpiresAt` with a ready private draft. URLs are signed, expire after approximately 30–60 minutes, and can be refreshed through authenticated publish status. Ready describes artifact validation, not successful gameplay; `readiness.automatedLaunchCheck` remains `not_run` until a browser check is implemented.

`flumen-publish games inspect [folder]` inspects without authentication or upload. `games upload [folder] --title ...` detects browser exports or source projects; explicit `--dir`, `--source`, `--archive`, and `--kind` remain available. The worker and CLI share the package-manager/build-plan implementation. MCP `get_build_plan` accepts metadata only. Explicit flumen.json client settings win. Multiple lockfiles produce a warning and deterministic selection.

Publish status includes persisted `progress`: phase, phase timestamps, timings, build plan, file/byte counts, dependency warnings and error phase. CLI prints changing phases on stderr, preserving JSON output. `games logs <id> --type build|runtime` and MCP `get_game_logs` expose only the owner's retained log tail. Runtime logs are from the active server version. A new upload resets progress; worker writes remain guarded by publication generation.

The E2B builder sends the validated source ZIP once, checks its SHA-256, safely extracts it inside the sandbox, builds, and receives one checked result ZIP. Its upload uses the SDK's upload URL with Node's disk-backed Blob: SDK files.write in the installed version materializes the entire stream in memory. Result downloads are bounded by size and idle/total timeout. Remote execution still uses the existing isolated sandbox. Migration 0013 adds nullable publish_progress and must precede the API/worker update.

## Optional isolated preview origins

Leave PLATFORM_GAME_PREVIEW_DOMAIN empty until wildcard DNS and TLS are provisioned. Existing preview paths remain active by default. Production Caddy imports generated files from an initially empty directory. `infra/caddy/preview_tls.py` validates and installs the wildcard configuration; the example remains reference-only.

See `docs/game-origins-operations.md` for initial issuance, activation, renewal and rollback. Never activate PLATFORM_GAME_PREVIEW_DOMAIN before public HTTPS works. The helper validates wildcard DNS, the certificate chain and key, Caddy configuration and an HTTPS 404 probe before changing the API environment.

Each immutable game generation has distinct draft (`g-...`) and published (`p-...`) origins. Published hosts require the current released artifact and public/unlisted visibility on each request. Old release pointers and linked games retain legacy URLs. A signed capability is exchanged for a host-only secure HttpOnly cookie and removed from the address. Root-relative assets resolve at that origin. Control API CORS, preview authorization and frame-ancestor restrictions are retained. Browser and security checks are required before enabling the wildcard configuration.

## Remaining work

Automatic browser launch checks, dependency/result caching, broader project layout inference and automatic external-dependency packaging are separate follow-ups. npm publication remains a manual release step.

## Apache configuration in imported projects

CLI directory/source uploads, MCP inline files and ZIP ingestion accept `.htaccess` as project input. Flumen does not execute Apache configuration. The worker removes these files from the final browser artifact and returns an `unsupported_host_config` warning; the uploaded source and original project are retained unchanged. Required Apache redirects, headers or access rules must be reviewed before publishing. `.htpasswd`, credentials and other sensitive hidden files remain forbidden.

## External browser dependencies

Game pages allow HTTPS scripts (including analytics and import maps), styles and fonts. External HTTPS dependencies do not produce a warning requiring bundling or removal, and Flumen does not rewrite game HTML. HTTP executable dependencies still produce mixed-content warnings. This policy applies to origin delivery, generated wildcard Caddy configuration and CDN responses; control API authorization and game origin isolation are separate and remain enforced. Reapply the CDN edge configuration and regenerate/reload active wildcard Caddy configuration when deploying this change: existing response headers do not update from source changes alone.

## Shared project and framework detection

Directory inspection, CLI virtual files/ZIPs, MCP ZIP ingestion and `get_build_plan` use the same metadata rules. A package.json beside index.html is static when it declares neither a build script nor a recognized framework. Source inference considers dependencies, build scripts and config filenames. Specific frameworks take precedence over their underlying bundler. Known presets: Vite, Astro, Next.js static export, Nuxt static generation, SvelteKit static adapter, Gatsby, Create React App, Vue CLI, Parcel and Webpack. Package scripts are retained; a known preset supplies a local-binary command when no build script exists. Unknown custom source builds require a build command. Static exports can be detected in dist/build/out/public; multiple candidates require explicit selection. Explicit kind and flumen.json client settings take precedence. Browser-only hosting still requires a static export for frameworks that can render on a server.

ZIP package metadata is bounded to 64 KiB before parsing. A single GitHub wrapper is supported. The standalone CLI ships generated copies of the canonical detection code; build regenerates them. Explicit static selection does not parse an irrelevant package.json.

## Authenticated HTTP preview check

`flumen-publish games check <id>` and MCP `check_game_preview` use the same owner-authorized server operation (`POST /api/games-upload/games/:gameId/preview/check`, games:read). The operation obtains a fresh preview capability, follows only same-origin/scoped redirects, keeps the preview cookie in memory and never forwards Flumen access tokens to assets. Default coverage is HTML plus up to 12 same-origin resources directly referenced by HTML. Optional paths select specific resource paths; external URLs are not accepted. HTML is bounded to 2 MiB; the total check has a 30-second deadline. Output contains only paths, HTTP statuses, MIME diagnostics and an explicit browserGameplay=not_run, without cookies or signed URLs. Missing files and an HTML fallback returned as JavaScript/CSS are failures. Failed checks do not change the draft or its published version.

Root-relative resources are validated against the artifact root when isolated game origins are enabled. Legacy shared-path deployments retain a clear diagnostic requiring isolated origins. Normal navigation links are not mistaken for required artifact files. The worker receives PLATFORM_GAME_PREVIEW_DOMAIN alongside the API.
