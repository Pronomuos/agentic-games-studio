import { Worker } from "bullmq";
import type { ChatAgentJobPayload } from "@flumen/shared";
import { CHAT_QUEUE_NAME } from "@flumen/queue";
import { createDb } from "@flumen/db";
import { processChatRun } from "./chat-run.js";
import { assertChatAgentConfigured, env } from "./env.js";
import { ensureOpenCodeServer, langsmithStatus } from "./opencode.js";
import { deliverTelegramOutbox, reconcileRuns } from "./background.js";
import { startToolServer } from "./tool-server.js";
import { prepareChatWorkspace } from "./workspace.js";

assertChatAgentConfigured();
prepareChatWorkspace();
const db = createDb(env.databaseUrl);
const toolServer = startToolServer(db);
await ensureOpenCodeServer();

const worker = new Worker<ChatAgentJobPayload>(
  CHAT_QUEUE_NAME,
  async (job) => {
    await processChatRun(db, job.data, {
      attemptsMade: job.attemptsMade,
      maxAttempts: typeof job.opts.attempts === "number" ? job.opts.attempts : 1,
    });
  },
  {
    connection: { url: env.redisUrl },
    concurrency: env.workerConcurrency,
  },
);

worker.on("failed", (job, error) => {
  console.error("[chat-agent] activation failed", job?.id, error);
});
worker.on("completed", (job) => {
  console.info("[chat-agent] activation completed", job.id);
});

let outboxRunning = false;
let reconcileRunning = false;
const outboxTimer = setInterval(async () => {
  if (outboxRunning) return;
  outboxRunning = true;
  try {
    await deliverTelegramOutbox(db);
  } catch (error) {
    console.error("[chat-agent] outbox loop failed", error);
  } finally {
    outboxRunning = false;
  }
}, 1_000);

const reconcileTimer = setInterval(async () => {
  if (reconcileRunning) return;
  reconcileRunning = true;
  try {
    await reconcileRuns(db);
  } catch (error) {
    console.error("[chat-agent] reconciler failed", error);
  } finally {
    reconcileRunning = false;
  }
}, 15_000);

await deliverTelegramOutbox(db);
await reconcileRuns(db);
console.info(
  `[chat-agent] running (concurrency=${env.workerConcurrency}, langsmith=${langsmithStatus()})`,
);

async function shutdown() {
  clearInterval(outboxTimer);
  clearInterval(reconcileTimer);
  await worker.close();
  toolServer.close();
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
