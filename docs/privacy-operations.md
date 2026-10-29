# Privacy operations and release checks

This change prepares public information pages, durable game deletion, self-service and verified support-driven account deletion and age-based maintenance. Do not set `PLATFORM_LEGAL_PUBLISHED=true` until the factual and operational checks below pass. Default pages remain marked as drafts while outstanding factual and operational details are confirmed. The publisher name is ROMAN RESHETNIKOV; hosting locations are not inferred from the publishing identity.

## Rollout

1. Apply `0014_privacy_retention.sql` using `pnpm db:migrate:platform` before deploying the API or worker. Back up the existing database first. Build platform-db, API, worker and web together.
   Redis is now ephemeral (AOF and RDB persistence disabled, /data on tmpfs) so deleted OTP payloads do not remain in an append-only disk history. Recreate Redis during rollout; pending verification emails can be lost and users may need to request a new code. Publication/MCP/privacy work is reconstructed from PostgreSQL. The old `flumen_redis` named volume is deliberately not deleted by this change: retire its old AOF/RDB and any independent copies after the controlled rollout, and include this in the privacy operations check. Never reattach it during recovery.
2. Set the *public* `PLATFORM_PUBLISHER_NAME` to the verified individual name, `PLATFORM_HOSTING_LOCATIONS` to confirmed processing countries/regions, and `PLATFORM_EMAIL_PROVIDER` to the actual SMTP provider. These fields are served publicly; never put credentials in them. The owner chose individual publication. A postal address is not required by this application configuration; assess any jurisdiction-specific disclosure requirements separately. Their current place of residence and operation has not been established; do not infer it from nationality, origin or hosting location. Confirm legal basis, localization and transfers for the actual audience with appropriate advice before making legal representations.
3. Verify support@flumen.tech receives mail and responses work. Retain closed support cases for at most 90 days unless an identified legal obligation requires longer; configure this in the actual support mailbox. It is not controlled by the platform worker.
4. The worker runs durable storage deletion every minute and age-based maintenance hourly. Monitor `platform_privacy_storage_cleanup` for `last_error` and pending records older than one day. Confirm an outage does not lose deletion jobs. Uploaded files are rechecked for a day to catch late writes from pre-existing upload links. Public asset routes also check current game visibility/existence and use no-store. Unlisted creations retain the existing product behavior: visible in public author profiles and accessible by link, excluded from discovery. Both information pages explicitly disclose this. Existing browser copies and third-party downloads cannot be recalled; purge any configured CDN cache when deleting an existing creation.
5. Run `scripts/backup-platform.sh` on the host. It backs up **flumen_platform**, verifies the archive format, rotates managed daily snapshots after 30 days, and retains a minimal deletion ledger for 60 days. Review and install the timer in `infra/privacy/` with the actual checkout path. Backups contain private data: restrict access, encrypt disks/storage, and configure a separate protected recovery copy with the same retention. Audit existing VM snapshots, manual dumps, R2 lifecycle and any independent backup service; this script does not retroactively rotate them.
6. Use a 30-day operational log retention policy. Review `infra/privacy/journald-retention.conf` before installing: it is host-wide. If using journald, apply `infra/privacy/docker-compose.logging.yml` as a Compose override and restart the API/worker under the normal deployment process. For a different log backend configure equivalent retention there. Runtime Docker logs have a bounded size; their retention is tied to container lifetime, while the stored diagnostic snapshot is pruned after 30 days without reports. The runtime only reads output from the last 30 days. Do not promise a 30-day limit on raw active-container output unless the chosen backend enforces it.
7. Verify E2B cleanup, provider data retention, R2 buckets are not publicly readable, and any external processing/backup regions. Project files can contain personal data; access by build and storage providers must match the policy. Do not describe all processing as occurring in the VM's region.
8. Set `PLATFORM_LEGAL_EFFECTIVE_DATE` (YYYY-MM-DD), `PLATFORM_PRIVACY_OPERATIONS_VERIFIED=true`, then `PLATFORM_LEGAL_PUBLISHED=true` only after the checks above. The API rejects publishing with missing facts or attestation. Update all four plugin listing URLs: /about, /support, /privacy, /terms.

## Age and sign-in model

Flumen uses a 16+ eligibility model with acceptance through continued use, following the publicly documented Vercel pattern. Terms require any higher local minimum age and parental/guardian permission where required by applicable law. Privacy explains how underage-account reports are handled. Sign-in and connection approval show direct Terms/Privacy links and a short eligibility notice; Google OAuth, OAuth consent and device approval retain their existing flows.

There is no date-of-birth field, identity-document collection, independent age verification or parental-consent dashboard in this implementation. Do not describe the notice or Google sign-in as verified proof of age, or claim this alone establishes compliance in every country. Evaluate safeguards against the actual audience and social features before release. Review underage-account reports received at support@flumen.tech and use the verified account deletion process below when appropriate, after establishing account ownership or another authorized basis for removal. This does not authorize deleting an account based only on an unverified third-party report.

## Browser choices and self-service deletion

Optional launch counting is off unless `flumen_measurement=allow`; legacy `flumen_measurement_optout=1` still overrides an allow choice. The cookie banner and Privacy & connections use the same same-origin preference endpoint. No launch row or visitor cookie is created before consent. Rejecting clears the visitor identifier; the essential preference cookie lasts one year. This does not disable security logs or storage controlled by individual creations.

Privacy & connections exposes account deletion after explicit review and typing `DELETE MY ACCOUNT`. The API accepts only a verified signed-in browser session persisted in PostgreSQL, created within the last ten minutes. Publishing Bearer tokens, revoked/expired sessions, stale sessions, cross-origin requests and incorrect confirmations cannot delete an account. Reauthentication signs out and returns through the existing sign-in flow. The endpoint calls the same durable transaction as the support script; file removal and backup expiry remain asynchronous. Do not test this on real user accounts.

## Verified account deletion process

Receive the request from the registered address and verify account ownership through the account's authenticated channel. Never request passwords, OTPs, tokens or ID documents by email. Resolve the exact auth user ID using a trusted admin database session. Avoid sharing account dumps in logs or chat.

Run from the checkout in the trusted production environment (or copy the script into the API container; its relative package import must remain valid):

```
docker compose --env-file .env -f infra/docker-compose.platform-prod.yml exec -T platform-api node /app/scripts/privacy-account.mjs inspect <auth-user-id>
docker compose --env-file .env -f infra/docker-compose.platform-prod.yml exec -T platform-api node /app/scripts/privacy-account.mjs delete <auth-user-id> --verified-owner-request
```

The delete command is permanent; use it only for the verified account. It records a minimal deletion ledger and file cleanup jobs transactionally, removes games with runtime tombstones, erases credentials, OAuth grants, profile, comments and linkable launch rows, and repairs counters. Pending email payloads for that account are removed by the next email sweep. The command is idempotent if the account has already gone. Revoking an integration is a separate action and does not delete published creations.

Keep the deletion ledger outside an older snapshot as part of the backup run. Before restoring a snapshot, preserve current `platform_privacy_account_deletions`, `platform_privacy_game_deletions` and the existing deletion-ledger files. Stop API/worker and public ingress, restore the current schema, merge trusted ledger NDJSON files, and run:

```
node --env-file=.env scripts/reapply-privacy-deletions.mjs <merged-ledger.ndjson>
```

Start the worker and verify all deletion cleanup jobs finish before reopening traffic. Do not restore Redis AOF containing obsolete OTPs; recreate transient queues and let database reconciliation reconstruct publication work. Verify this process on a disposable database, including an account deleted after the snapshot date. A backup archive passing `pg_restore --list` does not alone verify successful recovery.

## Retention implemented in application code

- MCP input expires after 1 hour, is cleared on completion/failure and independently scrubbed after expiry.
- Source/input ZIPs and workspaces are removed on completion; abandoned transient uploads and matching work directories older than 24 hours are swept hourly. Production build timeouts must remain well below this threshold.
- Sent email content is erased and completed jobs removed. Expired OTPs are never delivered; old completed/failed/waiting payloads are swept even without new traffic.
- Launch rows and inactive build diagnostics are removed after 30 days. Expired auth/session/device/assertion/token records are removed after 24 hours of expiry; revocation tombstones are preserved while needed to prevent reconnection.
- Deleted runtime secrets and diagnostic content are erased immediately; late agent reports are ignored. Tombstones remain for a day, longer than the maximum 5-minute agent control lease.
- Active and previous releases stay available for rollback while the creation exists. Deletion removes all generations via root prefixes. Browser files and signed draft previews are inaccessible from the origin once the game is deleted.
- Visitor cookie lifetime is 30 days for newly issued cookies. Users can clear it and Flumen browser history in /settings/privacy. Old issued cookies are cleared on request; do not assume a new maxAge retroactively changes them.

## Remaining release facts

The verified individual publisher name is ROMAN RESHETNIKOV, as shown in the OpenAI Developer identity selector on 27 October 2026. The selected submission organization is Personal; this is an OpenAI account context, not the public service provider name. The exact provider regions, support mailbox retention, production snapshots and operational log configuration still need confirmation. Public directory submission must wait for those factual checks. No production database, cloud account or DNS is changed by these files.

## Reproducible local checks

Use a disposable local PostgreSQL database whose name starts with `flumen_test_privacy`. Apply migrations to it first. Integration fixtures truncate the test schema; never point these commands at a production database.

```
pnpm --filter @flumen/platform-db build
PLATFORM_PRIVACY_TEST_DATABASE_URL=<disposable-local-url> node --import tsx --test --test-force-exit tests/privacy-retention.test.mjs
PLATFORM_PRIVACY_TEST_DATABASE_URL=<disposable-local-url> node --test tests/privacy-recovery.test.mjs
```

Run the recovery test after the lifecycle test, not concurrently against the same database. It clones the pre-deletion database state using PostgreSQL TEMPLATE and runs the actual replay script against the clone. This checks deletion replay after restoring state; it is not a pg_dump/pg_restore end-to-end test of the host backup script.

For browser tests, start the web preview on localhost:5193 and set RUN_PRIVACY_BROWSER=1 and PLAYWRIGHT_MODULE to an installed Playwright entry point. `node --test tests/privacy-pages.browser.mjs` checks desktop/mobile pages and privacy controls with synthetic API fixtures. It does not authenticate to production or send support emails.
