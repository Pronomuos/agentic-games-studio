CREATE TYPE "game_engine" AS ENUM('phaser', 'playcanvas');
CREATE TYPE "game_category" AS ENUM('arcade', 'puzzle', 'multiplayer', 'other');
CREATE TYPE "game_visibility" AS ENUM('private', 'public');
CREATE TYPE "agent_run_status" AS ENUM('queued', 'running', 'building', 'succeeded', 'failed');

CREATE TABLE IF NOT EXISTS "users" (
  "id" text PRIMARY KEY,
  "telegram_id" text NOT NULL UNIQUE,
  "first_name" text,
  "username" text,
  "agent_credits" integer NOT NULL DEFAULT 100,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "games" (
  "id" text PRIMARY KEY,
  "owner_id" text NOT NULL REFERENCES "users"("id"),
  "title" text NOT NULL DEFAULT 'Untitled',
  "engine" "game_engine" NOT NULL,
  "draft_release_id" text,
  "live_release_id" text,
  "published" boolean NOT NULL DEFAULT false,
  "visibility" "game_visibility" NOT NULL DEFAULT 'public',
  "category" "game_category" NOT NULL DEFAULT 'other',
  "thumbnail_url" text,
  "sandbox_id" text,
  "opencode_session_id" text,
  "draft_preview_url" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "game_releases" (
  "id" text PRIMARY KEY,
  "game_id" text NOT NULL REFERENCES "games"("id"),
  "source_ref" text,
  "artifact_url" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "agent_runs" (
  "id" text PRIMARY KEY,
  "game_id" text NOT NULL REFERENCES "games"("id"),
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "prompt" text NOT NULL,
  "status" "agent_run_status" NOT NULL DEFAULT 'queued',
  "error" text,
  "credits_charged" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz
);

CREATE TABLE IF NOT EXISTS "game_draft_snapshots" (
  "id" text PRIMARY KEY,
  "game_id" text NOT NULL REFERENCES "games"("id"),
  "release_id" text NOT NULL REFERENCES "game_releases"("id"),
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "credit_transactions" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "amount" integer NOT NULL,
  "reason" text NOT NULL,
  "telegram_payment_charge_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
