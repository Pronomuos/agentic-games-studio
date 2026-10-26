# Reliable game uploads

A normal supported project should need no edits specific to Flumen. Custom build steps belong in flumen.json. Files must form a self-contained browser export (or a supported source project); arbitrary external services and obsolete game dependencies are outside the platform's control.

## Shared contract

REST and MCP use the same publication service, ownership checks, generation reservation, checksums, limits and worker. CLI includes the canonical server artifact-path policy at build time. Directory packaging excludes generated/VCS data; explicit safe configuration files and placeholders are accepted by every ingestion path. Secrets, traversal, links and expanded-size violations are still rejected.

HTML validation parses HTML rather than searching script text. It validates actual local src/href attributes, including unquoted/entity-encoded attributes; it ignores URL schemes, comments, script literals and inactive templates. It never silently rewrites application code or relaxes the serving security policy.

## Recoverable transfer

Worker storage reads have a 30-second idle timeout, a 10-minute overall budget and at most three attempts. Each retry discards partial bytes and reads the same reserved generation again. Advertised and actual byte counts and SHA-256 must match before extraction. Error codes distinguish timeout, incomplete data, unavailable storage and an oversized archive. Time limits are configurable with PLATFORM_ARCHIVE_DOWNLOAD_IDLE_MS and PLATFORM_ARCHIVE_DOWNLOAD_TIMEOUT_MS.

The SDK also has connection and socket timeouts for other storage operations. CLI reopens the file for each bounded PUT retry, sends the exact Content-Length, rejects redirects and never attaches Flumen credentials to a direct-storage URL. Metadata/OAuth requests have time limits. Upload completion only follows a successful PUT.

## Observable publication

The existing status API and MCP get_publish_status expose timestamped build-log stages: download and attempts, checksum, extraction, resource validation, artifact storage and activation. Logs omit signed storage URLs. A CLI wait limit means server processing continues; the error names the exact command for checking that game rather than suggesting a duplicate upload.

The live artifact is changed only after validation and staging, guarded by the current generation. Failure keeps the previous working version. A restarted source job can resume from either building or validating. Draft upload and author-approved public publication remain separate operations.

## Evidence and acceptance

Tests inject stalled headers/bodies, truncated and oversized streams, ongoing transfers exceeding the total budget, transient PUT failures and keyring access failures. Checks verify full byte-for-byte retries, bounded attempts, partial-file removal, path-policy parity, OAuth ownership/revocation, idempotency, concurrent generations, worker recovery and CLI compatibility.

New benchmark processes retain empty history/project directories and acquire source independently. Shared installed tools include a clean isolated browser and a per-run writable npm cache; no prepared game or previous fix is provided. A working draft, public publication, browser gameplay and clean process exit are reported separately. External game/toolchain failures and account quotas are recorded rather than presented as platform success.

Fresh game trials must confirm that these changes remove manual Flumen-specific adaptation. Passing regression tests alone does not establish parity with another hosting provider.
