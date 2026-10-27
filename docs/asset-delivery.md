# Game asset delivery

The existing ingress compresses game HTML, JavaScript, CSS, JSON, SVG and WebAssembly with negotiated Zstandard or Gzip. The Caddy content-type matcher leaves JPEG, MP4 and other compressed media alone. Range requests skip dynamic compression, and files with an existing Content-Encoding retain it. Both legacy play URLs and isolated game origins use this configuration. Control API/MCP responses are not changed.

The API keeps a process-local LRU of complete immutable R2 objects. Private preview authorization and current public release/visibility checks run before every cache read. Keys include the storage bucket and full versioned object path; upload and release files cannot share a cache entry. Private responses remain private/no-store in the browser.

Default limits per API process:

- 128 MiB retained object bytes; up to 2,048 entries; 10-minute TTL.
- 8 MiB maximum object. Larger objects continue streaming without a retained copy.
- 32 MiB across in-progress copies. Exceeding it discards the optional copy and continues the original response.
- Temporary concatenation and stream buffering have additional bounded overhead. This is a byte budget, not a total process RSS limit.

Only immutable build/game/release paths are cached. Range responses, mutable media paths, unknown sizes, failed, truncated and cancelled streams are not retained. First responses stream while the optional copy is collected, without waiting for the full file. HTTP response header X-Flumen-Asset-Cache distinguishes hit, miss and bypass; it contains no object keys or credentials. Cache state is disposable on restart and eviction. R2 remains the source of truth.

Set PLATFORM_ASSET_CACHE_BYTES=0 and recreate the API to disable the cache. The allowed configured range is 0 through 1 GiB; it defaults to 134217728. There is no new disk volume, service, or database migration. Capacity must be budgeted per replica when scaling. This cache is not a geographically distributed CDN and does not shorten the route from the VM to a distant client.

Validation: `pnpm test:game-origins` exercises cache budgets, expiry, bucket/version separation, failed/cancelled reads and access isolation. `pnpm test:game-origins:https` exercises trusted HTTPS through the generated production Caddy route, Gzip round trips, identity negotiation, partial responses and already compressed files.

Compression behavior follows [Caddy encode](https://caddyserver.com/docs/caddyfile/directives/encode).
