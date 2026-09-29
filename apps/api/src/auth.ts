import type { FastifyRequest } from "fastify";
import { findOrCreateUserByTelegram, type Db } from "@flumen/db";
import { verifyTelegramInitData } from "@flumen/telegram";
import { env } from "./env.js";

export async function authenticateTelegram(request: FastifyRequest, db: Db) {
  const initData = request.headers["x-telegram-init-data"];
  if (typeof initData !== "string" || !env.telegramBotToken) return null;
  const verified = verifyTelegramInitData(initData, env.telegramBotToken);
  if (!verified.ok) return null;
  return findOrCreateUserByTelegram(db, String(verified.user.id), {
    firstName: verified.user.first_name,
    username: verified.user.username,
  });
}
