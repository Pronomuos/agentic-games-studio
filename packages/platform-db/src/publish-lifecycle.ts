import { and, eq } from "drizzle-orm";
import type { PlatformDb } from "./client.js";
import { games } from "./schema.js";

export async function advancePublishAfterUpload(db: PlatformDb, gameId: string, generation: number) {
  const game = await db.query.games.findFirst({
    where: and(eq(games.id, gameId), eq(games.publishGeneration, generation), eq(games.publishStatus, "uploading")),
  });
  if (!game?.publishKind) return null;
  const nextStatus = game.publishKind === "source" ? "building" : "validating";
  const [updated] = await db.update(games).set({
    publishStatus: nextStatus,
    publishUpdatedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(eq(games.id, gameId), eq(games.publishGeneration, generation), eq(games.publishStatus, "uploading"))).returning();
  return updated ?? null;
}
