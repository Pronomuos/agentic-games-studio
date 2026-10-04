import "./tunnel-env-revision.js";
import { Worker } from "bullmq";
import type { AgentJobPayload } from "@flumen/shared";
import { BUILDER_QUEUE_NAME, CREATOR_QUEUE_NAME, createCreatorQueue, enqueueCreatorDeployment } from "@flumen/queue";
import { createDb, listRetryableCreatorDeployments } from "@flumen/db";
import { assertWorkerProductionConfigured, env } from "./env.js";
import { processAgentRun } from "./agent/run.js";
import { processCreatorDeployment } from "./creator-deploy.js";

assertWorkerProductionConfigured();
const db = createDb(env.databaseUrl);

const worker = new Worker<AgentJobPayload>(
  BUILDER_QUEUE_NAME,
  async (job) => {
    await processAgentRun(db, job.data, {
      attemptsMade: job.attemptsMade,
      maxAttempts: typeof job.opts.attempts === "number" ? job.opts.attempts : 1,
    });
  },
  {
    connection: { url: env.redisUrl },
    concurrency: env.workerConcurrency,
  },
);

worker.on("failed", (job, err) => {
  console.error("[worker] job failed", job?.id, err);
});

worker.on("completed", (job) => {
  console.log("[worker] job completed", job.id);
});

if (env.creatorDeploymentsEnabled) {
  const creatorWorker = new Worker<{ deploymentId: string }>(
    CREATOR_QUEUE_NAME,
    async (job) => processCreatorDeployment(db, job.data.deploymentId),
    { connection: { url: env.redisUrl }, concurrency: 2 },
  );
  creatorWorker.on("failed", (job, error) => {
    console.error("[creator] deployment failed", job?.id, error);
  });
  const creatorQueue = createCreatorQueue(env.redisUrl);
  async function reconcileCreatorDeployments() {
    for (const row of await listRetryableCreatorDeployments(db)) {
      const job = await creatorQueue.getJob(row.id);
      if (!job) await enqueueCreatorDeployment(creatorQueue, row.id);
      else {
        const state = await job.getState();
        if (state === "failed") await job.retry();
        else if (state === "completed") {
          await job.remove();
          await enqueueCreatorDeployment(creatorQueue, row.id);
        }
      }
    }
  }
  void reconcileCreatorDeployments().catch((error) => console.error("[creator] reconcile", error));
  setInterval(() => {
    void reconcileCreatorDeployments().catch((error) => console.error("[creator] reconcile", error));
  }, 60_000).unref();
}

const langsmithOn =
  env.langsmithTracing && Boolean(env.langsmithApiKey);
console.log(
  `Worker running (concurrency=${env.workerConcurrency}, langsmith=${langsmithOn ? env.langsmithProject : "off"})`,
);
