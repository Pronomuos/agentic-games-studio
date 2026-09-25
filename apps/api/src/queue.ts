import type { AgentJobPayload } from "@flumen/shared";
import { Queue } from "bullmq";
import { env } from "./env.js";

const connection = { url: env.redisUrl };

export const agentQueue = new Queue("agent-runs", { connection });

export type { AgentJobPayload };

export async function enqueueAgentRun(payload: AgentJobPayload) {
  await agentQueue.add("run-opencode", payload, {
    removeOnComplete: 100,
    removeOnFail: 200,
  });
}
