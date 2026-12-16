# Game server hosting

Flumen publishes a browser client and a Node.js 24 server as one version. Hosting is available to all signed-in authors when `PLATFORM_RUNTIME_ENABLED=true`. The initial implementation uses one separate GCP runtime VM with five active-game slots and one update-check slot. A full node rejects new starts with `capacity_unavailable`; it does not evict other games or provision more machines.

## Author workflow

Copy `templates/multiplayer`, then publish:

```sh
studio-publish games upload --source ./my-game --title "Together"
```

`studio.json` declares `version: 1`, `client` and `server`. Each directory is a self-contained package; cross-directory pnpm workspaces are not supported in v1. Client settings: `rootDirectory`, optional `installCommand`, `buildCommand` (default `npm run build`), `outputDirectory` (default `dist`). Server settings: `rootDirectory`, optional `installCommand` and `buildCommand`, `startCommand` (default `npm start`), `healthPath` (default `/health`). Commit package lockfiles for reproducible installs. Supplied `projectSettings` continue to apply to legacy projects; a manifest controls both parts for full-stack projects.

Existing projects can keep `flumen.json`. If both files are present, `studio.json` takes precedence.

The server must listen on `0.0.0.0:$PORT` and return HTTP 200 at its health path. Flumen installs and builds in E2B, prunes development dependencies, then packages the server. Build and runtime environments are Linux amd64, Node.js 24, Debian Bookworm. The server bundle is private and limited to 512 MiB compressed / 1 GiB expanded. Dockerfiles and custom images from authors are not accepted. Uploaded source secrets are rejected; set runtime secrets in Studio instead.

The browser build receives a small `flumen-runtime.js` helper. Wait for `window.Flumen.ready` to obtain the HTTP server base URL, then replace `http` with `ws` if needed. Colyseus connects with `new Client(serverUrl.replace(/^http/, 'ws'))`. On disconnection call `window.Flumen.reconnect()` before reconnecting. The helper redirects to the new client when its pinned server version has been replaced. The example demonstrates this contract and bundles its SDK locally.

The runtime sleeps after 15 minutes without requests or active connections. Initial connections show a startup screen. Restarting, publishing and rolling back terminate existing matches. Process memory and `/tmp` are temporary. Use an external database for durable progress; schema migrations and their reversibility are the author's responsibility. Game authentication uses application tokens, not Flumen cookies.

## Operations and rollout

1. Run `pnpm db:migrate:platform` with an explicitly selected platform database. Migration `0010_game_runtime.sql` is additive.
2. Rebuild the E2B creator template with `pnpm e2b:template:creator`. Production source builds now require E2B and never fall back to running code in the worker. Test the new Node 24 template before assigning its ID to the production worker.
3. Provision the isolated runtime network/VM using the existing GCP Terraform configuration with `enable_game_runtime=true`. Review the Terraform plan. The runtime VM has a separate VPC and a service account with no project roles. Set `runtime_ssh_cidr_allow` to your operator IP range rather than leaving SSH open broadly. Provisioning does not modify the existing application's VM. Runtime nodes have `prevent_destroy` enabled: review bootstrap changes before explicitly allowing replacement; agent releases use `deploy:game-runtime` without replacing the VM.
4. Generate independent random values: a node token of at least 32 characters, and a 32-byte hex `PLATFORM_RUNTIME_SECRETS_KEY`. Store both in platform `.env`. Use `PLATFORM_RUNTIME_NODE_CAPACITY=6` and `PLATFORM_RUNTIME_PUBLIC_URL=https://runtime-games.flumen.tech`. Keep `PLATFORM_RUNTIME_ENABLED=false` until staging checks pass. The secrets encryption key must be backed up with platform secrets; losing it loses access to stored game credentials.
5. Create a separate root-readable runtime env file from `infra/runtime/env.example`, containing the shared node token but no platform database, R2 or encryption credentials. Point the runtime DNS A record at the new VM. Run `GAMES_RUNTIME_IP=... RUNTIME_ENV_FILE=... pnpm deploy:game-runtime`. The script copies only the agent and dedicated settings. Caddy provides TLS and the systemd agent applies the runtime firewall before starting. The API origin must route `/internal/runtime/sync` (the existing `games-api` origin does).
6. Enable runtime on the platform API and worker, restart them, then verify node heartbeats, a sample publication and two-player play before making the feature available in production. The platform services' existing env file supplies the new settings; no Docker socket is mounted into the API or worker.

Run `pnpm test:game-runtime` for contracts, encrypted secrets, HTTP/WebSocket proxying, safe extraction and CLI packaging. Run the integration suite with an explicitly disposable local `PLATFORM_RUNTIME_TEST_DATABASE_URL` and `RUNTIME_TEST_REDIS_URL`; it never falls back to production credentials. The Linux sandbox smoke script tests actual Docker+runsc isolation and should run on the runtime node or an isolated privileged DinD test environment.

The agent's systemd unit keeps `ProtectHome=true` and `ProtectSystem=strict`. Docker and Buildx state must live under `/var/lib/flumen-runtime`, using the unit's `DOCKER_CONFIG` and `BUILDX_CONFIG`; their default `/root/.docker` is inaccessible in this sandbox. `StateDirectory` creates the writable root with mode 0700. Do not remove filesystem protection to fix Docker configuration errors.

After a runtime release, run the synthetic service smoke under the same systemd restrictions (no platform credentials or game source are needed):

```sh
sudo systemd-run --unit=flumen-runtime-service-smoke --wait --pipe --collect \
  --property=WorkingDirectory=/opt/flumen-runtime \
  --property=NoNewPrivileges=true --property=PrivateTmp=true \
  --property=ProtectHome=true --property=ProtectSystem=strict \
  --property=StateDirectory=flumen-runtime --property=StateDirectoryMode=0700 \
  --property=RuntimeDirectory=flumen-runtime-smoke \
  --property=ReadWritePaths=/var/lib/flumen-runtime --property=MemoryMax=2G \
  --setenv=XTABLES_LOCKFILE=/run/flumen-runtime-smoke/xtables.lock \
  --setenv=DOCKER_CONFIG=/var/lib/flumen-runtime/docker \
  --setenv=BUILDX_CONFIG=/var/lib/flumen-runtime/buildx \
  --setenv=RUNTIME_AGENT_MODULE=file:///opt/flumen-runtime/dist/docker.js \
  /usr/local/bin/node /opt/flumen-runtime/runtime-service.smoke.mjs
```

This builds and starts one temporary runsc server, checks health and isolation, and removes only its own resources. An ordinary root-shell smoke is insufficient: it does not reproduce systemd's filesystem restrictions. Launch failures report the failed stage and safe error codes; raw subprocess arguments are never published because they may contain game secrets.

## Security and lifecycle

The host agent alone controls Docker. Game processes use gVisor, an unprivileged UID, no Linux capabilities, no host mounts, a read-only filesystem, bounded temporary storage and 0.5 CPU / 512 MiB limits. Runtime bridge firewall rules block private/special IPv4 ranges, host access, IPv6 and SMTP; all runtime bridges have ingress/egress policing. Sandboxed DNS resolution does not bypass destination-IP rules. Deploying without `runsc` or the firewall fails closed.

The agent polls an authenticated internal API. It receives only signed bundle URLs and the game-specific decrypted secrets it must inject. It holds no platform database credentials, object-storage credentials or encryption master key. A five-minute control lease bounds orphan processes after deletion or loss of control-plane connectivity. Additional nodes need a unique node ID, their own HTTPS origin and `RUNTIME_PUBLIC_URL`; wake responses route players to the assigned node. The initial wake endpoint remains on the configured primary runtime origin. The single node is not highly available: node failure interrupts its matches. Agents restart crashed processes with backoff; five crashes in ten minutes require an owner restart. Successful publications keep the preceding complete version for rollback; cleanup jobs protect both retained versions. Manual Stop prevents player-triggered wakes until Start. Secrets apply only on start/restart, values are write-only, and exact values are redacted from reported logs; authors should still avoid logging credentials in transformed forms.

Deleting a game leaves a durable tombstone that stops its processes, clears its secrets and permits cleanup. Publication uses generation checks to prevent an older task replacing a newer release. A candidate must pass health checks before becoming active. Rollback also verifies readiness before switching client and server together; it does not roll back external database writes.
