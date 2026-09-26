import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Db } from "@flumen/db";
import {
  createChatNotification,
  getOrCreateAgentInstance,
} from "@flumen/db";
import { env } from "../env.js";
import { enqueueChatAgentRun } from "../queue.js";

export function registerAgentRoutes(app: FastifyInstance, db: Db) {
  app.post("/internal/agents/builder-event", async (request, reply) => {
    if (request.headers.authorization !== `Bearer ${env.agentCallbackToken}`) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const body = request.body as {
      gameId?: string;
      type?: "progress" | "question";
      text?: string;
      sessionId?: string;
      messageId?: string;
    };
    if (!body.gameId || !body.text || !["progress", "question"].includes(body.type ?? "")) {
      return reply.code(400).send({ error: "invalid builder event" });
    }
    const builder = await getOrCreateAgentInstance(db, {
      kind: "builder",
      gameId: body.gameId,
    });
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(body))
      .digest("hex")
      .slice(0, 24);
    const activation = await createChatNotification(db, {
      gameId: body.gameId,
      builderAgentId: builder.id,
      messageType: body.type === "question" ? "builder_question" : "builder_progress",
      payload: {
        text: body.text,
        openCodeSessionId: body.sessionId ?? null,
        openCodeMessageId: body.messageId ?? null,
      },
      dedupeKey: `builder-event:${fingerprint}`,
    });
    if (activation) {
      try {
        await enqueueChatAgentRun(activation);
      } catch (error) {
        // The durable run remains queued and will be repaired by the reconciler.
        request.log.error({ err: error, runId: activation.runId }, "chat enqueue deferred");
      }
    }
    return { ok: true, duplicate: !activation };
  });
}
