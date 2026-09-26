import type { ChatAgentJobPayload } from "@flumen/shared";
import { createChatQueue, enqueueChatRun as addChatRun } from "@flumen/queue";
import { env } from "./env.js";

const chatQueue = createChatQueue(env.redisUrl);

export async function enqueueChatRun(payload: ChatAgentJobPayload) {
  await addChatRun(chatQueue, payload);
}
