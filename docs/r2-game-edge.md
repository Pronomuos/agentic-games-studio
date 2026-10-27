# Cloudflare delivery for existing R2 games

Status: superseded by the selected [Google Cloud delivery](gcp-game-cdn.md). The Cloudflare implementation was tested locally but never enabled in production. Production now uses private GCS and Google Cloud CDN; this document preserves the earlier alternative and is not the current activation procedure.

## Request flow

The Worker runs on `*.share-games.flumen.tech/*`. It authorizes each GET/HEAD through `POST https://games.flumen.tech/api/internal/game-edge/resolve`, including cache hits, then streams the object from an R2 binding or its local Cloudflare Cache API. Large file bytes bypass the VM; the VM receives only a small authorization request.

The real production bucket is **flumen-games**, for both logical bindings. Draft builds use `drafts/game_<id>/<generation>/build/`; public releases use `games/game_<id>/<generation>/`. A cache key includes logical storage class, full immutable path and the exact game hostname. The Worker validates this scope independently of the resolver response. R2 public access is not required and must not be enabled to activate this feature.

Existing preview links exchange their grant for the same Secure/HttpOnly/host-only cookie and redirect to a clean URL. Expiration and game/generation matching are verified by the origin. Public access checks the current published generation and visibility on every request before serving cached bytes. Auth results, errors, redirects, cookies and grant URLs are not cached. Control service redirects are never followed. Origin failures fail closed with 503; the control API remains an availability dependency.

Private client responses remain private/no-store. Public client responses retain immutable caching. The CSP and iframe policy match the existing Caddy game origin; control API CORS remains unchanged. Range, suffix ranges, HEAD, MIME types and precompressed files are supported. The Worker source does not log incoming URLs or credentials; invocation observability and workers.dev/preview URLs are disabled in the configuration.

## Bounds and diagnostics

- Cache API retains eligible full responses up to 8 MiB each for 600 seconds. Larger files stream directly from R2 without this cache copy; this is not an upload/download rejection limit.
- At most 32 MiB of copies are reserved in parallel per isolate. The client stream is returned without waiting for caching. Optional cache failures preserve the delivered response.
- Partial responses are not retained as full objects. Cache API can serve ranges from complete cached objects.
- Each authorization attempt has a 5-second deadline, with at most two attempts. Service credentials are never sent to R2 or to redirect destinations.
- X-Flumen-Edge-Cache reports hit/miss/bypass without private paths or tokens. Each data center fills its own Cache API; this implementation does not enable Tiered Cache.
- A 50 ms CPU invocation limit is prepared for the chosen Workers Paid plan. Network/stream wait time is not CPU time.

## Prepared code and checks

`pnpm test:game-edge` builds the actual deploy bundle, checks types, exercises the real Fastify authorization route, and runs the bundle in Cloudflare workerd via official Miniflare with local R2 and Cache API. The local integration deliberately uses one physical bucket with two bindings, as in production. It tests cache hits after removing only a disposable local object, partial/HEAD responses, grant isolation, compressed delivery and denial after public withdrawal. No cloud object is deleted by these checks.

`pnpm test:game-origins` verifies the existing asset routes, cache and TLS helper. `pnpm test:games-upload` verifies CLI compatibility; its two pre-existing database-dependent legacy checks remain skipped in this local mode.

No production browser speed result is claimed for this Worker yet. Real Cloudflare deployment and an existing-game canary are still required.

## Activation proposal requiring account/DNS/billing approval

Use the existing Cloudflare account that owns R2. Keep the domain registration at REG.RU. For the selected standard Cloudflare zone setup, move **DNS hosting** for flumen.tech to Cloudflare after exporting and comparing the complete existing zone. Do not switch nameservers before the record comparison is complete. The observed current nameservers are ns1.reg.ru/ns2.reg.ru; no parent DS record was returned by the public preflight on 2026-10-27.

1. Complete official `pnpm --filter @flumen/game-edge exec wrangler login` as the account owner. Verify the selected account owns flumen-games. There is no Cloudflare login saved in the current official CLI.
2. Export all existing REG.RU records privately and import them into the Cloudflare zone. Compare A/AAAA/CNAME/MX/TXT/CAA/SRV/NS records and public resolutions. Preserve each non-game service's record and initial DNS-only mode.
3. Keep **games.flumen.tech and games-api.flumen.tech DNS-only**. These carry API/MCP and large uploads; routing them through an unrelated CDN upload limit would change the existing contract. Legacy share-games.flumen.tech and the runtime host retain their current routing initially.
4. Approve/enable Workers Paid if not already enabled, and Advanced Certificate Manager for an explicit `*.share-games.flumen.tech` edge certificate. Standard first-level Universal SSL coverage is insufficient for these existing game hosts. The selected plan estimate is $5/month Workers + $10/month certificate add-on, before usage overages, taxes and the existing R2 bill. Confirm actual account pricing before purchasing. No subscription was purchased during preparation.
5. Switch nameservers only after the complete imported zone is verified, leaving game wildcard DNS-only to the existing VM during certificate provisioning. Registration remains at REG.RU. Wait for an active, trusted wildcard edge certificate before proxying game hosts.
6. Deploy the prepared origin/API and generate a dedicated random PLATFORM_GAME_EDGE_TOKEN privately on the VM. Supply the same value as GAME_EDGE_TOKEN through official Wrangler secret input; never through a shell argument or chat. The existing platform auth secret is not shared with the Worker. Deploy the Worker with both bindings pointing at flumen-games.
7. Preserve automatic origin certificate renewal: enter a Cloudflare token scoped to Zone:Read + DNS:Edit for flumen.tech with `python3 infra/caddy/preview_tls.py credentials --provider cloudflare` on the VM. After authoritative DNS changes, verify renewal with `renew --provider cloudflare --force-renew`. The pinned issuer supports this one-off force flag; the daily timer does not use it. Check the private issuer log for an actual DNS-01 challenge; if the CA reused authorization, verify the new scoped token with a controlled TXT create/remove check before declaring DNS credentials tested. The helper persists that provider only after a successful verified run; the existing daily timer then uses it. It defaults to REG.RU until switched successfully. New DNS credentials are private files mounted only into the short-lived issuer.
8. Proxy one exact existing Tidewater game hostname as a canary while the wildcard stays DNS-only. Verify missing/expired/wrong-version grants, grant redirect/cookie, complete JS and whale binary hashes, Range, warm cache and actual browser gameplay. Compare client transfer timing against saved VM measurements; HTTP 200 alone is insufficient. Test an existing public game too.
9. Only after canary success, enable proxying on the wildcard record. Keep the existing VM A value as the origin and retain the old VM routing/certificate for rollback. No new game uploads, npm release or VM is needed for this switch.

## Rollback

Keep the origin image/source backup and existing VM wildcard configuration. Remove/bypass the Worker route while keeping the record proxied to the original VM as the immediate fallback; the existing API still implements the same URLs and cookies. Verify private/public roots and a large asset, then return the record to DNS-only if required. Do not delete games, R2 objects, DNS records, certificates or registrar credentials as a rollback. If reverting authoritative DNS to REG.RU, restore the verified zone first and explicitly switch the renewal provider after checking authority.

## References

- [Cloudflare R2 custom domains and caching](https://developers.cloudflare.com/r2/buckets/public-buckets/)
- [Cloudflare Worker routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)
- [Advanced certificates and deeper subdomains](https://developers.cloudflare.com/ssl/edge-certificates/advanced-certificate-manager/)
- [Cloudflare certificate add-on pricing](https://www.cloudflare.com/plans/)
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cache API and range behavior](https://developers.cloudflare.com/workers/runtime-apis/cache/)
- [Lego Cloudflare DNS credentials](https://go-acme.github.io/lego/dns/cloudflare/)
