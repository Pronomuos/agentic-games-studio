import { createWriteStream, mkdirSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { games, type PlatformDb } from "@flumen/platform-db";
import { createPublishService, type PublishStartBody, gameDto } from "@flumen/platform-publish";
import type { PlatformAuth } from "../auth.js";
import { env } from "../env.js";
import { gamesUploadClient, GAMES_UPLOAD_SCOPES as SCOPES } from "../games-upload-auth.js";
import { digest, id, normalizeTags, slugify, token } from "../ids.js";
import { enqueueArtifactCleanup, enqueuePublish } from "../queue.js";
const { getAccount, listGames, getPublishStatus, resolvePublishGame, startPublishForGame, startPublishAfterUpload, storeGameThumbnail, parsePublishThumbnail, publishDto, localUploadPath } = createPublishService(env, enqueuePublish, enqueueArtifactCleanup);

export function registerGamesUploadRoutes(app: FastifyInstance, db: PlatformDb, _auth: PlatformAuth) {
  app.get("/api/games-upload/me", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const account = await getAccount(db, device.userId);
    return account ?? reply.code(404).send({ error: "not_found" });
  });

  app.get("/api/games-upload/games", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    return listGames(db, device.userId);
  });

  /** Studio-only draft creation; prefer `POST /api/games-upload/publish` for CLI publish. */
  app.post<{ Body: { title?: string; description?: string; category?: string; tags?: string[]; idempotencyKey?: string } }>("/api/games-upload/games", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const title = request.body?.title?.trim().slice(0, 100);
    const key = request.body?.idempotencyKey?.trim().slice(0, 128);
    if (!title || !key) return reply.code(400).send({ error: "invalid_input" });
    const creationKey = `device:${device.id}:${key}`;
    const [created] = await db.insert(games).values({ id: id("game"), ownerId: device.userId, creationKey, title, slug: slugify(title), description: request.body.description?.trim().slice(0, 10_000) ?? "", category: request.body.category?.trim().slice(0, 40) || "other", tags: normalizeTags(request.body.tags) }).onConflictDoNothing({ target: games.creationKey }).returning();
    const game = created ?? await db.query.games.findFirst({ where: eq(games.creationKey, creationKey) });
    return reply.code(created ? 201 : 200).send(gameDto(game!));
  });

  app.patch<{ Params: { gameId: string }; Body: { title?: string; description?: string; category?: string; tags?: string[] } }>("/api/games-upload/games/:gameId", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const title = request.body.title?.trim().slice(0, 100);
    const [updated] = await db.update(games).set({ ...(title ? { title, slug: slugify(title) } : {}), ...(request.body.description !== undefined ? { description: request.body.description.trim().slice(0, 10_000) } : {}), ...(request.body.category !== undefined ? { category: request.body.category.trim().slice(0, 40) || "other" } : {}), ...(request.body.tags !== undefined ? { tags: normalizeTags(request.body.tags) } : {}), updatedAt: new Date() }).where(eq(games.id, game.id)).returning();
    return gameDto(updated!);
  });

  app.put<{ Params: { gameId: string } }>("/api/games-upload/games/:gameId/thumbnail", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const body = request.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length > 10 * 1024 * 1024) return reply.code(400).send({ error: "invalid_thumbnail" });
    const contentType = request.headers["content-type"] ?? "image/png";
    if (!/^image\/(?:png|jpeg|webp)$/.test(contentType)) return reply.code(400).send({ error: "invalid_thumbnail_type" });
    const url = await storeGameThumbnail(game.id, body, contentType);
    await db.update(games).set({ thumbnailUrl: url, updatedAt: new Date() }).where(eq(games.id, game.id));
    return { thumbnailUrl: url };
  });

  app.post<{ Body: PublishStartBody }>("/api/games-upload/publish", { config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: (request) => digest(request.headers.authorization ?? request.ip) } } }, async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:publish");
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    if (request.body && "ingestInput" in request.body) return reply.code(400).send({ error: "invalid_input" });
    const game = await resolvePublishGame(db, device.userId, device.id, request.body ?? {});
    if (!game) return reply.code(request.body?.gameId ? 404 : 400).send({ error: request.body?.gameId ? "game_not_found" : "invalid_input" });
    const thumbnail = parsePublishThumbnail(request.body ?? {});
    if (thumbnail && "error" in thumbnail) return reply.code(400).send({ error: thumbnail.error });
    if (thumbnail && !("error" in thumbnail)) {
      const url = await storeGameThumbnail(game.id, thumbnail.bytes, thumbnail.contentType);
      await db.update(games).set({ thumbnailUrl: url, updatedAt: new Date() }).where(eq(games.id, game.id));
    }
    const started = await startPublishForGame(db, game.id, device.userId, request.body ?? {});
    if ("error" in started) return reply.code(started.error === "invalid_input" ? 400 : 404).send({ error: started.error });
    return { ...publishDto(started.game), upload: started.upload };
  });

  app.put<{ Params: { gameId: string } }>("/api/games-upload/games/:gameId/publish/archive", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:publish");
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    if (env.releaseStorage !== "local") return reply.code(404).send({ error: "not_found" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId), eq(games.publishStatus, "uploading")) });
    if (!game?.publishKind) return reply.code(409).send({ error: "publish_superseded" });
    mkdirSync(env.localUploadsRoot, { recursive: true });
    const target = localUploadPath(game.id, game.publishGeneration, game.publishKind);
    const partial = `${target}.${token(6)}.partial`;
    let size = 0;
    const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) { size += chunk.length; callback(size > env.archiveLimit ? new Error("artifact_too_large") : null, chunk); } });
    try {
      await pipeline(request.body as Readable, limiter, createWriteStream(partial, { flags: "wx" }));
      await rename(partial, target);
    } catch (error) {
      await unlink(partial).catch(() => undefined);
      return reply.code(400).send({ error: error instanceof Error ? error.message : "upload_failed" });
    }
    const updated = await startPublishAfterUpload(db, game.id, game.publishGeneration);
    if (!updated) return reply.code(409).send({ error: "publish_superseded" });
    return publishDto(updated);
  });

  app.get<{ Params: { gameId: string } }>("/api/games-upload/games/:gameId/publish", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const status = await getPublishStatus(db, device.userId, request.params.gameId);
    return status ?? reply.code(404).send({ error: "game_not_found" });
  });
}

export { SCOPES };
