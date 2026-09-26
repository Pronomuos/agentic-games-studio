import type { AgentJobPayload, ChatAgentJobPayload } from "@flumen/shared";
import {
  createBuilderQueue,
  createChatQueue,
  enqueueBuilderRun,
  enqueueChatRun,
  type BuilderQueue,
  type ChatQueue,
} from "@flumen/queue";
import { env } from "./env.js";

export const builderQueue: BuilderQueue = createBuilderQueue(env.redisUrl);
export const chatQueue: ChatQueue = createChatQueue(env.redisUrl);

export async function enqueueBuilder(payload: AgentJobPayload) {
  await enqueueBuilderRun(builderQueue, payload);
}

export async function enqueueChat(payload: ChatAgentJobPayload) {
  await enqueueChatRun(chatQueue, payload);
}
