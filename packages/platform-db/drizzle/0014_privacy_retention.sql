CREATE TABLE "platform_privacy_storage_cleanup" (
  "prefix" text PRIMARY KEY,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "verify_until" timestamptz NOT NULL,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "completed_at" timestamptz,
  "last_error" text
);
CREATE INDEX "platform_privacy_cleanup_due_idx" ON "platform_privacy_storage_cleanup" ("next_attempt_at");
CREATE TABLE "platform_privacy_account_deletions" (
  "auth_user_id" text PRIMARY KEY,
  "email_hash" text NOT NULL,
  "deleted_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "platform_privacy_game_deletions" (
  "game_id" text PRIMARY KEY,
  "deleted_at" timestamptz NOT NULL DEFAULT now()
);
