ALTER TYPE "agent_run_status" ADD VALUE IF NOT EXISTS 'waiting';

CREATE TYPE "conversation_status" AS ENUM ('active', 'closed');
CREATE TYPE "conversation_message_direction" AS ENUM ('inbound', 'outbound');
CREATE TYPE "delivery_status" AS ENUM ('pending', 'sent', 'failed');
CREATE TYPE "agent_kind" AS ENUM ('chat', 'builder');
CREATE TYPE "agent_status" AS ENUM ('idle', 'running', 'waiting', 'failed');
CREATE TYPE "agent_inbox_status" AS ENUM ('pending', 'admitted', 'processed', 'failed');
CREATE TYPE "telegram_outbox_status" AS ENUM ('pending', 'sending', 'sent', 'failed');

CREATE TABLE "conversations" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "telegram_chat_id" text NOT NULL,
  "active_game_id" text REFERENCES "games"("id"),
  "status" "conversation_status" DEFAULT 'active' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "conversations_telegram_chat_unique" ON "conversations" ("telegram_chat_id");

CREATE TABLE "conversation_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "conversation_id" text NOT NULL REFERENCES "conversations"("id"),
  "direction" "conversation_message_direction" NOT NULL,
  "telegram_update_id" text,
  "telegram_message_id" text,
  "opencode_message_id" text,
  "text" text NOT NULL,
  "delivery_status" "delivery_status" DEFAULT 'pending' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "sent_at" timestamptz
);
CREATE UNIQUE INDEX "conversation_messages_telegram_update_unique" ON "conversation_messages" ("telegram_update_id");
CREATE INDEX "conversation_messages_conversation_created_idx" ON "conversation_messages" ("conversation_id", "created_at");

CREATE TABLE "agent_instances" (
  "id" text PRIMARY KEY NOT NULL,
  "kind" "agent_kind" NOT NULL,
  "conversation_id" text REFERENCES "conversations"("id"),
  "game_id" text REFERENCES "games"("id"),
  "opencode_session_id" text,
  "session_export_ref" text,
  "status" "agent_status" DEFAULT 'idle' NOT NULL,
  "lease_owner" text,
  "lease_until" timestamptz,
  "last_event_sequence" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "agent_instances_owner_check" CHECK (
    ("kind" = 'chat' AND "conversation_id" IS NOT NULL AND "game_id" IS NULL)
    OR ("kind" = 'builder' AND "game_id" IS NOT NULL AND "conversation_id" IS NULL)
  )
);
CREATE UNIQUE INDEX "agent_instances_chat_unique" ON "agent_instances" ("kind", "conversation_id");
CREATE UNIQUE INDEX "agent_instances_builder_unique" ON "agent_instances" ("kind", "game_id");
CREATE INDEX "agent_instances_lease_idx" ON "agent_instances" ("status", "lease_until");

ALTER TABLE "agent_runs" ALTER COLUMN "game_id" DROP NOT NULL;
ALTER TABLE "agent_runs" ADD COLUMN "agent_instance_id" text REFERENCES "agent_instances"("id");
ALTER TABLE "agent_runs" ADD COLUMN "kind" "agent_kind" DEFAULT 'builder' NOT NULL;
ALTER TABLE "agent_runs" ADD COLUMN "reason" text DEFAULT 'user_message' NOT NULL;
ALTER TABLE "agent_runs" ADD COLUMN "attempt" integer DEFAULT 0 NOT NULL;
ALTER TABLE "agent_runs" ADD COLUMN "lease_owner" text;
ALTER TABLE "agent_runs" ADD COLUMN "lease_until" timestamptz;

CREATE TABLE "agent_inbox" (
  "id" text PRIMARY KEY NOT NULL,
  "recipient_agent_id" text NOT NULL REFERENCES "agent_instances"("id"),
  "sender_agent_id" text REFERENCES "agent_instances"("id"),
  "conversation_message_id" text REFERENCES "conversation_messages"("id"),
  "message_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "correlation_id" text,
  "dedupe_key" text NOT NULL,
  "status" "agent_inbox_status" DEFAULT 'pending' NOT NULL,
  "available_at" timestamptz DEFAULT now() NOT NULL,
  "admitted_at" timestamptz,
  "processed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "agent_inbox_dedupe_unique" ON "agent_inbox" ("dedupe_key");
CREATE INDEX "agent_inbox_pending_idx" ON "agent_inbox" ("recipient_agent_id", "status", "available_at");

CREATE TABLE "agent_events" (
  "id" text PRIMARY KEY NOT NULL,
  "agent_instance_id" text NOT NULL REFERENCES "agent_instances"("id"),
  "run_id" text REFERENCES "agent_runs"("id"),
  "parent_event_id" text,
  "sequence" integer NOT NULL,
  "event_type" text NOT NULL,
  "role" text,
  "opencode_session_id" text,
  "opencode_message_id" text,
  "opencode_part_id" text,
  "payload" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "agent_events" ADD CONSTRAINT "agent_events_parent_fk"
  FOREIGN KEY ("parent_event_id") REFERENCES "agent_events"("id");
CREATE UNIQUE INDEX "agent_events_sequence_unique" ON "agent_events" ("agent_instance_id", "sequence");
CREATE UNIQUE INDEX "agent_events_opencode_part_unique" ON "agent_events" ("agent_instance_id", "opencode_session_id", "opencode_part_id");
CREATE INDEX "agent_events_run_idx" ON "agent_events" ("run_id");

CREATE TABLE "telegram_outbox" (
  "id" text PRIMARY KEY NOT NULL,
  "conversation_id" text NOT NULL REFERENCES "conversations"("id"),
  "conversation_message_id" text REFERENCES "conversation_messages"("id"),
  "method" text DEFAULT 'sendMessage' NOT NULL,
  "payload" jsonb NOT NULL,
  "dedupe_key" text NOT NULL,
  "status" "telegram_outbox_status" DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "available_at" timestamptz DEFAULT now() NOT NULL,
  "sent_at" timestamptz,
  "telegram_message_id" text,
  "last_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "telegram_outbox_dedupe_unique" ON "telegram_outbox" ("dedupe_key");
CREATE INDEX "telegram_outbox_pending_idx" ON "telegram_outbox" ("status", "available_at");

CREATE TABLE "project_context" (
  "game_id" text PRIMARY KEY NOT NULL REFERENCES "games"("id"),
  "summary" text DEFAULT '' NOT NULL,
  "mechanics" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "latest_changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "known_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "current_revision" text,
  "current_release_id" text REFERENCES "game_releases"("id"),
  "preview_url" text,
  "context_version" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE "usage_events" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "agent_instance_id" text REFERENCES "agent_instances"("id"),
  "run_id" text REFERENCES "agent_runs"("id"),
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "provider_request_id" text,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "cache_read_tokens" integer DEFAULT 0 NOT NULL,
  "cache_write_tokens" integer DEFAULT 0 NOT NULL,
  "cost_usd" numeric(18, 8) DEFAULT 0 NOT NULL,
  "credits_charged" integer DEFAULT 0 NOT NULL,
  "billing_key" text NOT NULL,
  "charged_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX "usage_events_billing_key_unique" ON "usage_events" ("billing_key");
CREATE UNIQUE INDEX "usage_events_provider_request_unique" ON "usage_events" ("provider_request_id");
CREATE INDEX "usage_events_user_created_idx" ON "usage_events" ("user_id", "created_at");

INSERT INTO "conversations" ("id", "user_id", "telegram_chat_id", "active_game_id")
SELECT 'conv_' || substr(md5(random()::text || clock_timestamp()::text || u.id), 1, 16),
       u.id,
       u.telegram_id,
       latest_game.id
FROM "users" u
LEFT JOIN LATERAL (
  SELECT g.id FROM "games" g WHERE g.owner_id = u.id ORDER BY g.updated_at DESC LIMIT 1
) latest_game ON true
ON CONFLICT ("telegram_chat_id") DO NOTHING;

INSERT INTO "agent_instances" ("id", "kind", "conversation_id")
SELECT 'agt_' || substr(md5(random()::text || clock_timestamp()::text || c.id), 1, 16),
       'chat',
       c.id
FROM "conversations" c
ON CONFLICT ("kind", "conversation_id") DO NOTHING;

INSERT INTO "agent_instances" ("id", "kind", "game_id", "opencode_session_id")
SELECT 'agt_' || substr(md5(random()::text || clock_timestamp()::text || g.id), 1, 16),
       'builder',
       g.id,
       g.opencode_session_id
FROM "games" g
ON CONFLICT ("kind", "game_id") DO NOTHING;

UPDATE "agent_runs" r
SET "agent_instance_id" = a.id
FROM "agent_instances" a
WHERE a.kind = 'builder' AND a.game_id = r.game_id;
