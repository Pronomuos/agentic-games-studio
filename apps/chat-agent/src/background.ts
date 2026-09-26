import type { Db } from "@flumen/db";
import {
  claimTelegramOutbox,
  completeTelegramOutbox,
  failTelegramOutbox,
  findConversationByGame,
  listRecoverableRuns,
  requeueStaleRun,
} from "@flumen/db";
import { env } from "./env.js";
import { builderQueue, chatQueue, enqueueBuilder, enqueueChat } from "./queues.js";

export async function deliverTelegramOutbox(db: Db) {
  const rows = await claimTelegramOutbox(db);
  for (const row of rows) {
    try {
      if (!env.telegramBotToken) {
        console.info("[telegram-outbox-mock]", row.method, row.payload);
        await completeTelegramOutbox(db, { id: row.id });
        continue;
      }
      const response = await fetch(
        `https://api.telegram.org/bot${env.telegramBotToken}/${row.method}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(row.payload),
        },
      );
      const data = (await response.json()) as {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number };
      };
      if (!response.ok || !data.ok) {
        throw new Error(data.description ?? `Telegram HTTP ${response.status}`);
      }
      await completeTelegramOutbox(db, {
        id: row.id,
        telegramMessageId: data.result?.message_id
          ? String(data.result.message_id)
          : null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await failTelegramOutbox(db, row.id, message);
    }
  }
}

// Repairs durable runs whose queue job was lost or whose lease expired.

export async function reconcileRuns(db: Db) {
  const runs = await listRecoverableRuns(db);
  for (const candidate of runs) {
    const run = await requeueStaleRun(db, candidate.id);
    if (!run?.agentInstanceId) continue;
    if (run.kind === "chat") {
      await ensureJob(chatQueue, run.id, async () => {
        await enqueueChat({ runId: run.id, agentInstanceId: run.agentInstanceId! });
      });
      continue;
    }
    if (!run.gameId) continue;
    const conversation = await findConversationByGame(db, run.gameId);
    await ensureJob(builderQueue, run.id, async () => {
      await enqueueBuilder({
        runId: run.id,
        gameId: run.gameId!,
        userId: run.userId,
        prompt: run.prompt,
        isNewGame: false,
        telegramChatId: conversation ? Number(conversation.telegramChatId) : undefined,
        agentInstanceId: run.agentInstanceId!,
      });
    });
  }
}

async function ensureJob(
  queue: typeof chatQueue | typeof builderQueue,
  jobId: string,
  enqueue: () => Promise<void>,
) {
  const existing = await queue.getJob(jobId);
  if (!existing) {
    await enqueue();
    return;
  }
  const state = await existing.getState();
  if (state === "failed") {
    await existing.retry();
  } else if (state === "completed") {
    await existing.remove();
    await enqueue();
  }
}
