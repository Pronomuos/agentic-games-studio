import { runtimeServices, runtimeVersions, type PlatformDb } from "@flumen/platform-db";
import { and, eq, or } from "drizzle-orm";
import { Queue } from "bullmq";
import { env } from "./env.js";
import { removeArtifactPrefix } from "./storage.js";

const connection = { url: env.redisUrl };
const prefix = "flumen-platform";

let artifactCleanupQueue: Queue<{ prefix: string }> | undefined;

function cleanupQueue() {
  artifactCleanupQueue ??= new Queue<{ prefix: string }>("game-publish-cleanup", {
    connection,
    prefix,
    defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 200 },
  });
  return artifactCleanupQueue;
}

export async function enqueueArtifactCleanup(prefixToRemove: string | null | undefined) {
  if (!prefixToRemove) return;
  await cleanupQueue().add(
    "cleanup",
    { prefix: prefixToRemove },
    { jobId: `cleanup_${prefixToRemove.replaceAll("/", "_")}` },
  );
}

export async function closeArtifactCleanupQueue() {
  await artifactCleanupQueue?.close();
  artifactCleanupQueue = undefined;
}

export async function runArtifactCleanup(prefixToRemove: string, db: PlatformDb) {
  const versions = await db.select({ id: runtimeVersions.id, gameId: runtimeVersions.gameId }).from(runtimeVersions).where(or(eq(runtimeVersions.artifactPrefix, prefixToRemove), eq(runtimeVersions.bundleKey, `${prefixToRemove}/server.tar.gz`)));
  for (const version of versions) {
    const retained = await db.query.runtimeServices.findFirst({ where: and(eq(runtimeServices.gameId, version.gameId), or(eq(runtimeServices.activeVersionId, version.id), eq(runtimeServices.previousVersionId, version.id))) });
    if (retained && retained.mode !== "deleted") return;
  }
  await removeArtifactPrefix(prefixToRemove);
}
