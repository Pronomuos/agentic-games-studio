import type { Db } from "@flumen/db";
import { enqueueTelegramOutbox, getGameById } from "@flumen/db";
import { gameReadyKeyboard, gameReadyMessage } from "@flumen/telegram";
import { env } from "./env.js";

/** Product inline keyboard after a successful builder run (Play and Publish for drafts). */
export async function enqueueGameReadyUiMessage(
  db: Db,
  input: {
    conversationId: string;
    gameId: string;
    dedupeKey: string;
  },
): Promise<void> {
  const game = await getGameById(db, input.gameId);
  if (!game) return;

  await enqueueTelegramOutbox(db, {
    conversationId: input.conversationId,
    text: gameReadyMessage(game.title),
    replyMarkup: gameReadyKeyboard(
      env.telegramBotUsername,
      env.miniAppUrl,
      game.id,
      game.published,
      { playLatestDraft: true },
    ),
    dedupeKey: input.dedupeKey,
  });
}
