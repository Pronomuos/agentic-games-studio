import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: null });

export const ACTIVE_GAME_KEY = (telegramId: string) =>
  `active_game:${telegramId}`;

export const PUBLISH_TITLE_PENDING_KEY = (telegramId: string) =>
  `publish_title_pending:${telegramId}`;

/** How long we wait for a title message after Publish is clicked. */
export const PUBLISH_TITLE_PENDING_TTL_SEC = 15 * 60;
