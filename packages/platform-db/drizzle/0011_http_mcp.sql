CREATE TABLE "platform_mcp_ingest_jobs" (
  "id" text PRIMARY KEY,
  "game_id" text NOT NULL REFERENCES "platform_games"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "platform_users"("id") ON DELETE CASCADE,
  "generation" integer NOT NULL,
  "state" text NOT NULL DEFAULT 'pending' CHECK ("state" IN ('pending','done','failed','superseded')),
  "input" jsonb,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "platform_mcp_ingest_generation_unique" ON "platform_mcp_ingest_jobs" ("game_id", "generation");
CREATE INDEX "platform_mcp_ingest_pending_idx" ON "platform_mcp_ingest_jobs" ("state", "created_at");
