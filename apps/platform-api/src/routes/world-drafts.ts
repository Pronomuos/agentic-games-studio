import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import { games, type PlatformDb } from "@flumen/platform-db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { productUser, type PlatformAuth } from "../auth.js";
import { gamesUploadClient } from "../games-upload-auth.js";
import { env } from "../env.js";
import { changeDraft, draftDto, DraftError, publishReviewedDraft, storeValidatedDraftMedia } from "../services/world-drafts.js";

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
        let rawName = String(req.headers["x-file-name"] ?? "preview");
        try { rawName = decodeURIComponent(rawName); } catch { /* keep safe header text */ }
        return draftDto(await storeValidatedDraftMedia(db, userId, game.id, version, media, path, type!, rawName));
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
    try { return await publishReviewedDraft(db, userId, req.params.gameId, req.body.version); } catch (e) { if (e instanceof DraftError) return reply.code(e.status).send({ error: e.code }); throw e; }
  });
  }
}
