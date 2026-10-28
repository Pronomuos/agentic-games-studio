# Password and email code sign-in

Flumen offers email/password as the default sign-in, a separate email → six-digit code sign-in, and Google. Password registration requires email verification before a session is issued. Code-only registration creates an account only after proof of mailbox ownership. An existing verified account with the same normalized email is reused; this includes Google accounts.

New passwords require 12–128 characters and use Better Auth's password hashing. Existing code-only or Google users can select **Set or reset password**, prove mailbox ownership with a purpose-bound code, then choose a password for the same account. Password reset revokes previous sessions and does not sign the user in automatically. Unknown recovery addresses receive the same success response without sending mail or creating an account.

Password registration's verification request also proves the password chosen during registration. This prevents verification from activating an unverified credential pre-registered by another person. If the password does not match, the mailbox owner can use code-only sign-in (which removes unproven credentials) or password recovery.

The reference backend is `/Users/maksim/flumen_backend/app/api/routers/auth.py` and its Celery `send_email` task. That backend verifies a registration code and later uses a password. This implementation supports both that registration/password flow and passwordless OTP sign-in using existing Better Auth sessions and OAuth. The disabled legacy JWT routes remain disabled.

## Configuration

Configure the API with `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`. Use an authorized sender and an app password. SMTP on port 465 uses TLS; 587 requires STARTTLS. Credentials belong in the protected deployment environment, never in a public plugin ZIP or committed file. The configured API mailer awaits server acceptance before reporting success. A provider can still defer or reject delivery later, so an SMTP success is not proof of inbox delivery.

OTP mail bypasses the transient queue and its plaintext payload retention. Codes are stored as a keyed HMAC in PostgreSQL, expire after ten minutes and are consumed atomically once. Five incorrect attempts invalidate a code. A resend explicitly deletes the earlier code, including where the existing schema permits duplicate verification identifiers.

A per-address budget in the verification table allows one code per minute and at most ten per hour across API restarts. It covers automatic signup verification, explicit resends, sign-in codes, and password recovery, including the deprecated recovery alias. It contains only a keyed email digest; ordinary privacy maintenance removes expired budget records. Better Auth additionally limits sends and password sign-in per IP. The trusted Fastify client address overwrites the private header used by Better Auth, preventing a caller from selecting an arbitrary limiter identity. SMTP failures are tracked in request-scoped async storage, including when Better Auth clones the signup Request, and produce a safe error with no deliverable code left behind.

The dialog supports password manager autocomplete, password confirmation, numeric keyboards, OTP autofill, resend countdown, changing email, clear errors and session refresh. Passwords stay in component memory only while needed and are cleared on flow changes or successful password setup. OAuth login resumes the original signed authorization query after either sign-in method, and device approval uses the same signed-in session. Both methods count as a recent login for account deletion.

## Validation

`tests/email-otp.integration.mjs` requires a disposable local PostgreSQL URL in `PLATFORM_EMAIL_TEST_DATABASE_URL`, with database name starting `flumen_test_otp`. Migrate it first. Never point this test at production. Run with `node --import tsx --test --test-force-exit tests/email-otp.integration.mjs`. It uses a captured mail transport with real auth and database operations; it does not send real email.

`tests/email-otp.browser.mjs` uses an isolated browser and synthetic API fixtures. Start the normal web server and run with `RUN_EMAIL_AUTH_BROWSER=1`, `PLAYWRIGHT_MODULE` pointing to an installed Playwright package, and optionally `EMAIL_AUTH_PREVIEW_URL`.

For a live delivery test, use only the owner's authorized address, request a code through the normal form, check the actual mailbox and finish sign-in. Do not expose codes or session tokens in reports or logs. Google sign-in and OAuth clients must continue to work.

This user-facing OTP flow does not itself satisfy OpenAI's separate requirement for immediately usable reviewer credentials without inaccessible email codes. Prepare that review access separately.
