import "./tunnel-env-revision.js";
import { Worker } from "bullmq";
import type { AgentJobPayload } from "@flumen/shared";
import { BUILDER_QUEUE_NAME } from "@flumen/queue";
import { createDb } from "@flumen/db";
import { assertWorkerProductionConfigured, env } from "./env.js";
import { processAgentRun } from "./agent/run.js";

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

const langsmithOn =
  env.langsmithTracing && Boolean(env.langsmithApiKey);
console.log(
  `Worker running (concurrency=${env.workerConcurrency}, langsmith=${langsmithOn ? env.langsmithProject : "off"})`,
);
