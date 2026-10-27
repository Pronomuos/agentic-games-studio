# Game origins on the existing VM

The feature is dormant while PLATFORM_GAME_PREVIEW_DOMAIN is empty. It uses the existing API, storage and Caddy ingress. No game VM is created.

- Draft: `https://g-<game hex id>-<generation>.share-games.flumen.tech/`. The signed link exchanges its capability for a Secure/HttpOnly/host-only `__Host-flumen_preview` cookie, removes the query token, and serves private no-store assets. Cookies do not grant access to another game/version or to the public origin.
- Published: `https://p-<game hex id>-<generation>.share-games.flumen.tech/`. The API verifies the current published artifact prefix and public/unlisted visibility on every request. Private drafts never use this path. Legacy releases and externally linked games retain their URLs.
- Both run from `/`, so `/assets/...` resolves to the same game's resources. Public and draft storage are separate. Control API CORS and the existing game CSP remain unchanged.
- Existing signed draft-preview URLs continue to work. Turning off the feature does not rewrite stored game artifacts.

## One-time prerequisites in REG.RU

Create `A *.share-games = 34.53.218.248`, TTL 300 (or the lowest available TTL). Check there is no unintended AAAA record. This DNS change alone does not enable new API links.

Wildcard HTTPS requires DNS-01. This implementation uses the official go-acme/lego REG.RU provider with a pinned Docker image version and digest. Enable API access in the REG.RU account settings and allow requests from ingress IPv4 `34.53.218.248`. Prefer a separate API password. The account must be able to create/remove the DNS challenge TXT record for this zone. Do not send credentials through chat or commit them.

Enter the account/API password interactively on the VM (input is hidden, never a shell argument):

```bash
# From the developer checkout on the Mac:
ssh -t -i infra/gcp/.ssh/flumen_games yauser@34.53.218.248 \
  'cd ~/flumen-games && python3 infra/caddy/preview_tls.py credentials'
```

The helper stores two owner-only files in ignored `data/preview-tls/credentials`. They are mounted read-only into the short-lived issuer container, not into API, worker, web or Caddy. ACME state and private logs are also ignored and private. Back up this directory securely for certificate renewal and recovery.

## Issue and activate

Run on the VM under the checkout owner:

```bash
cd ~/flumen-games
python3 infra/caddy/preview_tls.py check
python3 infra/caddy/preview_tls.py issue
python3 infra/caddy/preview_tls.py enable
```

Issuance discovers DNS authorities through public resolvers and checks authoritative TXT propagation. It skips the optional recursive TXT propagation gate because cloud resolvers can retain a negative response after REG.RU creates the record; authoritative checks and the CA's DNS-01 validation stay enabled. Issuance uses Let's Encrypt and accepts its ACME terms; run only when authorized for this domain. It does not activate links. The helper verifies the exact wildcard SAN, lifetime, trusted chain, and matching private key, then stores the pair in an immutable fingerprint directory.

Activation validates DNS, writes the generated Caddy import, validates the full configuration, ensures certificate mounts exist in the Caddy container, reloads it, and checks trusted HTTPS on a random unknown game (404 expected). Only then does it set the single PLATFORM_GAME_PREVIEW_DOMAIN field and recreate the API, waiting for health. Other .env settings are preserved. Failures restore the prior field and generated import. Initial Caddy recreation causes a brief ingress restart; subsequent renewals reload without recreation.

After activation use the official CLI `games status <owned test game>` to refresh a private link, then test root HTML, absolute assets, the query-to-cookie redirect, private access without a grant, another game/version, and the actual game in a browser. Also verify a released public game and the Studio embedded preview. Do not infer gameplay from HTTP 200. New links must not be announced as ready before these checks.

## Automatic renewal

After successful initial issuance and activation, install the prepared units (paths assume the existing yauser VM checkout):

```bash
sudo install -m 0644 infra/systemd/flumen-preview-tls-renew.service /etc/systemd/system/
sudo install -m 0644 infra/systemd/flumen-preview-tls-renew.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now flumen-preview-tls-renew.timer
systemctl list-timers flumen-preview-tls-renew.timer
```

The daily timer has a randomized delay. Lego 5's `run` command issues or renews only when due. One state lock serializes operations. The client runs as the checkout owner with file-backed credential variables. Verification precedes rotation; a new fingerprint pair is installed together, then Caddy is validated/reloaded. Failed issuance leaves the previous certificate/configuration in place. Monitor certificate expiration and failed units. Check private `data/preview-tls/last-run.log`; do not copy raw provider logs into public reports. No timer is enabled before credentials and a valid certificate exist.

## Rollback

Set PLATFORM_GAME_PREVIEW_DOMAIN empty in the VM .env, recreate the API and verify legacy links first. The API returns legacy URLs again because public isolated links are computed at response time; stored URLs are not rewritten. Existing isolated links stop serving while the feature is disabled. Retain the virtual host and certificate for diagnosis and later reactivation, or remove the generated import and reload Caddy after rollback is verified. Do not delete Caddy storage, R2 artifacts, ACME accounts or game resources to roll back this feature.

References: [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https), [Lego REG.RU provider](https://go-acme.github.io/lego/dns/regru/), [Lego 5 CLI migration](https://go-acme.github.io/lego/migration/cli/index.print.html).
