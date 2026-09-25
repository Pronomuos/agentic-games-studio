import "./tunnel-env-revision.js";
import { Worker } from "bullmq";
import type { AgentJobPayload } from "@flumen/shared";
import { createDb } from "@flumen/db";
import { assertWorkerProductionConfigured, env } from "./env.js";
import { processAgentRun } from "./agent-run.js";

assertWorkerProductionConfigured();
const db = createDb(env.databaseUrl);

const worker = new Worker<AgentJobPayload>(
  "agent-runs",
  async (job) => {
    await processAgentRun(db, job.data);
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
