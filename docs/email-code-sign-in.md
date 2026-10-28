# Email code sign-in

Flumen supports email → six-digit code → signed-in session, alongside Google. New accounts are created only after proof of mailbox ownership. An existing verified account with the same normalized email is reused; this includes Google accounts.

The reference backend is `/Users/maksim/flumen_backend/app/api/routers/auth.py` and its Celery `send_email` task. That backend verifies a registration code and later uses a password. This implementation keeps the familiar email/code step but uses Better Auth's OTP sign-in and existing session/OAuth infrastructure. The disabled legacy JWT routes remain disabled.

## Configuration

Configure the API with `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`. Use an authorized sender and an app password. SMTP on port 465 uses TLS; 587 requires STARTTLS. Credentials belong in the protected deployment environment, never in a public plugin ZIP or committed file. The configured API mailer awaits server acceptance before reporting success. A provider can still defer or reject delivery later, so an SMTP success is not proof of inbox delivery.

OTP mail bypasses the transient queue and its plaintext payload retention. Codes are stored as a keyed HMAC in PostgreSQL, expire after ten minutes and are consumed atomically once. Five incorrect attempts invalidate a code. A resend explicitly deletes the earlier code, including where the existing schema permits duplicate verification identifiers.

A per-address budget in the verification table allows one code per minute and at most ten per hour across API restarts. It contains only a keyed email digest; ordinary privacy maintenance removes expired budget records. Better Auth additionally limits sends per IP. The trusted Fastify client address overwrites the private header used by Better Auth, preventing a caller from selecting an arbitrary limiter identity.

The dialog supports numeric keyboards, OTP autofill, resend countdown, changing email, clear errors and session refresh. OAuth login resumes the original signed authorization query after sign-in, and device approval uses the same signed-in session. OTP sign-in also counts as a recent login for account deletion.

## Validation

`tests/email-otp.integration.mjs` requires a disposable local PostgreSQL URL in `PLATFORM_EMAIL_TEST_DATABASE_URL`, with database name starting `flumen_test_otp`. Migrate it first. Never point this test at production. Run with `node --import tsx --test --test-force-exit tests/email-otp.integration.mjs`. It uses a captured mail transport with real auth and database operations; it does not send real email.

`tests/email-otp.browser.mjs` uses an isolated browser and synthetic API fixtures. Start the normal web server and run with `RUN_EMAIL_AUTH_BROWSER=1`, `PLAYWRIGHT_MODULE` pointing to an installed Playwright package, and optionally `EMAIL_AUTH_PREVIEW_URL`.

For a live delivery test, use only the owner's authorized address, request a code through the normal form, check the actual mailbox and finish sign-in. Do not expose codes or session tokens in reports or logs. Google sign-in and OAuth clients must continue to work.

This user-facing OTP flow does not itself satisfy OpenAI's separate requirement for immediately usable reviewer credentials without inaccessible email codes. Prepare that review access separately.
