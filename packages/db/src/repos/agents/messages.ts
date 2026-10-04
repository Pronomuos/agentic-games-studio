import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../../client.js";
import {
  agentInbox,
  agentInstances,
  agentRuns,
  conversationMessages,
  conversations,
  games,
  telegramOutbox,
} from "../../schema.js";

export async function getOrCreateConversation(
  db: Db,
  input: { userId: string; telegramChatId: string },
) {
  const existing = await db.query.conversations.findFirst({
    where: eq(conversations.telegramChatId, input.telegramChatId),
  });
  if (existing) return existing;

  const [created] = await db
    .insert(conversations)
    .values({
      id: newId("conv"),
      userId: input.userId,
      telegramChatId: input.telegramChatId,
    })
    .onConflictDoNothing({ target: conversations.telegramChatId })
    .returning();
  if (created) return created;
  return (await db.query.conversations.findFirst({
    where: eq(conversations.telegramChatId, input.telegramChatId),
  }))!;
}

/** Atomically persists a Telegram update, Chat inbox item, and queued activation. */
export async function createChatInboundActivation(
  db: Db,
  input: {
    userId: string;
    telegramChatId: string;
    telegramUpdateId: string;
    telegramMessageId: string;
    text: string;
  },
): Promise<{ duplicate: boolean; runId?: string; agentInstanceId?: string }> {
  return db.transaction(async (tx) => {
    const [conversation] = await tx
      .insert(conversations)
      .values({
        id: newId("conv"),
        userId: input.userId,
        telegramChatId: input.telegramChatId,
      })
      .onConflictDoUpdate({
        target: conversations.telegramChatId,
        set: { updatedAt: new Date() },
      })
      .returning();

    const [chatAgent] = await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "chat", conversationId: conversation!.id })
      .onConflictDoNothing()
      .returning();
    const resolvedChatAgent =
      chatAgent ??
      (await tx.query.agentInstances.findFirst({
        where: and(
          eq(agentInstances.kind, "chat"),
          eq(agentInstances.conversationId, conversation!.id),
        ),
      }));
    if (!resolvedChatAgent) throw new Error("chat agent could not be created");

    const [message] = await tx
      .insert(conversationMessages)
      .values({
        id: newId("msg"),
        conversationId: conversation!.id,
        direction: "inbound",
        telegramUpdateId: input.telegramUpdateId,
        telegramMessageId: input.telegramMessageId,
        text: input.text,
        deliveryStatus: "sent",
        sentAt: new Date(),
      })
      .onConflictDoNothing({ target: conversationMessages.telegramUpdateId })
      .returning();
    if (!message) return { duplicate: true };

    await tx.insert(agentInbox).values({
      id: newId("inb"),
      recipientAgentId: resolvedChatAgent.id,
      conversationMessageId: message.id,
      messageType: "user_message",
      payload: { text: input.text, telegramMessageId: input.telegramMessageId },
      correlationId: message.id,
      dedupeKey: `telegram:${input.telegramUpdateId}`,
    });

    const runId = newId("run");
    await tx.insert(agentRuns).values({
      id: runId,
      gameId: null,
      userId: input.userId,
      agentInstanceId: resolvedChatAgent.id,
      kind: "chat",
      reason: "user_message",
      prompt: input.text,
      status: "queued",
    });
    return { duplicate: false, runId, agentInstanceId: resolvedChatAgent.id };
  });
}

export async function getConversationById(db: Db, id: string) {
  return db.query.conversations.findFirst({ where: eq(conversations.id, id) });
}

export async function findConversationByGame(db: Db, gameId: string) {
  const game = await db.query.games.findFirst({ where: eq(games.id, gameId) });
  if (!game) return undefined;
  return db.query.conversations.findFirst({
    where: and(
      eq(conversations.userId, game.ownerId),
      eq(conversations.status, "active"),
    ),
  });
}

// Durable agent-to-agent messages

export async function admitPendingInbox(db: Db, agentInstanceId: string) {
  const items = await db.query.agentInbox.findMany({
    where: and(
      eq(agentInbox.recipientAgentId, agentInstanceId),
      eq(agentInbox.status, "pending"),
      sql`${agentInbox.availableAt} <= now()`,
    ),
    orderBy: [asc(agentInbox.createdAt)],
  });
  if (items.length === 0) return [];
  await db
    .update(agentInbox)
    .set({ status: "admitted", admittedAt: new Date() })
    .where(inArray(agentInbox.id, items.map((item) => item.id)));
  return items;
}

export async function markInboxProcessed(db: Db, inboxIds: string[]) {
  if (inboxIds.length === 0) return;
  await db
    .update(agentInbox)
    .set({ status: "processed", processedAt: new Date() })
    .where(inArray(agentInbox.id, inboxIds));
}

export async function releaseAdmittedInbox(db: Db, inboxIds: string[]) {
  if (inboxIds.length === 0) return;
  await db
    .update(agentInbox)
    .set({ status: "pending", admittedAt: null })
    .where(
      and(
        inArray(agentInbox.id, inboxIds),
        eq(agentInbox.status, "admitted"),
      ),
    );
}

export async function createBuilderDelegation(
  db: Db,
  input: {
    chatAgentId: string;
    gameId: string;
    text: string;
    dedupeKey: string;
    correlationId?: string;
  },
) {
  return db.transaction(async (tx) => {
    const chatAgent = await tx.query.agentInstances.findFirst({
      where: eq(agentInstances.id, input.chatAgentId),
    });
    if (!chatAgent?.conversationId) throw new Error("chat agent has no conversation");
    const conversation = await tx.query.conversations.findFirst({
      where: eq(conversations.id, chatAgent.conversationId),
    });
    if (!conversation) throw new Error("conversation not found");
    const game = await tx.query.games.findFirst({
      where: and(
        eq(games.id, input.gameId),
        eq(games.ownerId, conversation.userId),
      ),
    });
    if (!game) throw new Error("game_not_found");
    if (game.origin === "external") throw new Error("external_game_requires_connected_agent");

    const [createdBuilder] = await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId: game.id })
      .onConflictDoNothing()
      .returning();
    const builder =
      createdBuilder ??
      (await tx.query.agentInstances.findFirst({
        where: and(
          eq(agentInstances.kind, "builder"),
          eq(agentInstances.gameId, game.id),
        ),
      }));
    if (!builder) throw new Error("builder agent could not be created");

    const [inbox] = await tx
      .insert(agentInbox)
      .values({
        id: newId("inb"),
        recipientAgentId: builder.id,
        senderAgentId: chatAgent.id,
        messageType: "delegation",
        payload: { text: input.text, gameId: game.id },
        correlationId: input.correlationId ?? null,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({ target: agentInbox.dedupeKey })
      .returning();
    if (!inbox) return { duplicate: true as const };

    const runId = newId("run");
    await tx.insert(agentRuns).values({
      id: runId,
      gameId: game.id,
      userId: conversation.userId,
      agentInstanceId: builder.id,
      kind: "builder",
      reason: "chat_delegation",
      prompt: input.text,
      status: "queued",
    });
    return {
      duplicate: false as const,
      runId,
      agentInstanceId: builder.id,
      gameId: game.id,
      userId: conversation.userId,
      telegramChatId: Number(conversation.telegramChatId),
    };
  });
}

export async function createChatNotification(
  db: Db,
  input: {
    gameId: string;
    builderAgentId?: string | null;
    messageType: string;
    payload: unknown;
    dedupeKey: string;
  },
) {
  return db.transaction(async (tx) => {
    const game = await tx.query.games.findFirst({
      where: eq(games.id, input.gameId),
    });
    if (!game) return null;
    const conversation = await tx.query.conversations.findFirst({
      where: and(
        eq(conversations.userId, game.ownerId),
        eq(conversations.status, "active"),
      ),
    });
    if (!conversation) return null;
    const chatAgent = await tx.query.agentInstances.findFirst({
      where: and(
        eq(agentInstances.kind, "chat"),
        eq(agentInstances.conversationId, conversation.id),
      ),
    });
    if (!chatAgent) return null;
    const [inbox] = await tx
      .insert(agentInbox)
      .values({
        id: newId("inb"),
        recipientAgentId: chatAgent.id,
        senderAgentId: input.builderAgentId ?? null,
        messageType: input.messageType,
        payload:
          input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)
            ? { ...input.payload, gameId: game.id, gameTitle: game.title }
            : { gameId: game.id, gameTitle: game.title, value: input.payload },
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({ target: agentInbox.dedupeKey })
      .returning();
    if (!inbox) return null;
    const runId = newId("run");
    await tx.insert(agentRuns).values({
      id: runId,
      gameId: input.gameId,
      userId: conversation.userId,
      agentInstanceId: chatAgent.id,
      kind: "chat",
      reason: input.messageType,
      prompt: JSON.stringify(input.payload),
      status: "queued",
    });
    return { runId, agentInstanceId: chatAgent.id };
  });
}

// Telegram delivery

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
