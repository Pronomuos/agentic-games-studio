import { and, desc, eq, inArray } from "drizzle-orm";
import { normalizeGameTitle, newGameId, newId, newReleaseId } from "@flumen/shared";
import type { GameEngine } from "@flumen/shared";
import type { Db } from "../client.js";
import {
  agentInstances,
  agentRuns,
  gameDraftSnapshots,
  gameReleases,
  games,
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

export async function getGameById(db: Db, gameId: string) {
  return db.query.games.findFirst({ where: eq(games.id, gameId) });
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
