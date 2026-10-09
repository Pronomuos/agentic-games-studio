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

export async function runArtifactCleanup(prefixToRemove: string) {
  await removeArtifactPrefix(prefixToRemove);
}
