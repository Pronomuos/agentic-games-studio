import { readGameLogs } from "../services/game-logs.js";
import { createWriteStream, mkdirSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { authUsers, games, profiles, users, type PlatformDb } from "@flumen/platform-db";
import { productUser, type PlatformAuth } from "../auth.js";
import { env } from "../env.js";
import { gamesUploadClient, GAMES_UPLOAD_SCOPES as SCOPES } from "../games-upload-auth.js";
import { digest, id, normalizeTags, slugify, token } from "../ids.js";
import { enqueueArtifactCleanup, enqueuePublish } from "../queue.js";
import { createPublishService, type PublishStartBody } from "@flumen/platform-publish";
import { gameDto } from "../services/games.js";
import { linkedWorldUrl, validBrowserPublication, validLinkedPublication } from "../services/browser-publication.js";
import { deleteGameForOwner } from "../services/delete-game.js";

const { resolvePublishGame, startPublishForGame, startPublishAfterUpload, completeUpload, storeGameThumbnail, parsePublishThumbnail, publishDto, localUploadPath } = createPublishService(env, enqueuePublish, enqueueArtifactCleanup);

export function registerGamesUploadRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  app.delete<{ Params: { gameId: string }; Body: { confirm?: boolean } }>("/api/games-upload/games/:gameId", async (request, reply) => {
    const actor = await gamesUploadClient(request, db, "games:publish");
    if (!actor) return reply.code(401).send({ error: "unauthorized" });
    if (request.body?.confirm !== true) return reply.code(400).send({ error: "confirmation_required" });
    const deleted = await deleteGameForOwner(db, actor.userId, request.params.gameId);
    return deleted ? { gameId: request.params.gameId, ...deleted } : reply.code(404).send({ error: "not_found" });
  });
  app.post<{ Params: { gameId: string }; Body: { paths?: string[] } }>("/api/games-upload/games/:gameId/preview/check", {
    schema: { body: { type: "object", additionalProperties: false, properties: { paths: { type: "array", minItems: 1, maxItems: 12, items: { type: "string", maxLength: 1024 } } } } },
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const actor = await gamesUploadClient(request, db, "games:read");
    if (!actor) return reply.code(401).send({ error: "unauthorized" });
    try { return await createPublishService(env, enqueuePublish, enqueueArtifactCleanup).checkGamePreview(db, actor.userId, request.params.gameId, request.body?.paths); }
    catch (error) {
      const code = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "preview_check_failed";
      return reply.code(code === "game_not_found" ? 404 : code === "preview_not_ready" ? 409 : ["invalid_preview_path", "invalid_preview_paths"].includes(code) ? 400 : 503).send({ error: code });
    }
  });
  app.get<{ Params: { gameId: string }; Querystring: { type?: string; lines?: string } }>("/api/games-upload/games/:gameId/logs", async (request, reply) => {
    const actor = await gamesUploadClient(request, db, "games:read");
    if (!actor) return reply.code(401).send({ error: "unauthorized" });
    const type = request.query.type ?? "build", lines = Number(request.query.lines ?? 200);
    if (!["build", "runtime"].includes(type) || !Number.isSafeInteger(lines) || lines < 1 || lines > 1000) return reply.code(400).send({ error: "invalid_log_options" });
    try { return await readGameLogs(db, actor.userId, request.params.gameId, type as "build" | "runtime", lines); }
    catch (error) { return reply.code(error instanceof Error && error.message === "game_not_found" ? 404 : 503).send({ error: error instanceof Error && error.message === "game_not_found" ? "game_not_found" : "logs_unavailable" }); }
  });
  app.get("/api/games-upload/me", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const productUser = await db.query.users.findFirst({ where: eq(users.id, device.userId) });
    if (!productUser) return reply.code(404).send({ error: "not_found" });
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, productUser.id) });
    const authUser = await db.query.authUsers.findFirst({ where: eq(authUsers.id, productUser.authUserId) });
    return { userId: productUser.id, handle: profile?.handle ?? "", displayName: profile?.displayName ?? "", email: authUser?.email ?? "" };
  });

  app.get("/api/games-upload/games", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const rows = await db.query.games.findMany({ where: eq(games.ownerId, device.userId), orderBy: [desc(games.updatedAt)] });
    return rows.map(gameDto);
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
    if (!game.draftRevision || game.draftRevision.published) return reply.code(409).send({ error: "upload_draft_first" });
    return reply.code(409).send({ error: "use_versioned_draft_endpoint" });
  });

  app.put<{ Params: { gameId: string } }>("/api/games-upload/games/:gameId/thumbnail", async (request, reply) => {
    const device = await gamesUploadClient(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    return reply.code(409).send({ error: "use_versioned_draft_endpoint" });
  });

  async function publishingActor(request: FastifyRequest, scope: "games:read" | "games:write" | "games:publish", base: string) {
    if (base === "/api/games-upload") return gamesUploadClient(request, db, scope);
    const origin = request.headers.origin;
    if (origin && ![new URL(env.webPublicUrl).origin, new URL(env.apiPublicUrl).origin].includes(origin)) return null;
    if (request.method === "POST" && !request.headers["content-type"]?.startsWith("application/json")) return null;
    const user = await productUser(request, db, auth);
    if (!user) return null;
    const rawKey = (request.body as PublishStartBody | undefined)?.requestKey;
    const requestKey = typeof rawKey === "string" ? rawKey.slice(0, 128) : "";
    return { userId: user.id, id: `browser:${user.id}:${requestKey}` };
  }

  app.post<{ Body: PublishStartBody & { url?: string } }>("/api/studio/publish/link", async (request, reply) => {
    const actor = await publishingActor(request, "games:publish", "/api/studio");
    if (!actor) return reply.code(403).send({ error: "unauthorized" });
    const body = request.body;
    if (!validLinkedPublication(body)) return reply.code(400).send({ error: "invalid_input" });
    const thumbnail = parsePublishThumbnail(body);
    if (thumbnail && "error" in thumbnail) return reply.code(400).send({ error: thumbnail.error });
    const world = await resolvePublishGame(db, actor.userId, actor.id, body);
    if (!world) return reply.code(404).send({ error: "world_not_found" });
    const thumbnailUrl = thumbnail && !("error" in thumbnail) ? await storeGameThumbnail(world.id, thumbnail.bytes, thumbnail.contentType) : undefined;
    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${world.id}))`);
      const current = await tx.query.games.findFirst({ where: and(eq(games.id, world.id), eq(games.ownerId, actor.userId)) });
      if (!current) return null;
      if (current.publishRequestKey === body.requestKey && current.publishStatus === "ready") return current;
      const title = body.title?.trim();
      const now = new Date();
      const [row] = await tx.update(games).set({
        ...(title ? { title, slug: slugify(title) } : {}),
        ...(body.description !== undefined ? { description: body.description.trim() } : {}),
        ...(body.category !== undefined ? { category: body.category.trim() || "other" } : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        artifactUrl: linkedWorldUrl(body.url), artifactPrefix: null,
        engine: "html5", visibility: body.visibility as "public" | "unlisted",
        publishGeneration: current.publishGeneration + 1, publishStatus: "ready", publishKind: null, publishEngine: null,
        publishVisibility: body.visibility as "public" | "unlisted", publishRequestKey: body.requestKey,
        publishSha256: null, publishSettings: null, publishErrorCode: null, publishErrorMessage: null, publishBuildLog: null, publishProgress: null,
        publishStartedAt: now, publishUpdatedAt: now, publishedAt: current.publishedAt ?? now, updatedAt: now,
      }).where(eq(games.id, current.id)).returning();
      return row;
    });
    return updated ? { ...publishDto(updated), generation: updated.publishGeneration } : reply.code(404).send({ error: "world_not_found" });
  });
  // The browser uses the same publication lifecycle, with a cookie session instead of a CLI token.
  for (const base of ["/api/games-upload", "/api/studio"]) {
  app.post<{ Body: PublishStartBody }>(`${base}/publish`, { config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: request => digest(request.headers.authorization ?? request.ip) } } }, async (request, reply) => {
    const device = await publishingActor(request, "games:publish", base);
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    if (request.body && ("ingestInput" in request.body || "mcpDirectUpload" in request.body)) return reply.code(400).send({ error: "invalid_input" });
    if (request.body?.archiveBytes !== undefined && (!Number.isSafeInteger(request.body.archiveBytes) || request.body.archiveBytes <= 0 || request.body.archiveBytes > env.archiveLimit)) return reply.code(400).send({ error: "archive_too_large" });
    if (base === "/api/studio" && !validBrowserPublication(request.body)) return reply.code(400).send({ error: "invalid_input" });
    if (base === "/api/games-upload" && (!request.body || !["source", "static"].includes(request.body.kind ?? "static") || !validBrowserPublication({ ...request.body, kind: "static", visibility: request.body.visibility ?? "unlisted" }))) return reply.code(400).send({ error: "invalid_input" });
    const body = { ...(request.body ?? {}), saveAsDraft: base === "/api/games-upload" };
    const game = await resolvePublishGame(db, device.userId, device.id, body);
    if (!game) return reply.code(request.body?.gameId ? 404 : 400).send({ error: request.body?.gameId ? "game_not_found" : "invalid_input" });
    if (!body.saveAsDraft && (request.body?.title || request.body?.description !== undefined || request.body?.category || request.body?.tags)) {
      const title = request.body.title?.trim().slice(0, 100);
      await db.update(games).set({
        ...(title ? { title, slug: slugify(title) } : {}),
        ...(request.body.description !== undefined ? { description: request.body.description.trim().slice(0, 10_000) } : {}),
        ...(request.body.category !== undefined ? { category: request.body.category.trim().slice(0, 40) || "other" } : {}),
        ...(request.body.tags !== undefined ? { tags: normalizeTags(request.body.tags) } : {}),
        updatedAt: new Date(),
      }).where(eq(games.id, game.id));
    }
    const thumbnail = parsePublishThumbnail(request.body ?? {});
    if (thumbnail && "error" in thumbnail) return reply.code(400).send({ error: thumbnail.error });
    if (!body.saveAsDraft && thumbnail && !("error" in thumbnail)) {
      const url = await storeGameThumbnail(game.id, thumbnail.bytes, thumbnail.contentType);
      await db.update(games).set({ thumbnailUrl: url, updatedAt: new Date() }).where(eq(games.id, game.id));
    }
    const started = await startPublishForGame(db, game.id, device.userId, body);
    if ("error" in started) return reply.code(started.error === "invalid_input" ? 400 : 404).send({ error: started.error });
    const upload = started.upload && { ...started.upload,
      ...(!started.upload.direct ? { url: started.upload.url!.replace("/api/games-upload/", base + "/") } : {}),
      ...("completePath" in started.upload && started.upload.completePath ? { completePath: started.upload.completePath.replace("/api/games-upload/", base + "/") } : {}),
    };
    return { ...publishDto(started.game), generation: started.game.publishGeneration, upload };
  });

  app.post<{ Params: { gameId: string }; Body: { generation?: number } }>(`${base}/games/:gameId/publish/complete`, async (request, reply) => {
    const device = await publishingActor(request, "games:publish", base);
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    const generation = request.body?.generation;
    if (!Number.isSafeInteger(generation) || generation! < 1) return reply.code(400).send({ error: "invalid_generation" });
    const completed = await completeUpload(db, device.userId, request.params.gameId, generation!, env.archiveLimit);
    if ("error" in completed) return reply.code(completed.error === "game_not_found" ? 404 : 409).send({ error: completed.error });
    return publishDto(completed.game);
  });

  app.put<{ Params: { gameId: string } }>(`${base}/games/:gameId/publish/archive`, async (request, reply) => {
    const device = await publishingActor(request, "games:publish", base);
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    if (env.releaseStorage !== "local") return reply.code(404).send({ error: "not_found" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId), eq(games.publishStatus, "uploading")) });
    if (!game?.publishKind) return reply.code(409).send({ error: "publish_superseded" });
    mkdirSync(env.localUploadsRoot, { recursive: true });
    const target = localUploadPath(game.id, game.publishGeneration, game.publishKind);
    const partial = `${target}.${token(6)}.partial`;
    let size = 0;
    const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) { size += chunk.length; callback(size > env.archiveLimit ? new Error("artifact_too_large") : null, chunk); } });
    const declaredGeneration = request.headers["x-publish-generation"];
    if ((base === "/api/studio" || declaredGeneration !== undefined) && String(game.publishGeneration) !== declaredGeneration) return reply.code(409).send({ error: "publish_superseded" });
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

  app.get<{ Params: { gameId: string } }>(`${base}/games/:gameId/publish`, async (request, reply) => {
    const device = await publishingActor(request, "games:read", base);
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    return game ? publishDto(game) : reply.code(404).send({ error: "game_not_found" });
  });
  }
}

export { SCOPES };
