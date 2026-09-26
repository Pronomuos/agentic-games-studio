import type { AgentJobPayload, ChatAgentJobPayload } from "@flumen/shared";
import {
  createBuilderQueue,
  createChatQueue,
  enqueueBuilderRun,
  enqueueChatRun,
} from "@flumen/queue";
import { env } from "./env.js";

const agentQueue = createBuilderQueue(env.redisUrl);
const chatAgentQueue = createChatQueue(env.redisUrl);

export type { AgentJobPayload, ChatAgentJobPayload };

export async function enqueueAgentRun(payload: AgentJobPayload) {
  await enqueueBuilderRun(agentQueue, payload);
}

export async function enqueueChatAgentRun(payload: ChatAgentJobPayload) {
  await enqueueChatRun(chatAgentQueue, payload);
}
