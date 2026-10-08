import { and, desc, eq, isNull } from "drizzle-orm";
import { creatorDeployments, creatorFollows, games, notifications, type PlatformDb } from "@flumen/platform-db";
import { id } from "../ids.js";

export function gameDto(game: typeof games.$inferSelect, deployment?: typeof creatorDeployments.$inferSelect | null) {
  return {
    id: game.id,
    title: game.title,
    slug: game.slug,
    description: game.description,
    category: game.category,
    tags: game.tags,
    engine: game.engine,
    visibility: game.visibility,
    thumbnailUrl: game.thumbnailUrl,
    draftReleaseId: game.draftReleaseId,
    liveReleaseId: game.liveReleaseId,
    publishedAt: game.publishedAt,
    deployment: deployment ? {
      id: deployment.id,
      status: deployment.status,
      errorCode: deployment.errorCode,
      errorMessage: deployment.errorMessage,
      releaseId: deployment.releaseId,
    } : null,
  };
}

export async function publishGameRelease(
  db: PlatformDb,
  input: { userId: string; gameId: string; deploymentId?: string; visibility: "public" | "unlisted" },
) {
  return db.transaction(async (tx) => {
    const game = await tx.query.games.findFirst({ where: and(eq(games.id, input.gameId), eq(games.ownerId, input.userId), isNull(games.archivedAt)) });
    if (!game) throw new Error("game_not_found");
    const deployment = input.deploymentId
      ? await tx.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.id, input.deploymentId), eq(creatorDeployments.gameId, game.id), eq(creatorDeployments.status, "ready")) })
      : await tx.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.gameId, game.id), eq(creatorDeployments.status, "ready")), orderBy: [desc(creatorDeployments.createdAt)] });
    const releaseId = deployment?.releaseId ?? game.draftReleaseId;
    if (!releaseId) throw new Error("release_not_ready");
    const firstPublic = game.visibility !== "public" && input.visibility === "public";
    const [updated] = await tx.update(games).set({
      liveReleaseId: releaseId,
      draftReleaseId: releaseId,
      visibility: input.visibility,
      publishedAt: game.publishedAt ?? new Date(),
      updatedAt: new Date(),
    }).where(eq(games.id, game.id)).returning();
    if (firstPublic) {
      const followers = await tx.select({ userId: creatorFollows.followerId }).from(creatorFollows).where(eq(creatorFollows.creatorId, game.ownerId));
      for (const follower of followers) {
        await tx.insert(notifications).values({
          id: id("ntf"), userId: follower.userId, actorUserId: game.ownerId, gameId: game.id,
          type: "creator_published", dedupeKey: `published:${game.id}:${releaseId}:${follower.userId}`,
        }).onConflictDoNothing();
      }
    }
    return updated!;
  });
}
