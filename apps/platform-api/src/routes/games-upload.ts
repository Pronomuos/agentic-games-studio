import { createWriteStream, mkdirSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { advancePublishAfterUpload, authUsers, games, profiles, users, type GamesUploadProjectSettings, type PlatformDb } from "@flumen/platform-db";
import { productUser, type PlatformAuth } from "../auth.js";
import { env } from "../env.js";
import { gamesUploadClient, GAMES_UPLOAD_SCOPES as SCOPES } from "../games-upload-auth.js";
import { digest, id, normalizeTags, slugify, token } from "../ids.js";
import { enqueueArtifactCleanup, enqueuePublish } from "../queue.js";
import { gameArtifactPrefix, shouldReuseActivePublish } from "../publish-state.js";
import { gameDto, publishFields } from "../services/games.js";
import { editorUrl } from "../services/world-drafts.js";
import { linkedWorldUrl, validBrowserPublication, validLinkedPublication } from "../services/browser-publication.js";

const ENGINES = ["threejs", "unity_web", "godot_web", "html5"] as const;

let objectStorage: S3Client | undefined;
function storage() {
  objectStorage ??= new S3Client({ region: "auto", endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey } });
  return objectStorage;
}

function uploadKey(gameId: string, generation: number, kind: "source" | "static") {
  return `uploads/${gameId}/${generation}/${kind === "source" ? "source" : "artifact"}.zip`;
}

function localUploadPath(gameId: string, generation: number, kind: "source" | "static") {
  return join(env.localUploadsRoot, `${gameId}.${generation}.${kind === "source" ? "source" : "artifact"}.zip`);
}

async function removeSupersededUpload(gameId: string, generation: number, kind: "source" | "static") {
  if (env.releaseStorage === "r2") {
    await storage().send(new DeleteObjectCommand({ Bucket: env.uploadBucket, Key: uploadKey(gameId, generation, kind) }));
  } else {
    await unlink(localUploadPath(gameId, generation, kind)).catch(() => undefined);
  }
}

function publicUrl(game: typeof games.$inferSelect) {
  return game.artifactUrl ? `${env.webPublicUrl.replace(/\/$/, "")}/worlds/${game.id}/${game.slug}` : null;
}

function publishDto(game: typeof games.$inferSelect) {
  const publish = publishFields(game);
  return {
    gameId: game.id,
    publicUrl: game.uploadToDraft ? null : publicUrl(game),
    editorUrl: editorUrl(game.id),
    draft: game.uploadToDraft,
    ...publish,
  };
}

type PublishStartBody = {
  url?: string;
  gameId?: string;
  title?: string;
  description?: string;
  category?: string;
  tags?: string[];
  engine?: string;
  sha256?: string;
  kind?: string;
  projectSettings?: GamesUploadProjectSettings;
  requestKey?: string;
  visibility?: string;
  saveAsDraft?: boolean;
  thumbnailContentType?: string;
  thumbnailBase64?: string;
};

function parsePublishThumbnail(body: PublishStartBody) {
  const raw = body.thumbnailBase64?.trim();
  if (!raw) return null;
  const dataUrl = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(raw);
  const contentType = (dataUrl?.[1] ?? body.thumbnailContentType?.trim() ?? "image/png").toLowerCase();
  const encoded = (dataUrl?.[2] ?? raw).replace(/\s/g, "");
  if (!/^image\/(?:png|jpeg|webp)$/.test(contentType)) return { error: "invalid_thumbnail_type" as const };
  let bytes: Buffer;
  try {
    bytes = Buffer.from(encoded, "base64");
  } catch {
    return { error: "invalid_thumbnail" as const };
  }
  if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) return { error: "invalid_thumbnail" as const };
  return { bytes, contentType };
}

async function storeGameThumbnail(gameId: string, bytes: Buffer, contentType: string) {
  const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
  const key = `thumbnails/${gameId}/${digest(bytes.toString("base64"))}.${extension}`;
  let url: string;
  if (env.releaseStorage === "r2") {
    await storage().send(new PutObjectCommand({ Bucket: env.releaseBucket, Key: key, Body: bytes, ContentType: contentType }));
    url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
  } else {
    const target = join(env.localReleasesRoot, key);
    mkdirSync(join(target, ".."), { recursive: true });
    await import("node:fs/promises").then(({ writeFile }) => writeFile(target, bytes));
    url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
  }
  return url;
}

function metadataCreationKey(deviceId: string, body: Pick<PublishStartBody, "title" | "description" | "category" | "tags">) {
  const title = body.title?.trim().slice(0, 100);
  if (!title) return null;
  const fingerprint = digest(JSON.stringify({
    title,
    description: body.description?.trim().slice(0, 10_000) ?? "",
    category: body.category?.trim().slice(0, 40) || "other",
    tags: normalizeTags(body.tags),
  }));
  return `device:${deviceId}:meta:${fingerprint}`;
}

async function resolvePublishGame(db: PlatformDb, deviceUserId: string, deviceId: string, body: PublishStartBody) {
  if (body.gameId) {
    return db.query.games.findFirst({ where: and(eq(games.id, body.gameId), eq(games.ownerId, deviceUserId)) });
  }
  const creationKey = metadataCreationKey(deviceId, body);
  if (!creationKey) return null;
  const title = body.title!.trim().slice(0, 100);
  const [created] = await db.insert(games).values({
    id: id("game"),
    ownerId: deviceUserId,
    creationKey,
    title,
    slug: slugify(title),
    description: body.description?.trim().slice(0, 10_000) ?? "",
    category: body.category?.trim().slice(0, 40) || "other",
    tags: normalizeTags(body.tags),
  }).onConflictDoNothing({ target: games.creationKey }).returning();
  return created ?? await db.query.games.findFirst({ where: eq(games.creationKey, creationKey) }) ?? null;
}

async function startPublishAfterUpload(db: PlatformDb, gameId: string, generation: number) {
  const updated = await advancePublishAfterUpload(db, gameId, generation);
  if (!updated) return null;
  await enqueuePublish(gameId, generation);
  return updated;
}

async function startPublishForGame(
  db: PlatformDb,
  gameId: string,
  deviceUserId: string,
  body: PublishStartBody,
) {
  const kind = body.kind === "source" ? "source" : "static";
  const engine = body.engine;
  const sha256 = body.sha256;
  const requestKey = body.requestKey?.trim().slice(0, 128);
  const visibility = body.visibility === "unlisted" ? "unlisted" : "public";
  if (!engine || !ENGINES.includes(engine as typeof ENGINES[number]) || !/^[a-f0-9]{64}$/.test(sha256 ?? "") || !requestKey) {
    return { error: "invalid_input" as const };
  }
  const selection = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
    const current = await tx.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, deviceUserId)) });
    if (!current) return null;
    if (current.uploadToDraft === Boolean(body.saveAsDraft) && (!body.saveAsDraft || !current.draftRevision?.published) && shouldReuseActivePublish(current, requestKey)) return { game: current, superseded: null };
    const generation = current.publishGeneration + 1;
    const previousDraft = current.draftRevision;
    const draft = body.saveAsDraft ? {
      version: (previousDraft?.version ?? 0) + 1, generation,
      title: body.title ?? (previousDraft && !previousDraft.published ? previousDraft.title : current.title),
      description: body.description ?? (previousDraft && !previousDraft.published ? previousDraft.description : current.description),
      visibility: current.publishedAt ? current.visibility === "public" ? "public" as const : "unlisted" as const : body.visibility === "public" ? "public" as const : "unlisted" as const,
      engine: engine as typeof ENGINES[number], artifactPrefix: null,
      video: previousDraft?.video ?? null, coverKey: previousDraft?.coverKey ?? null, published: false,
    } : current.draftRevision;
    const [updated] = await tx.update(games).set({
      uploadToDraft: Boolean(body.saveAsDraft), draftRevision: draft,
      publishGeneration: current.publishGeneration + 1,
      publishStatus: "uploading",
      publishKind: kind,
      publishEngine: engine as typeof ENGINES[number],
      publishVisibility: visibility,
      publishSha256: sha256,
      publishSettings: body.projectSettings ?? null,
      publishRequestKey: requestKey,
      publishErrorCode: null,
      publishErrorMessage: null,
      publishBuildLog: null,
      publishStartedAt: new Date(),
      publishUpdatedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(games.id, current.id)).returning();
    return { game: updated!, superseded: current.publishGeneration > 0 && current.publishKind ? { generation: current.publishGeneration, kind: current.publishKind } : null };
  });
  if (!selection) return { error: "game_not_found" as const };
  const selected = selection.game;
  if (selection.superseded) {
    void removeSupersededUpload(selected.id, selection.superseded.generation, selection.superseded.kind).catch(() => undefined);
    const supersededPrefix = gameArtifactPrefix(selected.id, selection.superseded.generation);
    if (supersededPrefix !== selected.artifactPrefix) {
      void enqueueArtifactCleanup(supersededPrefix).catch(() => undefined);
    }
  }
  const uploadUrl = env.releaseStorage === "r2" && selected.publishStatus === "uploading"
    ? await getSignedUrl(
      storage() as unknown as Parameters<typeof getSignedUrl>[0],
      new PutObjectCommand({ Bucket: env.uploadBucket, Key: uploadKey(selected.id, selected.publishGeneration, selected.publishKind!), ContentType: "application/zip" }) as unknown as Parameters<typeof getSignedUrl>[1],
      { expiresIn: 900 },
    )
    : null;
  return {
    game: selected,
    upload: selected.publishStatus === "uploading"
      ? env.releaseStorage === "r2"
        ? { method: "PUT" as const, url: uploadUrl, contentType: "application/zip", direct: true }
        : { method: "PUT" as const, url: `/api/games-upload/games/${selected.id}/publish/archive`, contentType: "application/zip", direct: false }
      : undefined,
  };
}

export function registerGamesUploadRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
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

  app.post<{ Body: PublishStartBody }>("/api/studio/publish/link", async (request, reply) => {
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
        publishSha256: null, publishSettings: null, publishErrorCode: null, publishErrorMessage: null, publishBuildLog: null,
        publishStartedAt: now, publishUpdatedAt: now, publishedAt: current.publishedAt ?? now, updatedAt: now,
      }).where(eq(games.id, current.id)).returning();
      return row;
    });
    return updated ? { ...publishDto(updated), generation: updated.publishGeneration } : reply.code(404).send({ error: "world_not_found" });
  });
  // The browser uses the same publication lifecycle, with a cookie session instead of a CLI token.
  for (const base of ["/api/games-upload", "/api/studio"]) {
  app.post<{ Body: PublishStartBody }>(`${base}/publish`, async (request, reply) => {
    const device = await publishingActor(request, "games:publish", base);
    if (!device) return reply.code(403).send({ error: "missing_scope" });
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
    return { ...publishDto(started.game), generation: started.game.publishGeneration, upload: started.upload && !started.upload.direct ? { ...started.upload, url: started.upload.url!.replace("/api/games-upload/", base + "/") } : started.upload };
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
