import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../client.js";
import {
  conversationMessages,
  conversations,
  telegramOutbox,
} from "../schema.js";

export async function enqueueTelegramOutbox(
  db: Db,
  input: {
    conversationId: string;
    text: string;
    dedupeKey: string;
    openCodeMessageId?: string | null;
    replyMarkup?: unknown;
  },
) {
  return db.transaction(async (tx) => {
    const conversation = await tx.query.conversations.findFirst({
      where: eq(conversations.id, input.conversationId),
    });
    if (!conversation) throw new Error("conversation not found");
    const messageId = newId("msg");
    const [message] = await tx
      .insert(conversationMessages)
      .values({
        id: messageId,
        conversationId: input.conversationId,
        direction: "outbound",
        openCodeMessageId: input.openCodeMessageId ?? null,
        text: input.text,
        deliveryStatus: "pending",
      })
      .returning();
    const [outbox] = await tx
      .insert(telegramOutbox)
      .values({
        id: newId("out"),
        conversationId: input.conversationId,
        telegramChatId: conversation.telegramChatId,
        conversationMessageId: message!.id,
        method: "sendMessage",
        payload: {
          chat_id: Number(conversation.telegramChatId),
          text: input.text,
          ...(input.replyMarkup ? { reply_markup: input.replyMarkup } : {}),
        },
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({ target: telegramOutbox.dedupeKey })
      .returning();
    if (!outbox) {
      await tx.delete(conversationMessages).where(eq(conversationMessages.id, message!.id));
      return { duplicate: true as const };
    }
    return { duplicate: false as const, outbox, message: message! };
  });
}

export async function enqueueTelegramOutboxToChat(
  db: Db,
  input: {
    telegramChatId: string;
    method?: string;
    payload: Record<string, unknown>;
    dedupeKey: string;
  },
) {
  const [outbox] = await db
    .insert(telegramOutbox)
    .values({
      id: newId("out"),
      conversationId: null,
      telegramChatId: input.telegramChatId,
      method: input.method ?? "sendMessage",
      payload: input.payload,
      dedupeKey: input.dedupeKey,
    })
    .onConflictDoNothing({ target: telegramOutbox.dedupeKey })
    .returning();
  return outbox
    ? { duplicate: false as const, outbox }
    : { duplicate: true as const };
}

export async function claimTelegramOutbox(db: Db, limit = 20) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(telegramOutbox)
      .where(
        and(
          inArray(telegramOutbox.status, ["pending", "failed", "sending"]),
          sql`${telegramOutbox.availableAt} <= now()`,
        ),
      )
      .orderBy(asc(telegramOutbox.createdAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    return tx
      .update(telegramOutbox)
      .set({
        status: "sending",
        attempts: sql`${telegramOutbox.attempts} + 1`,
        availableAt: new Date(Date.now() + 2 * 60_000),
      })
      .where(
        and(
          inArray(telegramOutbox.id, ids),
          inArray(telegramOutbox.status, ["pending", "failed", "sending"]),
        ),
      )
      .returning();
  });
}

export async function completeTelegramOutbox(
  db: Db,
  input: { id: string; telegramMessageId?: string | null },
) {
  const [row] = await db
    .update(telegramOutbox)
    .set({
      status: "sent",
      sentAt: new Date(),
      telegramMessageId: input.telegramMessageId ?? null,
      lastError: null,
    })
    .where(eq(telegramOutbox.id, input.id))
    .returning();
  if (row?.conversationMessageId) {
    await db
      .update(conversationMessages)
      .set({
        deliveryStatus: "sent",
        sentAt: new Date(),
        telegramMessageId: input.telegramMessageId ?? null,
      })
      .where(eq(conversationMessages.id, row.conversationMessageId));
  }
}

export async function failTelegramOutbox(db: Db, id: string, error: string) {
  const [row] = await db
    .update(telegramOutbox)
    .set({
      status: "failed",
      lastError: error.slice(0, 2000),
      availableAt: new Date(Date.now() + 30_000),
    })
    .where(eq(telegramOutbox.id, id))
    .returning();
  if (row?.conversationMessageId) {
    await db
      .update(conversationMessages)
      .set({ deliveryStatus: "failed" })
      .where(eq(conversationMessages.id, row.conversationMessageId));
  }
}
