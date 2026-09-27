import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../client.js";
import { gameReleases, gameRepositories, games, projectContext } from "../schema.js";

export async function getGameRepository(db: Db, gameId: string) {
  return db.query.gameRepositories.findFirst({
    where: eq(gameRepositories.gameId, gameId),
  });
}

export async function provisionGameRepository(
  db: Db,
  input: { gameId: string; owner: string; repositoryName: string },
) {
  const [row] = await db
    .insert(gameRepositories)
    .values({
      gameId: input.gameId,
      owner: input.owner,
      repositoryName: input.repositoryName,
      status: "provisioning",
    })
    .onConflictDoUpdate({
      target: gameRepositories.gameId,
      set: { status: "provisioning", lastError: null, updatedAt: new Date() },
    })
    .returning();
  return row!;
}

export async function updateGameRepository(
  db: Db,
  gameId: string,
  patch: Partial<{
    status: "provisioning" | "ready" | "error";
    headCommit: string | null;
    lastError: string | null;
  }>,
) {
  const [row] = await db
    .update(gameRepositories)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(gameRepositories.gameId, gameId))
    .returning();
  return row ?? null;
}

export async function backfillRepositoryRevision(db: Db, gameId: string, commit: string) {
  await db.transaction(async (tx) => {
    const game = await tx.query.games.findFirst({ where: eq(games.id, gameId) });
    if (game?.draftReleaseId) {
      await tx
        .update(gameReleases)
        .set({ sourceRef: commit })
        .where(
          and(
            eq(gameReleases.id, game.draftReleaseId),
            isNull(gameReleases.sourceRef),
          ),
        );
    }
    await tx
      .update(projectContext)
      .set({ currentRevision: commit, updatedAt: new Date() })
      .where(eq(projectContext.gameId, gameId));
  });
}
