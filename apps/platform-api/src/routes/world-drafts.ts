import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq, sql } from "drizzle-orm";
import { activateRuntimeVersion, creatorFollows, games, notifications, runtimeLock, runtimeVersions, type PlatformDb } from "@flumen/platform-db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { productUser, type PlatformAuth } from "../auth.js";
import { gamesUploadClient } from "../games-upload-auth.js";
import { env } from "../env.js";
import { id, slugify } from "../ids.js";
import { changeDraft, draftDto, DraftError, promoteDraft, storeDraftMedia } from "../services/world-drafts.js";

export function registerWorldDraftRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  for (const base of ["/api/studio", "/api/games-upload"]) {
    async function owner(request: FastifyRequest, scope: "games:read" | "games:write" | "games:publish" = "games:read") {
      if (base === "/api/games-upload") return (await gamesUploadClient(request, db, scope))?.userId;
      const origin = request.headers.origin;
      if (origin && ![new URL(env.webPublicUrl).origin, new URL(env.apiPublicUrl).origin].includes(origin)) return undefined;
      return (await productUser(request, db, auth))?.id;
    }
    app.get<{ Params: { gameId: string } }>(`${base}/games/:gameId/draft`, async (req, reply) => {
      const userId = await owner(req); if (!userId) return reply.code(401).send({ error: "unauthorized" });
      const game = await db.query.games.findFirst({ where: and(eq(games.id, req.params.gameId), eq(games.ownerId, userId)) });
      return game?.draftRevision ? draftDto(game) : reply.code(404).send({ error: "not_found" });
    });
    app.patch<{ Params: { gameId: string }; Body: { version: number; title?: string; description?: string; visibility?: string } }>(`${base}/games/:gameId/draft`, async (req, reply) => {
      const userId = await owner(req, "games:write"); if (!userId) return reply.code(401).send({ error: "unauthorized" });
      const b = req.body;
      if (!b || (b.title !== undefined && (typeof b.title !== "string" || b.title.length > 100)) || (b.description !== undefined && (typeof b.description !== "string" || b.description.length > 5000)) || (b.visibility !== undefined && !["public", "unlisted"].includes(b.visibility))) return reply.code(400).send({ error: "invalid_input" });
      try { return draftDto(await changeDraft(db, userId, req.params.gameId, b.version, d => ({ ...d, ...(b.title !== undefined ? { title: b.title } : {}), ...(b.description !== undefined ? { description: b.description } : {}), ...(b.visibility ? { visibility: b.visibility as "public" | "unlisted" } : {}) }))); }
      catch (e) { if (e instanceof DraftError) return reply.code(e.status).send({ error: e.code }); throw e; }
    });
    for (const media of ["video", "cover"] as const) app.put<{ Params: { gameId: string } }>(`${base}/games/:gameId/draft/${media}`, { bodyLimit: media === "video" ? 100 * 1024 * 1024 : 10 * 1024 * 1024 }, async (req, reply) => {
      const userId = await owner(req, "games:write"); if (!userId) return reply.code(401).send({ error: "unauthorized" });
      const version = Number(req.headers["x-draft-version"]);
      const game = await db.query.games.findFirst({ where: and(eq(games.id, req.params.gameId), eq(games.ownerId, userId)) });
      if (!game?.draftRevision) return reply.code(404).send({ error: "not_found" });
      if (game.draftRevision.version !== version || game.draftRevision.published) return reply.code(409).send({ error: "draft_conflict" });
      const type = req.headers["content-type"]?.split(";", 1)[0];
      if (!(media === "video" ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg", "image/webp"]).includes(type ?? "")) return reply.code(400).send({ error: "invalid_media_type" });
      const temp = await mkdtemp(join(tmpdir(), "flumen-preview-")); const path = join(temp, "input");
      try {
        if (Buffer.isBuffer(req.body)) await writeFile(path, req.body);
        else { let bytes = 0; await pipeline(req.body as Readable, new Transform({ transform(chunk, _enc, done) { bytes += chunk.length; done(bytes > 100 * 1024 * 1024 ? new Error("video_too_large") : null, chunk); } }), createWriteStream(path)); }
        if (!(await stat(path)).size) throw new DraftError("invalid_media", 400);
        const { stdout } = await promisify(execFile)("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", path], { timeout: 15000, maxBuffer: 1024 * 1024 });
        const probe = JSON.parse(stdout) as { format: { duration?: string; format_name: string }; streams: { codec_type: string; codec_name: string }[] };
        const video = probe.streams.find(s => s.codec_type === "video"); const duration = Number(probe.format.duration);
        if (media === "video" && (!video || !Number.isFinite(duration) || duration <= 0 || duration > 60 || (type === "video/mp4" ? video.codec_name !== "h264" || !probe.format.format_name.includes("mp4") : !["vp8", "vp9", "av1"].includes(video.codec_name) || !probe.format.format_name.includes("webm")))) throw new DraftError("invalid_video", 400);
        if (media === "cover" && (!video || !["png", "mjpeg", "webp"].includes(video.codec_name))) throw new DraftError("invalid_cover", 400);
        const key = await storeDraftMedia(game.id, path, type === "image/jpeg" ? "jpg" : type!.split("/")[1]!, type!);
        let rawName = String(req.headers["x-file-name"] ?? "preview");
        try { rawName = decodeURIComponent(rawName); } catch { /* keep safe header text */ }
        const updated = await changeDraft(db, userId, game.id, version, d => ({ ...d, ...(media === "video" ? { video: { key, contentType: type!, duration, name: rawName.slice(0, 120) } } : { coverKey: key }) }));
        return draftDto(updated);
      } catch (e) { if (e instanceof DraftError) return reply.code(e.status).send({ error: e.code }); req.log.warn(e, "Preview upload failed"); return reply.code(400).send({ error: "invalid_media" }); }
      finally { await rm(temp, { recursive: true, force: true }); }
    });
  // Both transports publish the exact reviewed revision; CLI requires games:publish.
  app.post<{ Params: { gameId: string }; Body: { version: number } }>(`${base}/games/:gameId/draft/publish`, async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && ![new URL(env.webPublicUrl).origin, new URL(env.apiPublicUrl).origin].includes(origin)) return reply.code(403).send({ error: "forbidden" });
    if (!req.headers["content-type"]?.startsWith("application/json")) return reply.code(415).send({ error: "invalid_input" });
    const userId = await owner(req, "games:publish"); if (!userId) return reply.code(401).send({ error: "unauthorized" });
    if (!Number.isSafeInteger(req.body?.version) || req.body.version < 1) return reply.code(400).send({ error: "invalid_version" });
    try { return await db.transaction(async tx => {
      await runtimeLock(tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${req.params.gameId}))`);
      const game = await tx.query.games.findFirst({ where: and(eq(games.id, req.params.gameId), eq(games.ownerId, userId)) });
      if (!game?.draftRevision) throw new DraftError("not_found", 404);
      const d = game.draftRevision;
      if (d.version !== req.body?.version || d.generation !== game.publishGeneration) throw new DraftError("draft_conflict");
      const publicUrl = `${env.webPublicUrl}/worlds/${game.id}/${slugify(d.title)}`;
      if (d.published) return { gameId: game.id, publicUrl };
      if (game.publishStatus !== "ready" || !d.artifactPrefix || !d.title.trim() || !d.video) throw new DraftError("draft_incomplete");
      if (d.title.length > 100 || d.description.length > 5000) throw new DraftError("invalid_input", 400);
      const promoted = await promoteDraft(game.id, d);
      const runtimeId = `srv_${game.id}_${d.generation}`;
      const runtime = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, runtimeId) });
      if (runtime) {
        await tx.update(runtimeVersions).set({ artifactUrl: promoted.artifactUrl, artifactPrefix: promoted.artifactPrefix }).where(eq(runtimeVersions.id, runtimeId));
        await activateRuntimeVersion(tx, game.id, runtimeId);
      }
      await tx.update(games).set({ ...promoted, title: d.title.trim(), slug: slugify(d.title), description: d.description.trim(), ...(d.category !== undefined ? { category: d.category } : {}), ...(d.tags !== undefined ? { tags: d.tags } : {}), engine: d.engine, visibility: d.visibility, publishedAt: game.publishedAt ?? new Date(), draftRevision: { ...d, published: true }, updatedAt: new Date() }).where(eq(games.id, game.id));
      if (game.visibility !== "public" && d.visibility === "public") {
        const followers = await tx.select().from(creatorFollows).where(eq(creatorFollows.creatorId, userId));
        for (const follower of followers) await tx.insert(notifications).values({ id: id("ntf"), userId: follower.followerId, actorUserId: userId, gameId: game.id, type: "creator_published", dedupeKey: `published:${game.id}:${d.generation}:${follower.followerId}` }).onConflictDoNothing();
      }
      return { gameId: game.id, publicUrl };
    }); } catch (e) { if (e instanceof DraftError) return reply.code(e.status).send({ error: e.code }); throw e; }
  });
  }
}
