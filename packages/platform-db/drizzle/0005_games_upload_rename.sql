ALTER TABLE "platform_creator_devices" RENAME TO "platform_games_upload_clients";
--> statement-breakpoint
ALTER INDEX "platform_creator_devices_user_idx" RENAME TO "platform_games_upload_clients_user_idx";
--> statement-breakpoint
ALTER INDEX "platform_creator_devices_oauth_client_unique" RENAME TO "platform_games_upload_clients_oauth_client_unique";
--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" RENAME TO "platform_games_upload_deployments";
--> statement-breakpoint
ALTER INDEX "platform_deployments_device_idempotency_unique" RENAME TO "platform_games_upload_deployments_device_idempotency_unique";
--> statement-breakpoint
ALTER INDEX "platform_deployments_game_created_idx" RENAME TO "platform_games_upload_deployments_game_created_idx";
--> statement-breakpoint
DROP TABLE IF EXISTS "platform_creator_authorizations";
