import { env } from "./env.js";

export async function notifyGameReady(payload: {
  telegramChatId?: number;
  gameId: string;
  title?: string;
  error?: string;
}): Promise<void> {
  if (!payload.telegramChatId) return;

  if (payload.error) {
    await fetch(`${env.apiInternalUrl}/internal/telegram/notify-failed`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-flumen-internal-key": env.llmGatewayJwtSecret,
      },
      body: JSON.stringify({
        chatId: payload.telegramChatId,
        error: payload.error,
      }),
    }).catch(console.error);
    return;
  }

  await fetch(`${env.apiInternalUrl}/internal/telegram/notify-ready`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-flumen-internal-key": env.llmGatewayJwtSecret,
    },
    body: JSON.stringify({
      chatId: payload.telegramChatId,
      gameId: payload.gameId,
    }),
  }).catch(console.error);
}
