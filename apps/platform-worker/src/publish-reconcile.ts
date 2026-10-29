import { readUploadArchiveHead } from "@flumen/platform-publish";
import { existsSync, statSync } from "node:fs";
import { S3Client } from "@aws-sdk/client-s3";
import { advancePublishAfterUpload, games, type PlatformDb } from "@flumen/platform-db";
import { eq } from "drizzle-orm";
import { localPublishUploadPath, publishUploadKey } from "./deploy.js";
import { env } from "./env.js";
import { storageClient } from "./storage.js";

function uploadArchiveReady(
  game: Pick<typeof games.$inferSelect, "id" | "publishGeneration" | "publishKind">,
  objectStorage: S3Client | null,
) {
  if (!game.publishKind) return false;
  if (objectStorage) {
    return readUploadArchiveHead(env, objectStorage, publishUploadKey(game.id, game.publishGeneration, game.publishKind))
      .then(({ head }) => Boolean(head.ContentLength && head.ContentLength <= env.maxArchiveBytes)).catch(() => false);
  }
  const path = localPublishUploadPath(game.id, game.publishGeneration, game.publishKind);
  return Promise.resolve(existsSync(path) && statSync(path).size <= env.maxArchiveBytes);
}

export async function reconcileWaitingUploads(
  db: PlatformDb,
  enqueue: (gameId: string, generation: number) => Promise<void>,
) {
  const waiting = await db.query.games.findMany({ where: eq(games.publishStatus, "uploading"), limit: 100 });
  const objectStorage = storageClient();
  for (const game of waiting) {
    if (!game.publishSha256) continue;
    if (!await uploadArchiveReady(game, objectStorage)) continue;
    const updated = await advancePublishAfterUpload(db, game.id, game.publishGeneration);
    if (updated) await enqueue(game.id, game.publishGeneration);
  }
}
