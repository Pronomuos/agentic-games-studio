import { usesObjectStorage } from "@flumen/platform-publish";
import { readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { games, type PlatformDb } from "@flumen/platform-db";
import { env } from "../env.js";
import { collectGameStorageCleanupPrefixes } from "../publish-state.js";
import { enqueueArtifactCleanup } from "../queue.js";

export { collectGameStorageCleanupPrefixes };

async function removeLocalUploadArtifacts(gameId: string) {
  if (usesObjectStorage(env.releaseStorage)) return;
  let names: string[];
  try {
    names = await readdir(env.localUploadsRoot);
  } catch {
    return;
  }
  const prefix = `${gameId}.`;
  await Promise.all(names.filter((name) => name.startsWith(prefix)).map((name) => unlink(join(env.localUploadsRoot, name)).catch(() => undefined)));
}

export async function deleteGameForOwner(db: PlatformDb, ownerId: string, gameId: string) {
  const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, ownerId)) });
  if (!game) return null;

  const [deleted] = await db.transaction(async (tx) => {
    const { tombstoneRuntime } = await import("@flumen/platform-db");
    await tombstoneRuntime(tx, gameId);
    return tx.delete(games).where(and(eq(games.id, gameId), eq(games.ownerId, ownerId))).returning({ id: games.id });
  });
  if (deleted) {
    for (const prefix of collectGameStorageCleanupPrefixes(game)) void enqueueArtifactCleanup(prefix).catch(() => undefined);
    const { runtimeVersions } = await import("@flumen/platform-db");
    const versions = await db.query.runtimeVersions.findMany({ where: eq(runtimeVersions.gameId, gameId) });
    for (const version of versions) {
      void enqueueArtifactCleanup(version.artifactPrefix).catch(() => undefined);
      if (version.bundleKey) void enqueueArtifactCleanup(`runtime/${gameId}/${version.id}`).catch(() => undefined);
    }
    void removeLocalUploadArtifacts(game.id).catch(() => undefined);
  }
  return deleted ? { deleted: true as const } : null;
}
