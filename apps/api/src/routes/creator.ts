import { createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  approveCreatorPairing,
  claimCreatorPairing,
  createCreatorDeployment,
  createCreatorPairing,
  createExternalGame,
  findOrCreateUserByTelegram,
  getCreatorDeployment,
  getCreatorDeviceByToken,
  getCreatorPairing,
  getLatestCreatorDeploymentForGame,
  getOwnedGameById,
  listCreatorDevices,
  listExternalGames,
  markCreatorDeploymentUploaded,
  pollCreatorClaim,
  revokeCreatorDevice,
  type Db,
} from "@flumen/db";
import { isGameEngine, normalizeGameTitle } from "@flumen/shared";
import { verifyTelegramInitData } from "@flumen/telegram";
import { env } from "../env.js";
import { enqueueCreatorRun } from "../queue.js";

let objectStorage: S3Client | undefined;
function storage() {
  if (!objectStorage) {
    objectStorage = new S3Client({
      region: "auto",
      endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey },
    });
  }
  return objectStorage;
}

async function miniAppUser(request: FastifyRequest, db: Db) {
  const initData = request.headers["x-telegram-init-data"];
  if (typeof initData !== "string" || !env.telegramBotToken) return null;
  const verified = verifyTelegramInitData(initData, env.telegramBotToken);
  if (!verified.ok) return null;
  return findOrCreateUserByTelegram(db, String(verified.user.id), {
    firstName: verified.user.first_name,
    username: verified.user.username,
  });
}

async function deviceUser(request: FastifyRequest, db: Db) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? "");
  return match ? getCreatorDeviceByToken(db, match[1]!) : null;
}

function publicGame(game: Awaited<ReturnType<typeof getOwnedGameById>>) {
  if (!game) return null;
  return {
    gameId: game.id, title: game.title, engine: game.engine,
    published: game.published, draftReleaseId: game.draftReleaseId,
    liveReleaseId: game.liveReleaseId, draftPlayUrl: game.draftPreviewUrl,
  };
}

export function registerCreatorRoutes(app: FastifyInstance, db: Db) {
  app.addHook("preHandler", async (request, reply) => {
    if (!env.creatorDeploymentsEnabled && request.url.startsWith("/creator/")) {
      return reply.code(503).send({ error: "creator_deployments_disabled" });
    }
  });
  app.addContentTypeParser("application/zip", (_request, payload, done) => done(null, payload));

  app.post<{ Body: { title?: string; idempotencyKey?: string } }>("/creator/games", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    if (request.body?.title !== undefined && typeof request.body.title !== "string") {
      return reply.code(400).send({ error: "invalid_input" });
    }
    const title = normalizeGameTitle(request.body?.title ?? "Untitled");
    const key = request.body?.idempotencyKey;
    if (!title || typeof key !== "string" || !key.trim() || key.length > 128) return reply.code(400).send({ error: "invalid_input" });
    const game = await createExternalGame(db, user.id, title, key);
    return publicGame(game);
  });

  app.get("/creator/games", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    return (await listExternalGames(db, user.id)).map(publicGame);
  });

  app.get("/creator/device-games", async (request, reply) => {
    const device = await deviceUser(request, db);
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    return (await listExternalGames(db, device.userId)).map(publicGame);
  });

  app.get<{ Params: { gameId: string } }>("/creator/games/:gameId", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    const game = await getOwnedGameById(db, request.params.gameId, user.id);
    if (!game || game.origin !== "external") return reply.code(404).send({ error: "not_found" });
    const latest = await getLatestCreatorDeploymentForGame(db, game.id);
    return { ...publicGame(game), deployment: latest ? {
      id: latest.id, status: latest.status,
      errorCode: latest.errorCode, errorMessage: latest.errorMessage,
    } : null };
  });

  app.post("/creator/link-codes", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    return createCreatorPairing(db, user.id);
  });

  app.get<{ Params: { id: string } }>("/creator/link-codes/:id", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    const pairing = await getCreatorPairing(db, request.params.id, user.id);
    return pairing ?? reply.code(404).send({ error: "not_found" });
  });

  app.post<{ Params: { id: string } }>("/creator/link-codes/:id/approve", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    return (await approveCreatorPairing(db, request.params.id, user.id))
      ? { status: "approved" }
      : reply.code(409).send({ error: "pairing_not_claimed_or_expired" });
  });

  app.post<{ Body: { code?: string; deviceName?: string } }>("/creator/link-claims", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const code = request.body?.code;
    const name = typeof request.body?.deviceName === "string" ? request.body.deviceName.trim().slice(0, 80) : "";
    if (typeof code !== "string" || !/^[0-9a-f]{16}$/i.test(code) || !name) {
      return reply.code(400).send({ error: "invalid_input" });
    }
    const claim = await claimCreatorPairing(db, code, name);
    return claim ?? reply.code(404).send({ error: "invalid_or_expired_code" });
  });

  app.get<{ Params: { id: string } }>("/creator/link-claims/:id", async (request, reply) => {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return reply.code(401).send({ error: "unauthorized" });
    return pollCreatorClaim(db, request.params.id, token);
  });

  app.get("/creator/devices", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    const rows = await listCreatorDevices(db, user.id);
    return rows.map((row) => ({
      id: row.id, name: row.name, createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt, revokedAt: row.revokedAt,
    }));
  });

  app.delete<{ Params: { id: string } }>("/creator/devices/:id", async (request, reply) => {
    const user = await miniAppUser(request, db);
    if (!user) return reply.code(401).send({ error: "unauthorized" });
    return (await revokeCreatorDevice(db, request.params.id, user.id))
      ? { revoked: true }
      : reply.code(404).send({ error: "not_found" });
  });

  app.post<{ Body: { gameId?: string; engine?: string; sha256?: string; idempotencyKey?: string } }>(
    "/creator/deployments", async (request, reply) => {
      const device = await deviceUser(request, db);
      if (!device) return reply.code(401).send({ error: "unauthorized" });
      const { gameId, engine, sha256, idempotencyKey } = request.body ?? {};
      if (typeof gameId !== "string" || !gameId || typeof engine !== "string" || !isGameEngine(engine) ||
          typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256) ||
          typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 128) {
        return reply.code(400).send({ error: "invalid_input" });
      }
      let deployment;
      try {
        deployment = await createCreatorDeployment(db, {
          gameId, userId: device.userId, deviceId: device.id,
          engine, sha256: sha256.toLowerCase(), idempotencyKey,
        });
      } catch (error) {
        if (error instanceof Error && ["idempotency_conflict", "deployment_in_progress"].includes(error.message)) {
          return reply.code(409).send({ error: error.message });
        }
        throw error;
      }
      if (!deployment) return reply.code(404).send({ error: "game_not_found" });
      if (deployment.deviceId !== device.id) return reply.code(403).send({ error: "different_device" });
      if (deployment.status !== "created") {
        return { deploymentId: deployment.id, status: deployment.status };
      }
      const uploadUrl = env.releaseStorage === "r2"
        ? await getSignedUrl(storage() as unknown as Parameters<typeof getSignedUrl>[0],
          new PutObjectCommand({
            Bucket: env.creatorUploadBucket, Key: deployment.archiveKey, ContentType: "application/zip",
          }) as unknown as Parameters<typeof getSignedUrl>[1], { expiresIn: 900 })
        : null;
      return {
        deploymentId: deployment.id, status: deployment.status,
        upload: env.releaseStorage === "r2"
          ? { method: "PUT", url: uploadUrl, contentType: "application/zip", direct: true }
          : { method: "PUT", url: `/creator/deployments/${deployment.id}/archive`, contentType: "application/zip", direct: false },
      };
    },
  );

  app.put<{ Params: { id: string } }>("/creator/deployments/:id/archive", async (request, reply) => {
    const device = await deviceUser(request, db);
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    if (env.releaseStorage !== "local") return reply.code(404).send({ error: "not_found" });
    const deployment = await getCreatorDeployment(db, request.params.id);
    if (!deployment || deployment.deviceId !== device.id || deployment.status !== "created") {
      return reply.code(404).send({ error: "deployment_not_found" });
    }
    mkdirSync(env.localCreatorUploadsRoot, { recursive: true });
    const target = join(env.localCreatorUploadsRoot, `${deployment.id}.zip`);
    const partial = `${target}.${randomUUID()}.partial`;
    let size = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        callback(size > env.creatorMaxArchiveBytes ? new Error("artifact_too_large") : null, chunk);
      },
    });
    try {
      await pipeline(request.body as Readable, limiter, createWriteStream(partial, { flags: "wx" }));
      await rename(partial, target);
    } catch (error) {
      await unlink(partial).catch(() => undefined);
      return reply.code(400).send({ error: error instanceof Error ? error.message : "upload_failed" });
    }
    return { uploaded: true, bytes: size };
  });

  app.post<{ Params: { id: string } }>("/creator/deployments/:id/complete", async (request, reply) => {
    const device = await deviceUser(request, db);
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const deployment = await getCreatorDeployment(db, request.params.id);
    if (!deployment || deployment.deviceId !== device.id) {
      return reply.code(404).send({ error: "deployment_not_found" });
    }
    if (deployment.status === "created") {
      if (env.releaseStorage === "r2") {
        const head = await storage().send(new HeadObjectCommand({
          Bucket: env.creatorUploadBucket, Key: deployment.archiveKey,
        })).catch(() => null);
        if (!head || !head.ContentLength || head.ContentLength > env.creatorMaxArchiveBytes) {
          return reply.code(400).send({ error: "upload_missing_or_too_large" });
        }
      } else {
        const path = join(env.localCreatorUploadsRoot, `${deployment.id}.zip`);
        if (!existsSync(path) || statSync(path).size > env.creatorMaxArchiveBytes) {
          return reply.code(400).send({ error: "upload_missing_or_too_large" });
        }
      }
      await markCreatorDeploymentUploaded(db, deployment.id);
    }
    if (deployment.status !== "ready" && deployment.status !== "failed") {
      await enqueueCreatorRun(deployment.id);
    }
    return { deploymentId: deployment.id, status: deployment.status === "created" ? "uploaded" : deployment.status };
  });

  app.get<{ Params: { id: string } }>("/creator/deployments/:id", async (request, reply) => {
    const device = await deviceUser(request, db);
    if (!device) return reply.code(401).send({ error: "unauthorized" });
    const deployment = await getCreatorDeployment(db, request.params.id);
    const game = deployment && await getOwnedGameById(db, deployment.gameId, device.userId);
    if (!deployment || !game) return reply.code(404).send({ error: "not_found" });
    return {
      deploymentId: deployment.id, gameId: deployment.gameId,
      status: deployment.status, errorCode: deployment.errorCode,
      errorMessage: deployment.errorMessage,
      previewUrl: deployment.status === "ready" ? game.draftPreviewUrl : null,
    };
  });
}
