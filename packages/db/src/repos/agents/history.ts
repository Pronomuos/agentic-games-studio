import { eq, sql } from "drizzle-orm";
import { newId } from "@flumen/shared";
import type { Db } from "../../client.js";
import {
  agentEvents,
  agentInstances,
  usageEvents,
  users,
} from "../../schema.js";

export interface OpenCodeEventInput {
  eventType: string;
  role?: string | null;
  openCodeSessionId?: string | null;
  openCodeMessageId?: string | null;
  openCodePartId?: string | null;
  payload: unknown;
}

export async function listRecentAgentEvents(
  db: Db,
  agentInstanceId: string,
  limit = 100,
) {
  const rows = await db.query.agentEvents.findMany({
    where: eq(agentEvents.agentInstanceId, agentInstanceId),
    orderBy: [sql`${agentEvents.sequence} desc`],
    limit,
  });
  return rows.reverse();
}

export async function appendAgentEvents(
  db: Db,
  input: { agentInstanceId: string; runId?: string | null; events: OpenCodeEventInput[] },
) {
  if (input.events.length === 0) return;
  await db.transaction(async (tx) => {
    const agent = await tx.query.agentInstances.findFirst({
      where: eq(agentInstances.id, input.agentInstanceId),
    });
    if (!agent) throw new Error("agent instance not found");
    let sequence = agent.lastEventSequence;
    const previous = await tx.query.agentEvents.findFirst({
      where: eq(agentEvents.agentInstanceId, input.agentInstanceId),
      orderBy: [sql`${agentEvents.sequence} desc`],
    });
    let parentEventId: string | null = previous?.id ?? null;
    for (const event of input.events) {
      sequence += 1;
      const inserted: Array<{ id: string }> = await tx
        .insert(agentEvents)
        .values({
          id: newId("evt"),
          agentInstanceId: input.agentInstanceId,
          runId: input.runId ?? null,
          parentEventId,
          sequence,
          eventType: event.eventType,
          role: event.role ?? null,
          openCodeSessionId: event.openCodeSessionId ?? null,
          openCodeMessageId: event.openCodeMessageId ?? null,
          openCodePartId: event.openCodePartId ?? null,
          payload: event.payload,
        })
        .onConflictDoNothing()
        .returning({ id: agentEvents.id });
      if (inserted[0]) parentEventId = inserted[0].id;
    }
    await tx
      .update(agentInstances)
      .set({ lastEventSequence: sequence, updatedAt: new Date() })
      .where(eq(agentInstances.id, input.agentInstanceId));
  });
}

// Usage and billing

export async function recordUsageEvent(
  db: Db,
  input: typeof usageEvents.$inferInsert,
) {
  const [created] = await db
    .insert(usageEvents)
    .values(input)
    .onConflictDoNothing({ target: usageEvents.billingKey })
    .returning();
  return created ?? null;
}

export async function recordUsageAndCharge(
  db: Db,
  input: {
    id: string;
    userId: string;
    agentInstanceId: string;
    runId: string;
    provider: string;
    model: string;
    providerRequestId?: string | null;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
    credits: number;
    billingKey: string;
  },
) {
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(usageEvents)
      .values({
        id: input.id,
        userId: input.userId,
        agentInstanceId: input.agentInstanceId,
        runId: input.runId,
        provider: input.provider,
        model: input.model,
        providerRequestId: input.providerRequestId ?? null,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cacheReadTokens: input.cacheReadTokens,
        cacheWriteTokens: input.cacheWriteTokens,
        costUsd: input.costUsd.toFixed(8),
        creditsCharged: input.credits,
        billingKey: input.billingKey,
        chargedAt: new Date(),
      })
      .onConflictDoNothing({ target: usageEvents.billingKey })
      .returning();
    if (!created) return null;
    if (input.credits > 0) {
      await tx
        .update(users)
        .set({ agentCredits: sql`greatest(${users.agentCredits} - ${input.credits}, 0)` })
        .where(eq(users.id, input.userId));
    }
    return created;
  });
}
