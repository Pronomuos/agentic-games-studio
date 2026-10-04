CREATE TYPE "game_origin" AS ENUM ('builder', 'external');
CREATE TYPE "creator_pairing_status" AS ENUM ('pending', 'claimed', 'approved', 'consumed');
CREATE TYPE "creator_deployment_status" AS ENUM ('created', 'uploaded', 'validating', 'ready', 'failed');
ALTER TABLE "games" ADD COLUMN "origin" "game_origin" NOT NULL DEFAULT 'builder';

CREATE TABLE "creator_pairings" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "code_hash" text NOT NULL UNIQUE,
  "claim_token_hash" text UNIQUE,
  "device_name" text,
  "status" "creator_pairing_status" NOT NULL DEFAULT 'pending',
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "creator_devices" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "name" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "revoked_at" timestamptz,
  "last_used_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "creator_deployments" (
  "id" text PRIMARY KEY,
  "game_id" text NOT NULL REFERENCES "games"("id"),
  "device_id" text NOT NULL REFERENCES "creator_devices"("id"),
  "engine" "game_engine" NOT NULL,
  "idempotency_key" text NOT NULL,
  "sha256" text NOT NULL,
  "archive_key" text NOT NULL,
  "status" "creator_deployment_status" NOT NULL DEFAULT 'created',
  "release_id" text REFERENCES "game_releases"("id"),
  "error_code" text,
  "error_message" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "creator_deployments_game_idempotency_unique" UNIQUE ("game_id", "idempotency_key")
);
CREATE INDEX "creator_deployments_game_created_idx" ON "creator_deployments"("game_id", "created_at");
