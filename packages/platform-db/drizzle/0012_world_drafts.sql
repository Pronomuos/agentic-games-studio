ALTER TABLE "platform_games" ADD COLUMN "preview_video_url" text;
ALTER TABLE "platform_games" ADD COLUMN "draft_revision" jsonb;
ALTER TABLE "platform_games" ADD COLUMN "upload_to_draft" boolean NOT NULL DEFAULT false;
