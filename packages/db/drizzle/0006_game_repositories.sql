CREATE TYPE "repository_status" AS ENUM ('provisioning', 'ready', 'error');

CREATE TABLE "game_repositories" (
  "game_id" text PRIMARY KEY NOT NULL REFERENCES "games"("id"),
  "provider" text DEFAULT 'forgejo' NOT NULL,
  "owner" text NOT NULL,
  "repository_name" text NOT NULL,
  "default_branch" text DEFAULT 'main' NOT NULL,
  "status" "repository_status" DEFAULT 'provisioning' NOT NULL,
  "head_commit" text,
  "last_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "game_repositories_owner_name_unique"
  ON "game_repositories" ("owner", "repository_name");

ALTER TABLE "agent_runs" ADD COLUMN "base_commit" text;
ALTER TABLE "agent_runs" ADD COLUMN "result_commit" text;
ALTER TABLE "agent_runs" ADD COLUMN "target_commit" text;

DELETE FROM "game_draft_snapshots" a
USING "game_draft_snapshots" b
WHERE a."game_id" = b."game_id"
  AND a."release_id" = b."release_id"
  AND (
    a."created_at" > b."created_at"
    OR (a."created_at" = b."created_at" AND a."id" > b."id")
  );

CREATE UNIQUE INDEX "game_draft_snapshots_game_release_unique"
  ON "game_draft_snapshots" ("game_id", "release_id");
