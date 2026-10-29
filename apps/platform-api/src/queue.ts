import { Queue } from "bullmq";
import { env } from "./env.js";

const queueOptions = { connection: { url: env.redisUrl }, prefix: "flumen-platform" } as const;

export const publishQueue = new Queue<{ gameId: string; generation: number }>("game-publish", {
  ...queueOptions,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 500 },
});

export const emailQueue = new Queue<{ to: string; subject: string; text: string; expiresAt?: number }>("email", {
  ...queueOptions,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: true, removeOnFail: { age: 86_400, count: 200 } },
});

export function gamePublishJobId(gameId: string, generation: number) {
  return `publish_${gameId}_${generation}`;
}

export async function enqueuePublish(gameId: string, generation: number) {
  const jobId = gamePublishJobId(gameId, generation);
  const existing = await publishQueue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "failed" || state === "completed") await existing.remove();
    else return;
  }
  await publishQueue.add("publish", { gameId, generation }, { jobId });
}

export const artifactCleanupQueue = new Queue<{ prefix: string }>("game-publish-cleanup", {
  ...queueOptions,
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 200 },
});

export async function enqueueArtifactCleanup(prefix: string | null | undefined) {
  if (!prefix) return;
  await artifactCleanupQueue.add("cleanup", { prefix }, { jobId: `cleanup_${prefix.replaceAll("/", "_")}` });
}

export const mcpIngestQueue = new Queue<{ ingestId: string }>("mcp-ingest", {
  ...queueOptions,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 200, removeOnFail: 200 },
});
export async function enqueueMcpIngest(ingestId: string) {
  await mcpIngestQueue.add("ingest", { ingestId }, { jobId: ingestId });
}
