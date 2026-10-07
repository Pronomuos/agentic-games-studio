import { Queue } from "bullmq";
import { env } from "./env.js";

const queueOptions = { connection: { url: env.redisUrl }, prefix: "flumen-platform" } as const;

export const deploymentQueue = new Queue<{ deploymentId: string }>("creator-deployments", {
  ...queueOptions,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 500 },
});

export const emailQueue = new Queue<{ to: string; subject: string; text: string }>("email", {
  ...queueOptions,
  defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 5_000 }, removeOnComplete: 500 },
});

export async function enqueueDeployment(deploymentId: string) {
  const existing = await deploymentQueue.getJob(deploymentId);
  if (existing) {
    const state = await existing.getState();
    if (state === "failed" || state === "completed") await existing.remove();
    else return;
  }
  await deploymentQueue.add("validate", { deploymentId }, { jobId: deploymentId });
}
