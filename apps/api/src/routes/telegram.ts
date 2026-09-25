import type { FastifyInstance } from "fastify";
import type { Db } from "@flumen/db";
import { env } from "../env.js";
import {
  notifyGameFailedTelegram,
  notifyGameReadyTelegram,
  processTelegramUpdate,
  type TelegramUpdate,
} from "../telegram/process-update.js";

export function registerTelegramRoutes(app: FastifyInstance, db: Db) {
  app.post("/telegram/webhook", async (request, reply) => {
    const secret = request.headers["x-telegram-bot-api-secret-token"];
    if (
      env.telegramWebhookSecret &&
      secret !== env.telegramWebhookSecret
    ) {
      return reply.code(403).send({ error: "forbidden" });
    }

    const update = request.body as TelegramUpdate;
    await processTelegramUpdate(db, update);
    return { ok: true };
  });

  app.post("/internal/telegram/notify-ready", async (request, reply) => {
    const internalKey = request.headers["x-flumen-internal-key"];
    if (internalKey !== env.llmGatewayJwtSecret) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const body = request.body as {
      chatId: number;
      gameId: string;
    };
    await notifyGameReadyTelegram(db, body);
    return { ok: true };
  });

  app.post("/internal/telegram/notify-failed", async (request, reply) => {
    const internalKey = request.headers["x-flumen-internal-key"];
    if (internalKey !== env.llmGatewayJwtSecret) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const body = request.body as { chatId: number; error: string };
    await notifyGameFailedTelegram(body);
    return { ok: true };
  });
}
