import type { FastifyInstance } from "fastify";
import {
  hashInviteToken,
  normalizeGameTitle,
  releaseArtifactUrl,
  type PublishGameBody,
} from "@flumen/shared";
import {
  getGameById,
  getValidGameInvite,
  getReleaseById,
  createRollbackRun,
  getUserById,
  listPublishedGames,
  publishGame,
  undoDraft,
} from "@flumen/db";
import { env } from "../env.js";
import type { Db } from "@flumen/db";
import { authenticateTelegram } from "../auth.js";
import { enqueueAgentRun } from "../queue.js";

export function registerGameRoutes(app: FastifyInstance, db: Db) {
  app.get("/health", async () => ({ ok: true, service: "flumen-api" }));

  app.get("/games/catalog", async () => {
    const rows = await listPublishedGames(db);
    return rows.map((g) => ({
      id: g.id,
      title: g.title,
      category: g.category,
      thumbnailUrl: g.thumbnailUrl,
      engine: g.engine,
    }));
  });

  app.get<{
    Params: { gameId: string };
    Querystring: { inviteToken?: string };
  }>(
    "/games/:gameId",
    async (request, reply) => {
      const currentUser = await authenticateTelegram(request, db);

      const game = await getGameById(db, request.params.gameId);
      if (!game) {
        return reply.code(404).send({ error: "not found" });
      }

      const [liveRelease, draftRelease] = await Promise.all([
        game.liveReleaseId ? getReleaseById(db, game.liveReleaseId) : null,
        game.draftReleaseId ? getReleaseById(db, game.draftReleaseId) : null,
      ]);
      const liveUrl = liveRelease?.artifactUrl
        ?? (game.liveReleaseId ? releaseArtifactUrl(env.r2PublicBase, game.liveReleaseId) : null);
      const draftUrl = draftRelease?.artifactUrl
        ?? game.draftPreviewUrl
        ?? (game.draftReleaseId ? releaseArtifactUrl(env.r2PublicBase, game.draftReleaseId) : null);

      const owner = await getUserById(db, game.ownerId);
      const isOwner = Boolean(currentUser && owner?.id === currentUser.id);
      const invite = request.query.inviteToken
        ? await getValidGameInvite(
            db,
            game.id,
            hashInviteToken(request.query.inviteToken),
          )
        : null;
      const canViewDraft = isOwner || Boolean(invite);

      return {
        id: game.id,
        title: game.title,
        engine: game.engine,
        origin: game.origin,
        published: game.published,
        category: game.category,
        thumbnailUrl: game.thumbnailUrl,
        draftPlayUrl: canViewDraft ? draftUrl : null,
        livePlayUrl: liveUrl,
        isOwner,
      };
    },
  );

  app.post<{ Params: { gameId: string }; Body: PublishGameBody }>(
    "/games/:gameId/publish",
    async (request, reply) => {
      const currentUser = await authenticateTelegram(request, db);
      if (!currentUser) return reply.code(401).send({ error: "unauthorized" });
      const title = normalizeGameTitle(request.body?.title ?? "");
      if (!title) {
        return reply.code(400).send({ error: "title required" });
      }
      const existing = await getGameById(db, request.params.gameId);
      if (!existing) return reply.code(404).send({ error: "not found" });
      if (existing.ownerId !== currentUser.id) {
        return reply.code(403).send({ error: "forbidden" });
      }
      try {
        const game = await publishGame(db, request.params.gameId, title);
        return { game };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes("No draft")) {
          return reply.code(400).send({ error: message });
        }
        throw err;
      }
    },
  );

  app.post<{ Params: { gameId: string } }>(
    "/games/:gameId/undo",
    async (request, reply) => {
      const currentUser = await authenticateTelegram(request, db);
      if (!currentUser) return reply.code(401).send({ error: "unauthorized" });
      const existing = await getGameById(db, request.params.gameId);
      if (!existing) return reply.code(404).send({ error: "not found" });
      if (existing.ownerId !== currentUser.id) {
        return reply.code(403).send({ error: "forbidden" });
      }
      if (existing.origin === "external") {
        return reply.code(409).send({ error: "external_game_undo_unsupported" });
      }
      if (env.repositoryBackend === "archive") {
        const result = await undoDraft(db, request.params.gameId);
        if (!result.ok) return reply.code(400).send(result);
        return { game: result.game };
      }
      const result = await createRollbackRun(db, request.params.gameId, currentUser.id);
      if (!result.ok) {
        return reply.code(400).send(result);
      }
      if (!result.duplicate) {
        await enqueueAgentRun({
          runId: result.run.id,
          gameId: request.params.gameId,
          userId: currentUser.id,
          prompt: result.run.prompt,
          isNewGame: false,
        });
      }
      return reply.code(202).send({ runId: result.run.id, status: "queued" });
    },
  );

  app.get<{ Params: { releaseId: string } }>(
    "/releases/:releaseId/url",
    async (request) => {
      const release = await getReleaseById(db, request.params.releaseId);
      return {
        url: release?.artifactUrl ?? null,
      };
    },
  );
}
