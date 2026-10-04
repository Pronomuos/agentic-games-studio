import { Queue, type JobsOptions } from "bullmq";
import type { AgentJobPayload, ChatAgentJobPayload } from "@flumen/shared";

export const BUILDER_QUEUE_NAME = "agent-runs";
export const CHAT_QUEUE_NAME = "chat-runs";
export const CREATOR_QUEUE_NAME = "creator-deployments";
export type CreatorJobPayload = { deploymentId: string };
export type BuilderQueue = Queue<AgentJobPayload>;
export type ChatQueue = Queue<ChatAgentJobPayload>;
export type CreatorQueue = Queue<CreatorJobPayload>;

export const builderJobOptions: JobsOptions = {
  attempts: 100,
  backoff: { type: "fixed", delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 200,
};

export const chatJobOptions: JobsOptions = {
  attempts: 100,
  backoff: { type: "fixed", delay: 2_000 },
  removeOnComplete: 200,
  removeOnFail: 500,
};

export function createBuilderQueue(redisUrl: string): BuilderQueue {
  return new Queue<AgentJobPayload>(BUILDER_QUEUE_NAME, {
    connection: { url: redisUrl },
  });
}

export function createChatQueue(redisUrl: string): ChatQueue {
  return new Queue<ChatAgentJobPayload>(CHAT_QUEUE_NAME, {
    connection: { url: redisUrl },
  });
}

export async function enqueueBuilderRun(
  queue: Queue<AgentJobPayload>,
  payload: AgentJobPayload,
) {
  await queue.add("run-opencode", payload, {
    ...builderJobOptions,
    jobId: payload.runId,
  });
}

export async function enqueueChatRun(
  queue: Queue<ChatAgentJobPayload>,
  payload: ChatAgentJobPayload,
) {
  await queue.add("run-chat-agent", payload, {
    ...chatJobOptions,
    jobId: payload.runId,
  });
}

export function createCreatorQueue(redisUrl: string): CreatorQueue {
  return new Queue<CreatorJobPayload>(CREATOR_QUEUE_NAME, { connection: { url: redisUrl } });
}

export async function enqueueCreatorDeployment(queue: CreatorQueue, deploymentId: string) {
  await queue.add("validate-and-release", { deploymentId }, {
    attempts: 8,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: 100,
    removeOnFail: 200,
    jobId: deploymentId,
  });
}
