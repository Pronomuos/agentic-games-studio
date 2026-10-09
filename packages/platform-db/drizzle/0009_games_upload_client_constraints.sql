-- OAuth CLI rows no longer use token_hash; drop legacy NOT NULL / UNIQUE if still present.
ALTER TABLE "platform_games_upload_clients" ALTER COLUMN "token_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_games_upload_clients" DROP CONSTRAINT IF EXISTS "platform_creator_devices_token_hash_unique";--> statement-breakpoint
ALTER TABLE "platform_games_upload_clients" DROP CONSTRAINT IF EXISTS "platform_games_upload_clients_token_hash_unique";
