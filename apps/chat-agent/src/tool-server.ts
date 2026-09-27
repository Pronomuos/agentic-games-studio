import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Db } from "@flumen/db";
import {
  createBuilderDelegation,
  enqueueTelegramOutbox,
  getAgentInstanceBySession,
  getConversationById,
  getGameRepository,
  getProjectContext,
} from "@flumen/db";
import { ForgejoClient, RepositoryError } from "@flumen/repository";
import { env } from "./env.js";
import { enqueueBuilder } from "./queues.js";

interface ToolBody {
  sessionId?: string;
  messageId?: string;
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
  return `tool:${body.sessionId}:${body.messageId}:${tool}:${hash}`;
}

export function startToolServer(db: Db) {
  const repositoryClient = new ForgejoClient({
    baseUrl: env.forgejoInternalUrl,
    owner: env.forgejoOwner,
    token: env.forgejoReadToken,
    username: env.forgejoReadUser,
    authorName: env.gitAuthorName,
    authorEmail: env.gitAuthorEmail,
  });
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

      if (request.url === "/tools/talk-to-build-agent") {
        const message = body.args?.message;
        if (typeof message !== "string" || !message.trim()) {
          write(response, 400, { error: "message required" });
          return;
        }
        const delegated = await createBuilderDelegation(db, {
          chatAgentId: agent.id,
          text: message.trim(),
          correlationId: body.messageId,
          dedupeKey: dedupe(body, "talk_to_build_agent", message),
        });
        if (!delegated.duplicate) {
          try {
            await enqueueBuilder({
              runId: delegated.runId,
              gameId: delegated.gameId,
              userId: delegated.userId,
              prompt: message.trim(),
              isNewGame: false,
              telegramChatId: delegated.telegramChatId,
              agentInstanceId: delegated.agentInstanceId,
            });
          } catch (error) {
            // The durable run remains queued and will be repaired by the reconciler.
            console.error("[chat-agent] builder enqueue deferred", delegated.runId, error);
          }
        }
        write(response, 200, {
          accepted: true,
          duplicate: delegated.duplicate,
          message: "Builder activation queued; do not wait for completion in this turn",
        });
        return;
      }

      if (request.url === "/tools/wait") {
        write(response, 200, { waiting: true, reason: body.args?.reason ?? null });
        return;
      }

      if (request.url === "/tools/read-project-context") {
        const context = conversation.activeGameId
          ? await getProjectContext(db, conversation.activeGameId)
          : null;
        write(response, 200, context ?? { available: false, reason: "No project context yet" });
        return;
      }

      if (request.url === "/tools/list-project-files" || request.url === "/tools/read-project-file") {
        const gameId = conversation.activeGameId;
        if (!gameId || env.repositoryBackend === "archive") {
          write(response, 200, { available: false, error: "repository_not_ready" });
          return;
        }
        const [repository, context] = await Promise.all([
          getGameRepository(db, gameId),
          getProjectContext(db, gameId),
        ]);
        const commit = context?.currentRevision ?? repository?.headCommit;
        if (!repository || repository.status !== "ready" || !commit) {
          write(response, 200, { available: false, error: "repository_not_ready", gameId });
          return;
        }
        const identity = {
          owner: repository.owner,
          name: repository.repositoryName,
          defaultBranch: repository.defaultBranch,
        };
        try {
          if (request.url === "/tools/list-project-files") {
            const path = typeof body.args?.path === "string" ? body.args.path : "";
            const entries = await repositoryClient.listFiles(identity, commit, path);
            write(response, 200, { available: true, gameId, commit, path, entries });
          } else {
            const path = body.args?.path;
            if (typeof path !== "string") {
              write(response, 400, { error: "path required" });
              return;
            }
            const file = await repositoryClient.readFile(identity, commit, path);
            write(response, 200, { available: true, gameId, commit, ...file });
          }
        } catch (error) {
          if (error instanceof RepositoryError) {
            write(response, 200, { available: false, error: error.code, gameId, commit });
            return;
          }
          throw error;
        }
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
