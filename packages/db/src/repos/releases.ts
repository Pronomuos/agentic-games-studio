import { eq } from "drizzle-orm";
import type { Db } from "../client.js";
import { gameReleases } from "../schema.js";

export async function getReleaseById(db: Db, releaseId: string) {
  return db.query.gameReleases.findFirst({
    where: eq(gameReleases.id, releaseId),
  });
}

export async function updateReleaseArtifactUrl(
  db: Db,
  releaseId: string,
  artifactUrl: string,
) {
  const [updated] = await db
    .update(gameReleases)
    .set({ artifactUrl })
    .where(eq(gameReleases.id, releaseId))
    .returning();
  return updated!;
}
