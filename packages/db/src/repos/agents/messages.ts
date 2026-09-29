import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../../client.js";
import {
  agentInbox,
  agentInstances,
  agentRuns,
  conversationMessages,
  conversations,
} from "../../schema.js";

export async function getOrCreateConversation(
  db: Db,
  input: { userId: string; telegramChatId: string; activeGameId?: string | null },
) {
  const existing = await db.query.conversations.findFirst({
    where: eq(conversations.telegramChatId, input.telegramChatId),
  });
  if (existing) {
    if (input.activeGameId && existing.activeGameId !== input.activeGameId) {
      const [updated] = await db
        .update(conversations)
        .set({ activeGameId: input.activeGameId, updatedAt: new Date() })
        .where(eq(conversations.id, existing.id))
        .returning();
      return updated!;
    }
    return existing;
  }

  const [created] = await db
    .insert(conversations)
    .values({
      id: newId("conv"),
      userId: input.userId,
      telegramChatId: input.telegramChatId,
      activeGameId: input.activeGameId ?? null,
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
    activeGameId: string;
  },
): Promise<{ duplicate: boolean; runId?: string; agentInstanceId?: string }> {
  return db.transaction(async (tx) => {
    const [conversation] = await tx
      .insert(conversations)
      .values({
        id: newId("conv"),
        userId: input.userId,
        telegramChatId: input.telegramChatId,
        activeGameId: input.activeGameId,
      })
      .onConflictDoUpdate({
        target: conversations.telegramChatId,
        set: { activeGameId: input.activeGameId, updatedAt: new Date() },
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

    await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId: input.activeGameId })
      .onConflictDoNothing();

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
      gameId: input.activeGameId,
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
  return db.query.conversations.findFirst({
    where: and(
      eq(conversations.activeGameId, gameId),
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
  input: { chatAgentId: string; text: string; dedupeKey: string; correlationId?: string },
) {
  return db.transaction(async (tx) => {
    const chatAgent = await tx.query.agentInstances.findFirst({
      where: eq(agentInstances.id, input.chatAgentId),
    });
    if (!chatAgent?.conversationId) throw new Error("chat agent has no conversation");
    const conversation = await tx.query.conversations.findFirst({
      where: eq(conversations.id, chatAgent.conversationId),
    });
    if (!conversation?.activeGameId) throw new Error("conversation has no active game");

    const [createdBuilder] = await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId: conversation.activeGameId })
      .onConflictDoNothing()
      .returning();
    const builder =
      createdBuilder ??
      (await tx.query.agentInstances.findFirst({
        where: and(
          eq(agentInstances.kind, "builder"),
          eq(agentInstances.gameId, conversation.activeGameId),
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
        payload: { text: input.text },
        correlationId: input.correlationId ?? null,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({ target: agentInbox.dedupeKey })
      .returning();
    if (!inbox) return { duplicate: true as const };

    const runId = newId("run");
    await tx.insert(agentRuns).values({
      id: runId,
      gameId: conversation.activeGameId,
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
      gameId: conversation.activeGameId,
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
    const conversation = await tx.query.conversations.findFirst({
      where: and(
        eq(conversations.activeGameId, input.gameId),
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
        payload: input.payload,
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
