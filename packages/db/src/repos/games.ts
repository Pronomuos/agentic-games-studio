import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { normalizeGameTitle, newGameId, newId, newReleaseId } from "@flumen/shared";
import type { GameEngine } from "@flumen/shared";
import type { Db } from "../client.js";
import {
  agentInstances,
  agentInbox,
  agentRuns,
  conversationMessages,
  conversations,
  gameDraftSnapshots,
  gameReleases,
  games,
  projectContext,
} from "../schema.js";

export async function createGame(
  db: Db,
  ownerId: string,
  engine: GameEngine,
  title: string,
) {
  const id = newGameId();
  const [game] = await db
    .insert(games)
    .values({ id, ownerId, engine, title })
    .returning();
  return game!;
}

/** One game per admitted Telegram user message, including retried Chat sessions. */
export async function createGameForChatAgent(
  db: Db,
  input: { chatAgentId: string; sourceMessageId: string; title: string },
) {
  return db.transaction(async (tx) => {
    const chatAgent = await tx.query.agentInstances.findFirst({
      where: and(
        eq(agentInstances.id, input.chatAgentId),
        eq(agentInstances.kind, "chat"),
      ),
    });
    if (!chatAgent?.conversationId) throw new Error("chat agent has no conversation");
    const source = await tx.query.agentInbox.findFirst({
      where: and(
        eq(agentInbox.id, input.sourceMessageId),
        eq(agentInbox.recipientAgentId, chatAgent.id),
        eq(agentInbox.messageType, "user_message"),
        eq(agentInbox.status, "admitted"),
      ),
    });
    if (!source?.conversationMessageId) throw new Error("source_user_message_not_admitted");
    const message = await tx.query.conversationMessages.findFirst({
      where: and(
        eq(conversationMessages.id, source.conversationMessageId),
        eq(conversationMessages.conversationId, chatAgent.conversationId),
        eq(conversationMessages.direction, "inbound"),
      ),
    });
    if (!message) throw new Error("source_user_message_not_found");
    const conversation = await tx.query.conversations.findFirst({
      where: eq(conversations.id, chatAgent.conversationId),
    });
    if (!conversation) throw new Error("conversation not found");

    const creationKey = `chat-message:${source.id}`;
    const [created] = await tx
      .insert(games)
      .values({
        id: newGameId(),
        creationKey,
        ownerId: conversation.userId,
        engine: "threejs",
        title: input.title,
      })
      .onConflictDoNothing({ target: games.creationKey })
      .returning();
    const game = created ?? await tx.query.games.findFirst({
      where: eq(games.creationKey, creationKey),
    });
    if (!game || game.ownerId !== conversation.userId) {
      throw new Error("game could not be created");
    }

    await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId: game.id })
      .onConflictDoNothing();

    return { game, duplicate: !created };
  });
}

export async function getGameById(db: Db, gameId: string) {
  return db.query.games.findFirst({ where: eq(games.id, gameId) });
}

export async function getOwnedGameById(db: Db, gameId: string, ownerId: string) {
  return db.query.games.findFirst({
    where: and(eq(games.id, gameId), eq(games.ownerId, ownerId)),
  });
}

export async function listGamesByOwner(db: Db, ownerId: string, query?: string) {
  const normalizedQuery = query?.trim().slice(0, 64);
  return db
    .select({
      gameId: games.id,
      title: games.title,
      origin: games.origin,
      summary: projectContext.summary,
      builderStatus: agentInstances.status,
      published: games.published,
      updatedAt: games.updatedAt,
    })
    .from(games)
    .leftJoin(projectContext, eq(projectContext.gameId, games.id))
    .leftJoin(
      agentInstances,
      and(
        eq(agentInstances.kind, "builder"),
        eq(agentInstances.gameId, games.id),
      ),
    )
    .where(
      normalizedQuery
        ? and(
            eq(games.ownerId, ownerId),
            or(
              ilike(games.title, `%${normalizedQuery}%`),
              ilike(projectContext.summary, `%${normalizedQuery}%`),
            ),
          )
        : eq(games.ownerId, ownerId),
    )
    .orderBy(desc(games.updatedAt))
    .limit(50);
}

export async function listPublishedGames(db: Db) {
  return db.query.games.findMany({
    where: and(eq(games.published, true), eq(games.visibility, "public")),
    orderBy: [desc(games.updatedAt)],
  });
}

export async function createRelease(
  db: Db,
  gameId: string,
  artifactUrl: string,
  sourceRef?: string,
) {
  const id = newReleaseId();
  const [release] = await db
    .insert(gameReleases)
    .values({ id, gameId, artifactUrl, sourceRef })
    .returning();
  return release!;
}

export async function setDraftRelease(
  db: Db,
  gameId: string,
  releaseId: string,
  previewUrl?: string,
) {
  const [updated] = await db
    .update(games)
    .set({
      draftReleaseId: releaseId,
      draftPreviewUrl: previewUrl ?? null,
      updatedAt: new Date(),
    })
    .where(eq(games.id, gameId))
    .returning();

  await db.insert(gameDraftSnapshots).values({
    id: newId("snap"),
    gameId,
    releaseId,
  }).onConflictDoNothing();

  return updated!;
}

export async function publishGame(db: Db, gameId: string, title: string) {
  const normalized = normalizeGameTitle(title);
  if (!normalized) {
    throw new Error("Title required");
  }
  const game = await getGameById(db, gameId);
  if (!game?.draftReleaseId) {
    throw new Error("No draft to publish");
  }
  const [updated] = await db
    .update(games)
    .set({
      title: normalized,
      liveReleaseId: game.draftReleaseId,
      published: true,
      updatedAt: new Date(),
    })
    .where(eq(games.id, gameId))
    .returning();
  return updated!;
}

export async function undoDraft(db: Db, gameId: string) {
  const snapshots = await db.query.gameDraftSnapshots.findMany({
    where: eq(gameDraftSnapshots.gameId, gameId),
    orderBy: [desc(gameDraftSnapshots.createdAt)],
    limit: 2,
  });

  if (snapshots.length < 2) {
    return { ok: false as const, reason: "nothing to undo" };
  }

  const previous = snapshots[1]!;
  const [updated] = await db
    .update(games)
    .set({ draftReleaseId: previous.releaseId, updatedAt: new Date() })
    .where(eq(games.id, gameId))
    .returning();

  return { ok: true as const, game: updated! };
}

export async function createRollbackRun(db: Db, gameId: string, userId: string) {
  return db.transaction(async (tx) => {
    const snapshots = await tx.query.gameDraftSnapshots.findMany({
      where: eq(gameDraftSnapshots.gameId, gameId),
      orderBy: [desc(gameDraftSnapshots.createdAt)],
      limit: 2,
      with: { release: true },
    });
    const previous = snapshots[1]?.release;
    if (!previous?.sourceRef) {
      return { ok: false as const, reason: "nothing to undo" };
    }
    const existingRun = await tx.query.agentRuns.findFirst({
      where: and(
        eq(agentRuns.gameId, gameId),
        eq(agentRuns.reason, "rollback"),
        eq(agentRuns.targetCommit, previous.sourceRef),
        inArray(agentRuns.status, ["queued", "running", "building", "waiting"]),
      ),
    });
    if (existingRun) {
      return {
        ok: true as const,
        run: existingRun,
        targetRelease: previous,
        duplicate: true,
      };
    }
    const [createdAgent] = await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId })
      .onConflictDoNothing()
      .returning();
    const builder = createdAgent ?? await tx.query.agentInstances.findFirst({
      where: and(
        eq(agentInstances.kind, "builder"),
        eq(agentInstances.gameId, gameId),
      ),
    });
    if (!builder) throw new Error("builder agent could not be created");
    const [run] = await tx
      .insert(agentRuns)
      .values({
        id: newId("run"),
        gameId,
        userId,
        agentInstanceId: builder.id,
        kind: "builder",
        reason: "rollback",
        prompt: "Restore the previous game release",
        status: "queued",
        targetCommit: previous.sourceRef,
      })
      .returning();
    return { ok: true as const, run: run!, targetRelease: previous, duplicate: false };
  });
}

export async function createAgentRun(
  db: Db,
  gameId: string,
  userId: string,
  prompt: string,
) {
  return db.transaction(async (tx) => {
    const [createdAgent] = await tx
      .insert(agentInstances)
      .values({ id: newId("agt"), kind: "builder", gameId })
      .onConflictDoNothing()
      .returning();
    const builder =
      createdAgent ??
      (await tx.query.agentInstances.findFirst({
        where: and(
          eq(agentInstances.kind, "builder"),
          eq(agentInstances.gameId, gameId),
        ),
      }));
    if (!builder) throw new Error("builder agent could not be created");
    const id = newId("run");
    const [run] = await tx
      .insert(agentRuns)
      .values({
        id,
        gameId,
        userId,
        agentInstanceId: builder.id,
        kind: "builder",
        reason: "direct_builder_prompt",
        prompt,
        status: "queued",
      })
      .returning();
    return run!;
  });
}

export async function getAgentRunById(db: Db, runId: string) {
  const [run] = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.id, runId))
    .limit(1);
  return run ?? null;
}

export async function listRecentAgentRuns(db: Db, limit = 20) {
  return db
    .select()
    .from(agentRuns)
    .orderBy(desc(agentRuns.createdAt))
    .limit(limit);
}

export async function updateAgentRun(
  db: Db,
  runId: string,
  patch: Partial<{
    status: "queued" | "running" | "building" | "succeeded" | "failed";
    error: string | null;
    creditsCharged: number;
    leaseOwner: string | null;
    leaseUntil: Date | null;
    baseCommit: string | null;
    resultCommit: string | null;
    targetCommit: string | null;
    finishedAt: Date;
  }>,
) {
  const [updated] = await db
    .update(agentRuns)
    .set(patch)
    .where(eq(agentRuns.id, runId))
    .returning();
  return updated!;
}

export async function updateGameSandbox(
  db: Db,
  gameId: string,
  sandboxId: string | null,
  openCodeSessionId?: string | null,
) {
  const [updated] = await db
    .update(games)
    .set({
      sandboxId,
      openCodeSessionId: openCodeSessionId ?? undefined,
      updatedAt: new Date(),
    })
    .where(eq(games.id, gameId))
    .returning();
  return updated!;
}
