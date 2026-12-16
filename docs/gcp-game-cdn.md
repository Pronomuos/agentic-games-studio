# Google Cloud game delivery

The production design uses the existing Flumen API/worker VM, a private Cloud Storage bucket (`flumen-506007-game-assets`, europe-west1), and a global external Application Load Balancer with Cloud CDN. The registrar and authoritative DNS remain REG.RU. API/MCP/upload hosts are unchanged; wildcard game hosts retain `*.share-games.flumen.tech`.

## Access and routing

Ordinary game requests reach the existing API through the load balancer. The API verifies the preview grant or current public game/version, including existence checks, before issuing a 307 to a same-origin `/__flumen_cdn/<immutable-object-key>` alias. Cloud CDN validates an exact-host/exact-file HMAC-SHA1 capability valid for **at most 60 seconds**, then reads the private bucket with its dedicated fill service account. Cache hits validate the capability too. Browser responses remain private/no-store; signed CDN responses may be retained at the edge for 600 seconds. Invalid/expired signatures receive 403; unsigned aliases return to the API and require normal game authorization.

An already issued capability can continue to read its one file for up to 60 seconds after withdrawal, deletion or grant revocation; new API requests are denied immediately. This is an explicit bounded capability lifetime, not an assertion of per-request database checks at the CDN. No grant, account cookie or Flumen access token is forwarded to Cloud Storage. API failure denies new capabilities; existing capabilities survive only their remaining short lifetime.

HTML and service-worker script registration remain on the API so document/base URLs and service-worker registration do not change. Alias-relative JS/CSS imports return through the API for a fresh scoped capability. A signed alias reaching the old VM because of cached DNS serves through the original authorized path instead of creating a redirect loop. Thus both DNS answers work during propagation. CSP, game origin isolation and MIME/content encoding are preserved. Ordinary scripts can be compressed by CDN; already compressed exports use `no-transform` so GCS does not transcode their stored bytes.

The URL map sends only aliases with all three signing parameters to the private backend bucket. Default traffic goes to the existing VM over HTTPS through an internet NEG; game cookies/authorization are removed on the bucket route. No bucket or object gets allUsers/allAuthenticatedUsers read access. A dedicated HMAC storage identity has object access only on the new bucket. The CDN signing key and storage secret are separate from platform auth secrets.

## Publishing and migration

`PLATFORM_RELEASE_STORAGE=gcs` uses the GCS XML API through the existing S3 interoperability SDK. CLI/MCP upload contracts, archive size limits, workers and studio.json are unchanged. PUTs declare exact sizes and avoid unsupported optional checksum features. R2 remains supported. For a transition period, `PLATFORM_LEGACY_R2_UPLOAD_BUCKET` accepts an archive only after GCS HEAD returns 404, only for an exact valid uploads/game/generation ZIP key. Auth failures and game file reads never fall back to R2.

`infra/gcp/migrate_objects.mjs` runs inside the existing API with the existing R2 environment and target credentials on stdin. It lists objects, streams four bounded copies, verifies each target with a full SHA-256 read, then records the source ETag and verified hash in private metadata. It never deletes source game objects. Re-runs skip verified immutable objects; `afterCutover` skips new target objects. Reconcile pending publications and privacy deletions before a final migration delta; do not rerun an old inventory after user deletions. Owner-requested artifact erasure covers both GCS and retained R2 copies while legacy cleanup is enabled, so keeping rollback storage does not defeat deletion.

Private HMAC keys/config files are ignored under `data/gcp-cdn`, files 0600/directory 0700. Production secrets are injected through the existing private `.env`; never print them or place them in shell arguments. Backups contain private environment files and must remain restricted.

## Operations

`python3 infra/gcp/game_cdn.py storage` creates the private bucket and scoped service account; `certificate` creates the per-project DNS authorization and requests the Google-managed wildcard only after the CNAME is visible publicly. The CNAME stays in REG.RU for renewal. `prepare` validates an unconnected URL map and certificate map. `edge` enables the billable global IP and HTTP/HTTPS forwarding rules. `status` is read-only. Helpers use verified TLS and idempotency IDs for retried Compute mutations. No new VM is needed.

`infra/gcp/regru_dns.py` runs on the existing VM and reads REG.RU credentials there only. It saves a private zone backup before mutation, adds only the certificate CNAME or scoped game A records, verifies results and restores the old A record if a replacement fails. Never change registrar/NS, MX, unrelated hosts, or existing ACME renewal records.

Set `PLATFORM_GCP_CDN_HOSTS` to exact canary hosts first; use `*` only after checks pass. Set `PLATFORM_GCP_CDN_KEY_NAME` and `PLATFORM_GCP_CDN_KEY` from the private key file matching the backend bucket. The existing origin wildcard certificate and REG.RU renewal timer stay enabled for fallback.

`X-Flumen-Delivery: google-cdn`, `X-Flumen-Cache-Status` and `Age` expose safe per-response diagnostics. API route-template logs retain no URLs, cookies, IPs or exception details. Raw load-balancer request logs are excluded from the default sink to preserve current privacy controls; aggregate Cloud Monitoring metrics remain available. These exclusions cover this CDN's URL maps only. They are not a replacement for any future sanitized CDN access-log pipeline.

Checks: `pnpm test:gcp-cdn`; existing CLI/MCP/origin/privacy suites. Targeted live smoke: `node tests/gcp-cdn.live.mjs --game <smoke-game-id> [--address <edge-ip>]` with the official CLI already signed in. It checks actual TLS, grants, module/CSS imports, Range, HEAD, bad/missing signatures and hashes. It does **not** execute a browser or claim game launch readiness. Keep test creations for manual play.

## Cost and rollback

Storage, requests, cache fill and CDN delivery are metered. The global forwarding-rule base is approximately $18.25/month at $0.025/hour; this is one shared delivery layer, not a per-game charge. Check current Google pricing and the actual credit expiration; the user reported $120.23 remaining, shared with existing VMs. This is not an always-free deployment. Budget alerts do not impose a hard spending limit.

Quick rollback: clear `PLATFORM_GCP_CDN_HOSTS` and recreate only API; leave GCS active. Revert game A records to the old VM if needed, keeping both certificates. If rolling storage back, **copy newly published GCS objects back first**, verify hashes and drain pending publications; R2 no longer contains post-cutover uploads. Never blindly restore the old environment and lose new games. Existing pre-migration source/image/env backups are on the VM. Disabling CDN routing does not stop its fixed billing; explicitly remove the new forwarding rules only after routing is rolled back and verified. Keep game data and private signing keys for controlled recovery.

Sources: [Cloud CDN backend buckets](https://docs.cloud.google.com/cdn/docs/setting-up-cdn-with-bucket), [signed URLs and private access](https://docs.cloud.google.com/cdn/docs/using-signed-urls), [GCS S3 interoperability](https://docs.cloud.google.com/storage/docs/aws-simple-migration), [DNS authorization](https://docs.cloud.google.com/certificate-manager/docs/dns-authorizations), [load balancing pricing](https://cloud.google.com/load-balancing/pricing).
