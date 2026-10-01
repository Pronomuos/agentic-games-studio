ALTER TABLE "games" ADD COLUMN "creation_key" text;
ALTER TABLE "games" ADD CONSTRAINT "games_creation_key_unique" UNIQUE ("creation_key");

ALTER TABLE "conversations" DROP COLUMN "active_game_id";
