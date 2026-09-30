import {
  DRAFT_GAME_TITLE,
  gameLiveStartParam,
  inferEngineFromPrompt,
  hashInviteToken,
  miniAppPlayUrl,
  normalizeGameTitle,
  newInviteToken,
  releaseArtifactUrl,
} from "@flumen/shared";
import {
  addCreditsKeyboard,
  deepLinkPlayKeyboard,
  gameReadyKeyboard,
  gameReadyMessage,
  outOfCreditsMessage,
  parseTelegramUserFromUpdate,
  publishTitleEmptyMessage,
  publishTitlePromptMessage,
  publishedKeyboard,
  publishedMessage,
  startKeyboard,
  START_MESSAGE,
} from "@flumen/telegram";
import {
  createGameInvite,
  createChatInboundActivation,
  createGame,
  createRollbackRun,
  findOrCreateUserByTelegram,
  getGameById,
  publishGame,
  getUserById,
  recordTelegramCreditPayment,
  undoDraft,
} from "@flumen/db";
import type { Db } from "@flumen/db";
import { env } from "../env.js";
import { enqueueChatAgentRun } from "../queue.js";
import { enqueueAgentRun } from "../queue.js";
import {
  ACTIVE_GAME_KEY,
  PUBLISH_TITLE_PENDING_KEY,
  PUBLISH_TITLE_PENDING_TTL_SEC,
  redis,
} from "../redis.js";
import { sendTelegram } from "./client.js";
import {
  isValidCreditPayment,
  STARS_CREDIT_PACK,
  STARS_PRICE,
} from "./payment.js";

const MIN_AGENT_CREDITS = 1;
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

export interface TelegramMessage {
  message_id: number;
  text?: string;
  chat: { id: number; type?: string };
  from?: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
  };
  successful_payment?: {
    telegram_payment_charge_id: string;
    total_amount: number;
    currency: string;
    invoice_payload: string;
  };
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat: { id: number }; message_id: number };
    from: {
      id: number;
      first_name: string;
      username?: string;
    };
  };
  pre_checkout_query?: {
    id: string;
    from: { id: number };
    currency: string;
    total_amount: number;
    invoice_payload: string;
  };
}

export async function processTelegramUpdate(
  db: Db,
  update: TelegramUpdate,
): Promise<void> {
  if (update.pre_checkout_query) {
    const valid = isValidCreditPayment(
      update.pre_checkout_query.invoice_payload,
      update.pre_checkout_query.currency,
      update.pre_checkout_query.total_amount,
    );
    await sendTelegram("answerPreCheckoutQuery", {
      pre_checkout_query_id: update.pre_checkout_query.id,
      ok: valid,
      ...(valid ? {} : { error_message: "Некорректный платёж." }),
    });
    return;
  }

  if (update.callback_query?.data) {
    await handleCallback(db, update.callback_query);
    return;
  }

  const message = update.message;
  if (message?.successful_payment && message.from) {
    const payment = message.successful_payment;
    if (
      isValidCreditPayment(
        payment.invoice_payload,
        payment.currency,
        payment.total_amount,
      )
    ) {
      const payer = await findOrCreateUserByTelegram(
        db,
        String(message.from.id),
        {
          firstName: message.from.first_name,
          username: message.from.username,
        },
      );
      await recordTelegramCreditPayment(
        db,
        payer.id,
        STARS_CREDIT_PACK,
        payment.telegram_payment_charge_id,
      );
    }
    return;
  }

  if (!message?.text || !message.from) {
    return;
  }

  if (message.chat.type && message.chat.type !== "private") {
    return;
  }

  const chatId = message.chat.id;
  const text = message.text.trim();
  const tgUser = parseTelegramUserFromUpdate(message.from);

  const user = await findOrCreateUserByTelegram(db, String(tgUser.id), {
    firstName: tgUser.first_name,
    username: tgUser.username,
  });

  const startMatch = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([^\s]+))?$/.exec(text);
  if (startMatch) {
    await redis.del(PUBLISH_TITLE_PENDING_KEY(String(tgUser.id)));
    const startParam = startMatch[1];
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: startParam ? "Игра готова к запуску." : START_MESSAGE,
      reply_markup: startParam
        ? deepLinkPlayKeyboard(env.miniAppUrl, startParam)
        : startKeyboard(env.miniAppUrl),
    });
    return;
  }

  if (text.startsWith("/")) {
    return;
  }

  const pendingGameId = await redis.get(
    PUBLISH_TITLE_PENDING_KEY(String(tgUser.id)),
  );
  if (pendingGameId) {
    const title = normalizeGameTitle(text);
    if (!title) {
      await sendTelegram("sendMessage", {
        chat_id: chatId,
        text: publishTitleEmptyMessage(),
      });
      return;
    }
    const pendingGame = await getGameById(db, pendingGameId);
    if (!pendingGame || pendingGame.ownerId !== user.id) {
      await redis.del(PUBLISH_TITLE_PENDING_KEY(String(tgUser.id)));
      await sendTelegram("sendMessage", {
        chat_id: chatId,
        text: "Не удалось опубликовать игру.",
      });
      return;
    }
    if (!pendingGame.draftReleaseId) {
      await redis.del(PUBLISH_TITLE_PENDING_KEY(String(tgUser.id)));
      await sendTelegram("sendMessage", {
        chat_id: chatId,
        text: "Нет черновика для публикации.",
      });
      return;
    }
    try {
      const game = await publishGame(db, pendingGameId, title);
      await redis.del(PUBLISH_TITLE_PENDING_KEY(String(tgUser.id)));
      await sendTelegram("sendMessage", {
        chat_id: chatId,
        text: publishedMessage(
          game.title,
          miniAppPlayUrl(env.telegramBotUsername, gameLiveStartParam(game.id)),
        ),
        reply_markup: publishedKeyboard(
          env.telegramBotUsername,
          env.miniAppUrl,
          game.id,
        ),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await sendTelegram("sendMessage", {
        chat_id: chatId,
        text: `Не удалось опубликовать: ${message.slice(0, 200)}`,
      });
    }
    return;
  }

  const freshUser = await getUserById(db, user.id);
  if ((freshUser?.agentCredits ?? 0) < MIN_AGENT_CREDITS) {
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: outOfCreditsMessage(),
      reply_markup: addCreditsKeyboard(),
    });
    return;
  }

  let gameId = await redis.get(ACTIVE_GAME_KEY(String(tgUser.id)));

  if (!gameId) {
    const engine = inferEngineFromPrompt(text);
    const game = await createGame(db, user.id, engine, DRAFT_GAME_TITLE);
    gameId = game.id;
    await redis.set(ACTIVE_GAME_KEY(String(tgUser.id)), gameId);
  }

  const activation = await createChatInboundActivation(db, {
    userId: user.id,
    telegramChatId: String(chatId),
    telegramUpdateId: String(update.update_id),
    telegramMessageId: String(message.message_id),
    text,
    activeGameId: gameId,
  });
  if (!activation.duplicate && activation.runId && activation.agentInstanceId) {
    try {
      await enqueueChatAgentRun({
        runId: activation.runId,
        agentInstanceId: activation.agentInstanceId,
      });
    } catch (error) {
      // The DB run is the source of truth; Chat Agent reconciler will enqueue it.
      console.error("[telegram] chat activation enqueue deferred", activation.runId, error);
    }
  }
}

async function handleCallback(
  db: Db,
  query: NonNullable<TelegramUpdate["callback_query"]>,
) {
  const chatId = query.message?.chat.id;
  if (!chatId || !query.data) return;

  const [action, gameId] = query.data.split(":");
  if (!gameId && query.data !== "credits:buy") return;

  const requiresOwnership = ["publish", "undo", "invite"].includes(action);
  let ownerId: string | null = null;
  if (requiresOwnership && gameId) {
    const actor = await findOrCreateUserByTelegram(db, String(query.from.id), {
      firstName: query.from.first_name,
      username: query.from.username,
    });
    const game = await getGameById(db, gameId);
    if (!game || game.ownerId !== actor.id) {
      await sendTelegram("answerCallbackQuery", {
        callback_query_id: query.id,
        text: "Недостаточно прав.",
        show_alert: true,
      });
      return;
    }
    ownerId = actor.id;
  }

  if (action === "publish" && gameId) {
    const game = await getGameById(db, gameId);
    if (!game?.draftReleaseId) {
      await sendTelegram("answerCallbackQuery", {
        callback_query_id: query.id,
        text: "Нет черновика для публикации.",
        show_alert: true,
      });
      return;
    }
    await redis.set(
      PUBLISH_TITLE_PENDING_KEY(String(query.from.id)),
      gameId,
      "EX",
      PUBLISH_TITLE_PENDING_TTL_SEC,
    );
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: publishTitlePromptMessage(),
      reply_markup: { force_reply: true },
    });
  }

  if (action === "undo" && gameId) {
    const result = env.repositoryBackend === "archive"
      ? await undoDraft(db, gameId)
      : await createRollbackRun(db, gameId, ownerId!);
    if (result.ok && "run" in result && !result.duplicate) {
      await enqueueAgentRun({
        runId: result.run.id,
        gameId,
        userId: ownerId!,
        prompt: result.run.prompt,
        isNewGame: false,
        telegramChatId: chatId,
      });
    }
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: result.ok
        ? ("run" in result ? "Возвращаю предыдущую версию…" : "Отменено.")
        : "Нечего отменять.",
    });
  }

  if (query.data === "credits:buy") {
    await sendTelegram("sendInvoice", {
      chat_id: chatId,
      title: "Agent Credits",
      description: `${STARS_CREDIT_PACK} credits for game creation`,
      payload: JSON.stringify({ type: "credits", amount: STARS_CREDIT_PACK }),
      currency: "XTR",
      prices: [{ label: "Credits", amount: STARS_PRICE }],
    });
  }

  if (action === "invite" && gameId) {
    const token = newInviteToken();
    await createGameInvite(
      db,
      gameId,
      ownerId!,
      hashInviteToken(token),
      new Date(Date.now() + INVITE_TTL_MS),
    );
    await sendTelegram("sendMessage", {
      chat_id: chatId,
      text: `Invite link: ${env.miniAppUrl}?startapp=${gameId}_invite_${token}`,
    });
  }

  await sendTelegram("answerCallbackQuery", {
    callback_query_id: query.id,
  });
}

export async function notifyGameReadyTelegram(
  db: Db,
  body: { chatId: number; gameId: string },
): Promise<void> {
  const game = await getGameById(db, body.gameId);
  const draftUrl = game?.draftReleaseId
    ? releaseArtifactUrl(env.r2PublicBase, game.draftReleaseId)
    : game?.draftPreviewUrl;
  let text = gameReadyMessage();
  if (draftUrl && !env.miniAppUrl.startsWith("https://")) {
    text += `\n\nЛокальный preview:\n${draftUrl}`;
  }

  const reply_markup = gameReadyKeyboard(
    env.telegramBotUsername,
    env.miniAppUrl,
    body.gameId,
    game?.published ?? false,
    { playLatestDraft: true },
  );

  const sent = (await sendTelegram("sendMessage", {
    chat_id: body.chatId,
    text,
    reply_markup,
  })) as { ok?: boolean };

  if (!sent?.ok && draftUrl) {
    await sendTelegram("sendMessage", {
      chat_id: body.chatId,
      text: `${gameReadyMessage()}\n\n▶ Открыть: ${draftUrl}`,
    });
  }
}

export async function notifyGameFailedTelegram(body: {
  chatId: number;
  error: string;
}): Promise<void> {
  await sendTelegram("sendMessage", {
    chat_id: body.chatId,
    text: `Не удалось создать игру.\n\n${body.error.slice(0, 500)}`,
  });
}
