---
name: flumen-setup
description: Connect Flumen for hosting browser games and interactive web/3D experiences. Check account, permissions, upload limits and CLI/MCP availability, or resolve authentication problems.
---

# Connect Flumen

Use the requested interface. Setup is read-only.

- **MCP:** `https://games.flumen.tech/mcp`, Streamable HTTP with OAuth discovery, DCR and PKCE. Call `get_account {}`; use host OAuth only when challenged. Read scope: `games:read`; mutation scope: `games:publish`; refresh: `offline_access`.
- **CLI:** package `@flumen-publish/games`, executable `flumen-publish` (or `npx @flumen-publish/games@3`). Use CLI 3.1.2 or newer for deletion (3.1.1 supports the other game-named commands). Check `--version`, `--json whoami` and relevant `--help`. Run `login` only if authentication is missing/expired. Reuse saved official-client login; never extract credentials.
- MCP resource `/mcp` and CLI resource `/api/games-upload` use separate credentials. Verify intended `FLUMEN_API_URL` and account before writes. Login doesn't select the project.
- Missing tools: enable/install the plugin or refresh metadata; inspect actual schemas/help. Use canonical game-named tools; do not rely on compatibility aliases or invent commands.
- Network/keychain errors aren't missing login. For transient failures honor Retry-After/backoff, with at most two unchanged retries. Revoked connections need new user-authorized OAuth; insufficient scopes need consent. Never request passwords/tokens/cookies in chat.

Return account handle, available tools, configured upload limits and blockers. Don't create a test upload, change providers or publish npm packages during setup. Server secrets/restart/rollback use authenticated Studio → Game server; CLI/MCP don't expose them. Check secret names only and never upload .env files.
