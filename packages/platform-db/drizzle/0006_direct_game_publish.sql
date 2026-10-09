CREATE TYPE "platform_publish_status" AS ENUM ('idle', 'uploading', 'building', 'validating', 'ready', 'failed');
--> statement-breakpoint
CREATE TYPE "platform_publish_kind" AS ENUM ('source', 'static');
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "artifact_url" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "artifact_prefix" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_generation" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_status" "platform_publish_status" DEFAULT 'idle' NOT NULL;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_kind" "platform_publish_kind";
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_engine" "platform_game_engine";
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_visibility" "platform_game_visibility";
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_sha256" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_settings" jsonb;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_request_key" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_error_code" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_error_message" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_build_log" text;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_started_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "platform_games" ADD COLUMN "publish_updated_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "platform_games" AS g
SET
  "artifact_url" = r."artifact_url",
  "artifact_prefix" = substring(r."artifact_url" from '(releases/[^/]+)'),
  "publish_generation" = 1,
  "publish_status" = 'ready',
  "publish_engine" = g."engine",
  "publish_updated_at" = now()
FROM "platform_game_releases" AS r
WHERE r."id" = g."live_release_id";
--> statement-breakpoint
ALTER TABLE "platform_games" DROP COLUMN "draft_release_id";
--> statement-breakpoint
ALTER TABLE "platform_games" DROP COLUMN "live_release_id";
