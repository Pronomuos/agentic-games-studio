import type { Db } from "@flumen/db";
import {
  createBuilderDelegation,
  createGameForChatAgent,
  getOwnedGameById,
  listGamesByOwner,
} from "@flumen/db";
import { normalizeGameTitle } from "@flumen/shared";
import { enqueueBuilder } from "./queues.js";

interface GameToolRequest {
  path: string;
  args: Record<string, unknown>;
  chatAgentId: string;
  userId: string;
  messageId?: string;
  dedupe: (tool: string, value: unknown) => string;
}

export async function handleGameTool(db: Db, request: GameToolRequest) {
  if (request.path === "/tools/create-game") {
    const title = typeof request.args.title === "string"
      ? normalizeGameTitle(request.args.title)
      : null;
    const sourceMessageId = request.args.source_message_id;
    if (!title) return { status: 400, body: { error: "title required" } };
    if (typeof sourceMessageId !== "string" || !sourceMessageId.trim()) {
      return { status: 400, body: { error: "source_message_id required: use the user_message Inbox id" } };
    }
    let result: Awaited<ReturnType<typeof createGameForChatAgent>>;
    try {
      result = await createGameForChatAgent(db, {
        chatAgentId: request.chatAgentId,
        sourceMessageId: sourceMessageId.trim(),
        title,
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("source_user_message_")) {
        return { status: 400, body: { error: error.message } };
      }
      throw error;
    }
    return {
      status: 200,
      body: {
        game_id: result.game.id,
        title: result.game.title,
        duplicate: result.duplicate,
      },
    };
  }

  if (request.path === "/tools/list-games") {
    const query = typeof request.args.query === "string" ? request.args.query : undefined;
    const games = await listGamesByOwner(db, request.userId, query);
    return {
      status: 200,
      body: {
        games: games.map((game) => ({
          game_id: game.gameId,
          title: game.title,
          origin: game.origin,
          summary: game.summary ?? "",
          builder_status: game.builderStatus ?? "idle",
          published: game.published,
          updated_at: game.updatedAt.toISOString(),
        })),
      },
    };
  }

  if (request.path === "/tools/talk-to-build-agent") {
    const gameId = request.args.game_id;
    const message = request.args.message;
    if (typeof gameId !== "string" || !gameId.trim()) {
      return { status: 400, body: { error: "game_id required" } };
    }
    if (typeof message !== "string" || !message.trim()) {
      return { status: 400, body: { error: "message required" } };
    }
    const game = await getOwnedGameById(db, gameId.trim(), request.userId);
    if (!game) return { status: 404, body: { error: "game_not_found" } };
    if (game.origin === "external") return { status: 409, body: { error: "external_game_requires_connected_agent" } };

    const delegated = await createBuilderDelegation(db, {
      chatAgentId: request.chatAgentId,
      gameId: game.id,
      text: message.trim(),
      correlationId: request.messageId,
      dedupeKey: request.dedupe("talk_to_build_agent", {
        gameId: game.id,
        message: message.trim(),
      }),
    });
    if (!delegated.duplicate) {
      try {
        await enqueueBuilder({
          runId: delegated.runId,
          gameId: delegated.gameId,
          userId: delegated.userId,
          prompt: message.trim(),
          isNewGame: !game.draftReleaseId && !game.liveReleaseId,
          telegramChatId: delegated.telegramChatId,
          agentInstanceId: delegated.agentInstanceId,
        });
      } catch (error) {
        console.error("[chat-agent] builder enqueue deferred", delegated.runId, error);
      }
    }
    return {
      status: 200,
      body: {
        accepted: true,
        duplicate: delegated.duplicate,
        message: "Implementation queued; do not wait for completion in this turn",
      },
    };
  }

  return null;
}
