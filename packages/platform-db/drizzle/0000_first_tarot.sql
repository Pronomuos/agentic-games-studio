CREATE TYPE "public"."platform_authorization_status" AS ENUM('pending', 'approved', 'consumed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."platform_deployment_status" AS ENUM('created', 'uploaded', 'validating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."platform_game_engine" AS ENUM('threejs', 'unity_web', 'godot_web', 'html5');--> statement-breakpoint
CREATE TYPE "public"."platform_notification_type" AS ENUM('game_comment', 'comment_reply', 'new_follower', 'creator_published');--> statement-breakpoint
CREATE TYPE "public"."platform_game_visibility" AS ENUM('private', 'unlisted', 'public');--> statement-breakpoint
CREATE TABLE "platform_auth_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_auth_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "platform_auth_users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_auth_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "platform_auth_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_comment_likes" (
	"comment_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_comment_likes_comment_id_user_id_pk" PRIMARY KEY("comment_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "platform_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"user_id" text NOT NULL,
	"parent_id" text,
	"body" text NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"reply_count" integer DEFAULT 0 NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_creator_authorizations" (
	"id" text PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"claim_token_hash" text NOT NULL,
	"device_name" text NOT NULL,
	"requested_scopes" jsonb NOT NULL,
	"status" "platform_authorization_status" DEFAULT 'pending' NOT NULL,
	"user_id" text,
	"device_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_creator_authorizations_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "platform_creator_authorizations_claim_token_hash_unique" UNIQUE("claim_token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform_creator_deployments" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"device_id" text NOT NULL,
	"engine" "platform_game_engine" NOT NULL,
	"idempotency_key" text NOT NULL,
	"sha256" text NOT NULL,
	"archive_key" text NOT NULL,
	"status" "platform_deployment_status" DEFAULT 'created' NOT NULL,
	"release_id" text,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_creator_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_creator_devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform_creator_follows" (
	"creator_id" text NOT NULL,
	"follower_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_creator_follows_creator_id_follower_id_pk" PRIMARY KEY("creator_id","follower_id")
);
--> statement-breakpoint
CREATE TABLE "platform_game_daily_metrics" (
	"game_id" text NOT NULL,
	"day" text NOT NULL,
	"plays" integer DEFAULT 0 NOT NULL,
	"likes" integer DEFAULT 0 NOT NULL,
	"comments" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "platform_game_daily_metrics_game_id_day_pk" PRIMARY KEY("game_id","day")
);
--> statement-breakpoint
CREATE TABLE "platform_game_likes" (
	"game_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_game_likes_game_id_user_id_pk" PRIMARY KEY("game_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "platform_game_play_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"user_id" text,
	"viewer_key_hash" text NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_game_releases" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"artifact_url" text NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_games" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"creation_key" text,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"engine" "platform_game_engine" DEFAULT 'html5' NOT NULL,
	"visibility" "platform_game_visibility" DEFAULT 'private' NOT NULL,
	"thumbnail_url" text,
	"draft_release_id" text,
	"live_release_id" text,
	"play_count" integer DEFAULT 0 NOT NULL,
	"like_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL,
	"trending_score" real DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_games_creation_key_unique" UNIQUE("creation_key")
);
--> statement-breakpoint
CREATE TABLE "platform_legacy_imports" (
	"source_game_id" text PRIMARY KEY NOT NULL,
	"target_game_id" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_legacy_imports_target_game_id_unique" UNIQUE("target_game_id")
);
--> statement-breakpoint
CREATE TABLE "platform_notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"type" "platform_notification_type" NOT NULL,
	"actor_user_id" text,
	"game_id" text,
	"comment_id" text,
	"dedupe_key" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_notifications_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "platform_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"bio" text DEFAULT '' NOT NULL,
	"follower_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_profiles_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
CREATE TABLE "platform_users" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_users_auth_user_id_unique" UNIQUE("auth_user_id")
);
--> statement-breakpoint
ALTER TABLE "platform_auth_accounts" ADD CONSTRAINT "platform_auth_accounts_user_id_platform_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_auth_sessions" ADD CONSTRAINT "platform_auth_sessions_user_id_platform_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_comment_likes" ADD CONSTRAINT "platform_comment_likes_comment_id_platform_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."platform_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_comment_likes" ADD CONSTRAINT "platform_comment_likes_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_comments" ADD CONSTRAINT "platform_comments_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_comments" ADD CONSTRAINT "platform_comments_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_authorizations" ADD CONSTRAINT "platform_creator_authorizations_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD CONSTRAINT "platform_creator_deployments_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD CONSTRAINT "platform_creator_deployments_device_id_platform_creator_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."platform_creator_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_deployments" ADD CONSTRAINT "platform_creator_deployments_release_id_platform_game_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."platform_game_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_devices" ADD CONSTRAINT "platform_creator_devices_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_follows" ADD CONSTRAINT "platform_creator_follows_creator_id_platform_users_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_creator_follows" ADD CONSTRAINT "platform_creator_follows_follower_id_platform_users_id_fk" FOREIGN KEY ("follower_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_daily_metrics" ADD CONSTRAINT "platform_game_daily_metrics_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_likes" ADD CONSTRAINT "platform_game_likes_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_likes" ADD CONSTRAINT "platform_game_likes_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_play_sessions" ADD CONSTRAINT "platform_game_play_sessions_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_play_sessions" ADD CONSTRAINT "platform_game_play_sessions_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_game_releases" ADD CONSTRAINT "platform_game_releases_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_games" ADD CONSTRAINT "platform_games_owner_id_platform_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_legacy_imports" ADD CONSTRAINT "platform_legacy_imports_target_game_id_platform_games_id_fk" FOREIGN KEY ("target_game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notifications" ADD CONSTRAINT "platform_notifications_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notifications" ADD CONSTRAINT "platform_notifications_actor_user_id_platform_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."platform_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notifications" ADD CONSTRAINT "platform_notifications_game_id_platform_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."platform_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notifications" ADD CONSTRAINT "platform_notifications_comment_id_platform_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."platform_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_profiles" ADD CONSTRAINT "platform_profiles_user_id_platform_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."platform_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_users" ADD CONSTRAINT "platform_users_auth_user_id_platform_auth_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."platform_auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_auth_accounts_provider_unique" ON "platform_auth_accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "platform_auth_accounts_user_idx" ON "platform_auth_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "platform_auth_sessions_user_idx" ON "platform_auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "platform_auth_verifications_identifier_idx" ON "platform_auth_verifications" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "platform_comments_game_created_idx" ON "platform_comments" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "platform_comments_parent_created_idx" ON "platform_comments" USING btree ("parent_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_deployments_device_idempotency_unique" ON "platform_creator_deployments" USING btree ("device_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "platform_deployments_game_created_idx" ON "platform_creator_deployments" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "platform_creator_devices_user_idx" ON "platform_creator_devices" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "platform_follows_follower_created_idx" ON "platform_creator_follows" USING btree ("follower_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_play_sessions_dedupe_unique" ON "platform_game_play_sessions" USING btree ("game_id","viewer_key_hash","window_started_at");--> statement-breakpoint
CREATE INDEX "platform_play_sessions_game_created_idx" ON "platform_game_play_sessions" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "platform_releases_game_created_idx" ON "platform_game_releases" USING btree ("game_id","created_at");--> statement-breakpoint
CREATE INDEX "platform_games_owner_updated_idx" ON "platform_games" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE INDEX "platform_games_visibility_new_idx" ON "platform_games" USING btree ("visibility","published_at");--> statement-breakpoint
CREATE INDEX "platform_games_visibility_trending_idx" ON "platform_games" USING btree ("visibility","trending_score");--> statement-breakpoint
CREATE INDEX "platform_notifications_user_read_idx" ON "platform_notifications" USING btree ("user_id","read_at","created_at");