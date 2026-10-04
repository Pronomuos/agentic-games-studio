import type { AgentJobPayload, ChatAgentJobPayload } from "@flumen/shared";
import {
  createBuilderQueue,
  createChatQueue,
  createCreatorQueue,
  enqueueBuilderRun,
  enqueueChatRun,
  enqueueCreatorDeployment,
} from "@flumen/queue";
import { env } from "./env.js";

const agentQueue = createBuilderQueue(env.redisUrl);
const chatAgentQueue = createChatQueue(env.redisUrl);
const creatorQueue = createCreatorQueue(env.redisUrl);

export type { AgentJobPayload, ChatAgentJobPayload };

export async function enqueueAgentRun(payload: AgentJobPayload) {
  await enqueueBuilderRun(agentQueue, payload);
}

export async function enqueueChatAgentRun(payload: ChatAgentJobPayload) {
  await enqueueChatRun(chatAgentQueue, payload);
}

export async function enqueueCreatorRun(deploymentId: string) {
  await enqueueCreatorDeployment(creatorQueue, deploymentId);
}
