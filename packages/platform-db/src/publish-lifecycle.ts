import { and, eq } from "drizzle-orm";
import type { PlatformDb } from "./client.js";
import { mcpIngestJobs } from "./mcp-schema.js";
import { games } from "./schema.js";

export async function advancePublishAfterUpload(db: PlatformDb, gameId: string, generation: number) {
  const game = await db.query.games.findFirst({
    where: and(eq(games.id, gameId), eq(games.publishGeneration, generation), eq(games.publishStatus, "uploading")),
  });
  if (!game?.publishKind || !game.publishSha256) return null;
  const ingest = await db.query.mcpIngestJobs.findFirst({ where: and(eq(mcpIngestJobs.gameId, gameId), eq(mcpIngestJobs.generation, generation), eq(mcpIngestJobs.state, "pending")) });
  if (ingest) return null;
  const nextStatus = game.publishKind === "source" ? "building" : "validating";
  const [updated] = await db.update(games).set({
    publishStatus: nextStatus,
    publishUpdatedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(eq(games.id, gameId), eq(games.publishGeneration, generation), eq(games.publishStatus, "uploading"))).returning();
  return updated ?? null;
}
