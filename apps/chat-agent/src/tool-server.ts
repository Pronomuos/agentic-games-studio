import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Db } from "@flumen/db";
import {
  enqueueTelegramOutbox,
  getAgentInstanceBySession,
  getConversationById,
} from "@flumen/db";
import { env } from "./env.js";
import { handleGameTool } from "./game-tools.js";
import { handleProjectTool } from "./project-tools.js";

interface ToolBody {
  sessionId?: string;
  messageId?: string;
  toolCallId?: string;
  args?: Record<string, unknown>;
}

function write(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<ToolBody> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as ToolBody;
}

function dedupe(body: ToolBody, tool: string, value: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 20);
  return `tool:${body.sessionId}:${body.toolCallId ?? body.messageId}:${tool}:${hash}`;
}

export function startToolServer(db: Db) {
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "POST" || !request.url?.startsWith("/tools/")) {
        write(response, 404, { error: "not found" });
        return;
      }
      if (request.headers.authorization !== `Bearer ${env.toolToken}`) {
        write(response, 403, { error: "forbidden" });
        return;
      }
      const body = await readBody(request);
      if (!body.sessionId) {
        write(response, 400, { error: "sessionId required" });
        return;
      }
      const agent = await getAgentInstanceBySession(db, body.sessionId);
      if (!agent?.conversationId || agent.kind !== "chat") {
        write(response, 404, { error: "chat agent not found" });
        return;
      }
      const conversation = await getConversationById(db, agent.conversationId);
      if (!conversation) {
        write(response, 404, { error: "conversation not found" });
        return;
      }

      if (request.url === "/tools/send-message") {
        const text = body.args?.text;
        if (typeof text !== "string" || !text.trim()) {
          write(response, 400, { error: "text required" });
          return;
        }
        const result = await enqueueTelegramOutbox(db, {
          conversationId: conversation.id,
          text: text.trim(),
          replyMarkup: body.args?.reply_markup,
          openCodeMessageId: body.messageId ?? null,
          dedupeKey: dedupe(body, "send_message", { text, replyMarkup: body.args?.reply_markup }),
        });
        write(response, 200, {
          accepted: true,
          duplicate: result.duplicate,
          message: "Message queued for Telegram delivery",
        });
        return;
      }

      if (request.url === "/tools/wait") {
        write(response, 200, { waiting: true, reason: body.args?.reason ?? null });
        return;
      }

      const game = await handleGameTool(db, {
        path: request.url,
        args: body.args ?? {},
        chatAgentId: agent.id,
        userId: conversation.userId,
        messageId: body.messageId,
        dedupe: (tool, value) => dedupe(body, tool, value),
      });
      if (game) {
        write(response, game.status, game.body);
        return;
      }

      const project = await handleProjectTool(db, {
        path: request.url,
        args: body.args ?? {},
        userId: conversation.userId,
      });
      if (project) {
        write(response, project.status, project.body);
        return;
      }
      write(response, 404, { error: "unknown tool" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      write(response, 500, { error: message });
    }
  });
  server.listen(env.toolServerPort, "127.0.0.1");
  return server;
}
