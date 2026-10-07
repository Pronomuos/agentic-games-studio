import { createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  creatorAuthorizations,
  creatorDeployments,
  creatorDevices,
  gameReleases,
  games,
  type PlatformDb,
} from "@flumen/platform-db";
import { digest, id, normalizeTags, slugify, token } from "../ids.js";
import { env } from "../env.js";
import { enqueueDeployment } from "../queue.js";
import { gameDto, publishGameRelease } from "../services/games.js";

const SCOPES = ["games:read", "games:write", "games:publish"] as const;
type Scope = typeof SCOPES[number];
const ENGINES = ["threejs", "unity_web", "godot_web", "html5"] as const;

let objectStorage: S3Client | undefined;
function storage() {
  objectStorage ??= new S3Client({
    region: "auto",
    endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
  });
  return objectStorage;
}

function bearer(request: FastifyRequest) {
  return /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? "")?.[1] ?? null;
}

export async function creatorDevice(request: FastifyRequest, db: PlatformDb, scope: Scope) {
  const raw = bearer(request);
  if (!raw) return null;
  const device = await db.query.creatorDevices.findFirst({ where: and(eq(creatorDevices.tokenHash, digest(raw)), isNull(creatorDevices.revokedAt)) });
  if (!device || !device.scopes.includes(scope)) return null;
  await db.update(creatorDevices).set({ lastUsedAt: new Date() }).where(eq(creatorDevices.id, device.id));
  return device;
}

export function registerCreatorRoutes(app: FastifyInstance, db: PlatformDb) {
  app.post<{ Body: { deviceName?: string; scopes?: string[] } }>("/api/creator/authorizations", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const deviceName = request.body?.deviceName?.trim().slice(0, 80);
    if (!deviceName) return reply.code(400).send({ error: "invalid_device_name" });
    const requested = (request.body.scopes ?? [...SCOPES]).filter((scope): scope is Scope => SCOPES.includes(scope as Scope));
    if (!requested.length) return reply.code(400).send({ error: "invalid_scopes" });
    const code = token(12).slice(0, 16).toUpperCase();
    const claimToken = token();
    const authorizationId = id("authz");
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await db.insert(creatorAuthorizations).values({ id: authorizationId, codeHash: digest(code), claimTokenHash: digest(claimToken), deviceName, requestedScopes: requested, expiresAt });
    return {
      authorizationId,
      code,
      claimToken,
      expiresAt,
      verificationUrl: `${env.webPublicUrl.replace(/\/$/, "")}/connect?code=${encodeURIComponent(code)}`,
    };
  });

  app.get<{ Params: { id: string } }>("/api/creator/authorizations/:id", async (request, reply) => {
    const raw = bearer(request);
    if (!raw) return reply.code(401).send({ error: "unauthorized" });
    const authorization = await db.query.creatorAuthorizations.findFirst({ where: and(eq(creatorAuthorizations.id, request.params.id), eq(creatorAuthorizations.claimTokenHash, digest(raw))) });
    if (!authorization) return reply.code(404).send({ error: "not_found" });
    if (authorization.expiresAt <= new Date() && authorization.status === "pending") {
      await db.update(creatorAuthorizations).set({ status: "expired" }).where(eq(creatorAuthorizations.id, authorization.id));
      return { status: "expired" };
    }
    return { status: authorization.status, deviceId: authorization.deviceId, scopes: authorization.requestedScopes };
  });

  app.get("/api/creator/games", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const rows = await db.query.games.findMany({ where: and(eq(games.ownerId, device.userId), isNull(games.archivedAt)), orderBy: [desc(games.updatedAt)] });
    return Promise.all(rows.map(async (game) => gameDto(game, await db.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.gameId, game.id), orderBy: [desc(creatorDeployments.createdAt)] }))));
  });

  app.post<{ Body: { title?: string; description?: string; category?: string; tags?: string[]; idempotencyKey?: string } }>("/api/creator/games", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const title = request.body?.title?.trim().slice(0, 100);
    const key = request.body?.idempotencyKey?.trim().slice(0, 128);
    if (!title || !key) return reply.code(400).send({ error: "invalid_input" });
    const creationKey = `device:${device.id}:${key}`;
    const [created] = await db.insert(games).values({
      id: id("game"), ownerId: device.userId, creationKey, title, slug: slugify(title),
      description: request.body.description?.trim().slice(0, 10_000) ?? "",
      category: request.body.category?.trim().slice(0, 40) || "other",
      tags: normalizeTags(request.body.tags),
    }).onConflictDoNothing({ target: games.creationKey }).returning();
    const game = created ?? await db.query.games.findFirst({ where: eq(games.creationKey, creationKey) });
    return reply.code(created ? 201 : 200).send(gameDto(game!));
  });

  app.patch<{ Params: { gameId: string }; Body: { title?: string; description?: string; category?: string; tags?: string[] } }>("/api/creator/games/:gameId", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const title = request.body.title?.trim().slice(0, 100);
    const [updated] = await db.update(games).set({
      ...(title ? { title, slug: slugify(title) } : {}),
      ...(request.body.description !== undefined ? { description: request.body.description.trim().slice(0, 10_000) } : {}),
      ...(request.body.category !== undefined ? { category: request.body.category.trim().slice(0, 40) || "other" } : {}),
      ...(request.body.tags !== undefined ? { tags: normalizeTags(request.body.tags) } : {}),
      updatedAt: new Date(),
    }).where(eq(games.id, game.id)).returning();
    return gameDto(updated!);
  });

  app.put<{ Params: { gameId: string } }>("/api/creator/games/:gameId/thumbnail", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const body = request.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length > 10 * 1024 * 1024) return reply.code(400).send({ error: "invalid_thumbnail" });
    const contentType = request.headers["content-type"] ?? "image/png";
    if (!/^image\/(?:png|jpeg|webp)$/.test(contentType)) return reply.code(400).send({ error: "invalid_thumbnail_type" });
    const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
    const key = `thumbnails/${game.id}/${digest(body.toString("base64"))}.${extension}`;
    let url: string;
    if (env.releaseStorage === "r2") {
      await storage().send(new PutObjectCommand({ Bucket: env.releaseBucket, Key: key, Body: body, ContentType: contentType }));
      url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
    } else {
      const target = join(env.localReleasesRoot, key);
      mkdirSync(join(target, ".."), { recursive: true });
      await import("node:fs/promises").then(({ writeFile }) => writeFile(target, body));
      url = `${env.playBaseUrl.replace(/\/$/, "")}/${key}`;
    }
    await db.update(games).set({ thumbnailUrl: url, updatedAt: new Date() }).where(eq(games.id, game.id));
    return { thumbnailUrl: url };
  });

  app.post<{ Body: { gameId?: string; engine?: string; sha256?: string; idempotencyKey?: string } }>("/api/creator/deployments", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const { gameId, engine, sha256, idempotencyKey } = request.body ?? {};
    if (!gameId || !engine || !ENGINES.includes(engine as typeof ENGINES[number]) || !/^[a-f0-9]{64}$/.test(sha256 ?? "") || !idempotencyKey) return reply.code(400).send({ error: "invalid_input" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, device.userId)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const [created] = await db.insert(creatorDeployments).values({
      id: id("dep"), gameId, deviceId: device.id, engine: engine as typeof ENGINES[number], sha256: sha256!,
      idempotencyKey: idempotencyKey.slice(0, 128), archiveKey: `uploads/${gameId}/${sha256}.zip`,
    }).onConflictDoNothing({ target: [creatorDeployments.deviceId, creatorDeployments.idempotencyKey] }).returning();
    const deployment = created ?? await db.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.deviceId, device.id), eq(creatorDeployments.idempotencyKey, idempotencyKey.slice(0, 128))) });
    if (!deployment) return reply.code(409).send({ error: "idempotency_conflict" });
    if (deployment.status !== "created") return { deploymentId: deployment.id, status: deployment.status };
    const uploadUrl = env.releaseStorage === "r2" ? await getSignedUrl(
      storage() as unknown as Parameters<typeof getSignedUrl>[0],
      new PutObjectCommand({ Bucket: env.uploadBucket, Key: deployment.archiveKey, ContentType: "application/zip" }) as unknown as Parameters<typeof getSignedUrl>[1],
      { expiresIn: 900 },
    ) : null;
    return {
      deploymentId: deployment.id,
      status: deployment.status,
      upload: env.releaseStorage === "r2"
        ? { method: "PUT", url: uploadUrl, contentType: "application/zip", direct: true }
        : { method: "PUT", url: `/api/creator/deployments/${deployment.id}/archive`, contentType: "application/zip", direct: false },
    };
  });

  app.put<{ Params: { id: string } }>("/api/creator/deployments/:id/archive", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    if (env.releaseStorage !== "local") return reply.code(404).send({ error: "not_found" });
    const deployment = await db.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.id, request.params.id), eq(creatorDeployments.deviceId, device.id), eq(creatorDeployments.status, "created")) });
    if (!deployment) return reply.code(404).send({ error: "not_found" });
    mkdirSync(env.localUploadsRoot, { recursive: true });
    const target = join(env.localUploadsRoot, `${deployment.id}.zip`);
    const partial = `${target}.${token(6)}.partial`;
    let size = 0;
    const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) { size += chunk.length; callback(size > env.archiveLimit ? new Error("artifact_too_large") : null, chunk); } });
    try {
      await pipeline(request.body as Readable, limiter, createWriteStream(partial, { flags: "wx" }));
      await rename(partial, target);
      return { uploaded: true, bytes: size };
    } catch (error) {
      await unlink(partial).catch(() => undefined);
      return reply.code(400).send({ error: error instanceof Error ? error.message : "upload_failed" });
    }
  });

  app.post<{ Params: { id: string } }>("/api/creator/deployments/:id/complete", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:write");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const deployment = await db.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.id, request.params.id), eq(creatorDeployments.deviceId, device.id)) });
    if (!deployment) return reply.code(404).send({ error: "not_found" });
    if (deployment.status === "created") {
      if (env.releaseStorage === "r2") {
        const head = await storage().send(new HeadObjectCommand({ Bucket: env.uploadBucket, Key: deployment.archiveKey })).catch(() => null);
        if (!head?.ContentLength || head.ContentLength > env.archiveLimit) return reply.code(400).send({ error: "upload_missing_or_too_large" });
      } else {
        const path = join(env.localUploadsRoot, `${deployment.id}.zip`);
        if (!existsSync(path) || statSync(path).size > env.archiveLimit) return reply.code(400).send({ error: "upload_missing_or_too_large" });
      }
      await db.update(creatorDeployments).set({ status: "uploaded", updatedAt: new Date() }).where(eq(creatorDeployments.id, deployment.id));
    }
    await enqueueDeployment(deployment.id);
    return { deploymentId: deployment.id, status: deployment.status === "created" ? "uploaded" : deployment.status };
  });

  app.get<{ Params: { id: string } }>("/api/creator/deployments/:id", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:read");
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const deployment = await db.query.creatorDeployments.findFirst({ where: and(eq(creatorDeployments.id, request.params.id), eq(creatorDeployments.deviceId, device.id)) });
    if (!deployment) return reply.code(404).send({ error: "not_found" });
    const release = deployment.releaseId ? await db.query.gameReleases.findFirst({ where: eq(gameReleases.id, deployment.releaseId) }) : null;
    return { deploymentId: deployment.id, gameId: deployment.gameId, status: deployment.status, releaseId: deployment.releaseId, previewUrl: release?.artifactUrl ?? null, errorCode: deployment.errorCode, errorMessage: deployment.errorMessage };
  });

  app.post<{ Params: { gameId: string }; Body: { deploymentId?: string; visibility?: string } }>("/api/creator/games/:gameId/publish", async (request, reply) => {
    const device = await creatorDevice(request, db, "games:publish");
    if (!device) return reply.code(403).send({ error: "missing_scope" });
    const visibility = request.body?.visibility === "unlisted" ? "unlisted" : "public";
    try {
      const game = await publishGameRelease(db, { userId: device.userId, gameId: request.params.gameId, deploymentId: request.body?.deploymentId, visibility });
      return { game: gameDto(game), publicUrl: `${env.webPublicUrl.replace(/\/$/, "")}/games/${game.id}/${game.slug}` };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "publish_failed" });
    }
  });
}

export { SCOPES };
