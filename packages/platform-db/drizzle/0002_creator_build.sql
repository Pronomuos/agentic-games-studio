ALTER TYPE "platform_deployment_status" ADD VALUE IF NOT EXISTS 'building' BEFORE 'validating';--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."platform_deployment_kind" AS ENUM('source', 'static');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD COLUMN IF NOT EXISTS "kind" "platform_deployment_kind" DEFAULT 'static' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD COLUMN IF NOT EXISTS "source_archive_key" text;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD COLUMN IF NOT EXISTS "project_settings" jsonb;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD COLUMN IF NOT EXISTS "build_log" text;
