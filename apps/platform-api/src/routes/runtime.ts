import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { games, runtimeServices, runtimeVersions, runtimeNodes, runtimeLock, reserveRuntime, type PlatformDb } from "@flumen/platform-db";
import type { PlatformAuth } from "../auth.js";
import { productUser } from "../auth.js";
import { rollbackRuntime } from "../runtime-actions.js";
import { env } from "../env.js";
import { decryptRuntimeSecrets, encryptRuntimeSecrets, equalToken, redactRuntimeLog } from "../runtime-secrets.js";

type Params = { gameId: string };
const limits = { rateLimit: { max: 30, timeWindow: "1 minute" } };
const states = new Set(["stopped", "starting", "running", "stopping", "failed"]);
export function registerRuntimeRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  async function owner(request: FastifyRequest<{ Params: Params }>, reply: FastifyReply) {
    const origin = request.headers.origin;
    if (request.method !== "GET" && origin && origin !== new URL(env.webPublicUrl).origin) { reply.code(403).send({ error: "origin_not_allowed" }); return null; }
    const user = await productUser(request, db, auth);
    if (!user) { reply.code(401).send({ error: "unauthorized" }); return null; }
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id)) });
    if (!game) { reply.code(404).send({ error: "not_found" }); return null; }
    return game;
  }
  async function status(gameId: string) {
    const service = await db.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, gameId) });
    const version = service?.activeVersionId ? await db.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.activeVersionId) }) : null;
    const secrets = service?.encryptedSecrets ? decryptRuntimeSecrets(gameId, service.encryptedSecrets) : {};
    const unavailable = version?.desired === "running" && version.state === "running" && (!version.reportedAt || Date.now() - version.reportedAt.getTime() > 30_000);
    return { enabled: Boolean(version?.bundleKey), available: env.runtimeEnabled, state: unavailable ? "failed" : version?.desired === "stopped" || version?.desired === "deleted" ? "stopped" : version?.state ?? "stopped", mode: service?.mode ?? "auto", error: unavailable ? "runtime_node_unavailable" : version?.error ?? null,
      logs: redactRuntimeLog(version?.logs ?? "", secrets), metrics: version?.metrics ?? {}, reportedAt: version?.reportedAt ?? null,
      canRollback: Boolean(service?.previousVersionId), secretNames: Object.keys(secrets).sort(),
      limits: { cpu: 0.5, memoryMiB: 512 },
    };
  }
  app.get<{ Params: Params }>("/api/studio/games/:gameId/server", async (request, reply) => {
    if (!await owner(request, reply)) return;
    return status(request.params.gameId);
  });
  app.post<{ Params: Params & { action: string } }>("/api/studio/games/:gameId/server/:action", { config: limits }, async (request, reply) => {
    const game = await owner(request, reply); if (!game) return;
    const action = request.params.action;
    if (!["start", "stop", "restart", "rollback"].includes(action)) return reply.code(404).send({ error: "not_found" });
    if (!env.runtimeEnabled) return reply.code(503).send({ error: "runtime_disabled" });
    try {
      if (action === "rollback") { await rollbackRuntime(db, game.id); return status(game.id); }
      await db.transaction(async tx => {
        await runtimeLock(tx);
        const currentGame = await tx.query.games.findFirst({ where: eq(games.id, game.id) });
        const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, game.id) });
        if (!currentGame || !service?.activeVersionId || service.mode === "deleted") throw new Error("server_not_found");
        if (["uploading", "building", "validating"].includes(currentGame.publishStatus)) throw new Error("publication_in_progress");
        if (action !== "rollback") {
          await tx.update(runtimeServices).set({ mode: action === "stop" ? "stopped" : "auto", updatedAt: new Date() }).where(eq(runtimeServices.gameId, game.id));
          if (action === "stop") await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(eq(runtimeVersions.id, service.activeVersionId));
          else {
            const version = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.activeVersionId) });
            if (!version?.bundleKey) throw new Error("server_not_found");
            await reserveRuntime(tx, version.id);
            await tx.update(runtimeVersions).set({ error: null, state: "starting", serving: false, restartNonce: sql`${runtimeVersions.restartNonce} + 1`, wakeRequestedAt: new Date() }).where(eq(runtimeVersions.id, version.id));
          }
        }
      });
      return status(game.id);
    } catch (error) { return reply.code(409).send({ error: error instanceof Error ? error.message : "runtime_action_failed" }); }
  });
  app.route<{ Params: Params & { name: string }; Body: { value?: string } }>({
    method: ["PUT", "DELETE"], url: "/api/studio/games/:gameId/server/secrets/:name", bodyLimit: 16_384,
    handler: async (request, reply) => {
      const game = await owner(request, reply); if (!game) return;
      if (!env.runtimeEnabled) return reply.code(503).send({ error: "runtime_disabled" });
      const name = request.params.name;
      if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name) || /^(?:PORT$|NODE_|FLUMEN_|PATH$|HOME$|LD_|NPM_|npm_)/.test(name)) return reply.code(400).send({ error: "reserved_secret_name" });
      if (request.method === "PUT" && (typeof request.body?.value !== "string" || request.body.value.length > 8192 || request.body.value.includes("\0"))) return reply.code(400).send({ error: "invalid_secret_value" });
      try {
        await db.transaction(async tx => {
          await runtimeLock(tx);
          await tx.insert(runtimeServices).values({ gameId: game.id, ownerId: game.ownerId }).onConflictDoNothing();
          const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, game.id) });
          if (service?.mode === "deleted") throw new Error("game_deleted");
          const values = decryptRuntimeSecrets(game.id, service?.encryptedSecrets ?? null);
          if (request.method === "DELETE") delete values[name]; else values[name] = request.body.value!;
          if (Object.keys(values).length > 32 || JSON.stringify(values).length > 32_768) throw new Error("secret_limit_exceeded");
          await tx.update(runtimeServices).set({ encryptedSecrets: encryptRuntimeSecrets(game.id, values) }).where(eq(runtimeServices.gameId, game.id));
        });
      } catch (error) {
        if (error instanceof Error && error.message === "secret_limit_exceeded") return reply.code(400).send({ error: error.message });
        if (error instanceof Error && error.message === "game_deleted") return reply.code(404).send({ error: "not_found" });
        throw error;
      }
      return { secretNames: (await status(game.id)).secretNames };
    },
  });
  app.post<{ Params: Params; Body: { versionId?: string } }>("/api/games/:gameId/server/wake", { config: { rateLimit: { max: 1200, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!env.runtimeEnabled) return reply.code(503).send({ error: "runtime_disabled" });
    try {
      const result = await db.transaction(async tx => {
        await runtimeLock(tx);
        const game = await tx.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
        const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, request.params.gameId) });
        if (!game || game.visibility === "private" || !service?.activeVersionId || service.mode === "deleted") throw new Error("not_found");
        if (request.body?.versionId && request.body.versionId !== service.activeVersionId) return { updated: true, playUrl: game.artifactUrl };
        if (service.mode !== "auto") throw new Error("server_stopped");
        const version = await tx.query.runtimeVersions.findFirst({ where: eq(runtimeVersions.id, service.activeVersionId) });
        if (!version?.bundleKey) throw new Error("server_not_found");
        if (version.state === "failed") throw new Error(version.error ?? "server_failed");
        await reserveRuntime(tx, version.id);
        // A wake racing an idle report must win. The agent merges this timestamp into its idle clock.
        await tx.update(runtimeVersions).set({ wakeRequestedAt: new Date() }).where(eq(runtimeVersions.id, version.id));
        const fresh = version.reportedAt && Date.now() - version.reportedAt.getTime() < 20_000;
        return { ready: version.desired === "running" && version.state === "running" && version.serving && Boolean(fresh), serverUrl: `${(version.nodeId ? (await tx.query.runtimeNodes.findFirst({ where: eq(runtimeNodes.id, version.nodeId) }))?.publicUrl : "") || env.runtimePublicUrl}/games/${game.id}/${version.id}`, retryAfterMs: 1500 };
      });
      return result;
    } catch (error) {
      const code = error instanceof Error ? error.message : "runtime_unavailable";
      return reply.code(code === "not_found" ? 404 : code === "capacity_unavailable" ? 503 : 409).send({ error: code });
    }
  });
  app.post<{ Body: { nodeId: string; publicUrl?: string; reports?: { id: string; state: string; serving?: boolean; error?: string; logs?: string; idle?: boolean; lastActivity?: number; metrics?: { memoryMiB?: number; cpuPercent?: number; connections?: number } }[] } }>("/internal/runtime/sync", { bodyLimit: 3 * 1024 * 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!env.runtimeEnabled || !equalToken(request.headers.authorization, `Bearer ${env.runtimeNodeToken}`)) return reply.code(401).send({ error: "unauthorized" });
    const { nodeId, publicUrl = env.runtimePublicUrl, reports = [] } = request.body ?? {};
    if (typeof nodeId !== "string" || !/^[a-z0-9-]{1,64}$/.test(nodeId) || !Array.isArray(reports) || reports.length > 64) return reply.code(400).send({ error: "invalid_node_report" });
    try {
      const origin = new URL(publicUrl);
      if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash || !(env.nodeEnv === "production" ? origin.protocol === "https:" : ["http:", "https:"].includes(origin.protocol))) throw new Error();
    } catch { return reply.code(400).send({ error: "invalid_node_origin" }); }
    await db.insert(runtimeNodes).values({ id: nodeId, publicUrl: publicUrl.replace(/\/$/, ""), capacity: env.runtimeNodeCapacity, lastSeenAt: new Date() }).onConflictDoUpdate({ target: runtimeNodes.id, set: { lastSeenAt: new Date(), capacity: env.runtimeNodeCapacity, publicUrl: publicUrl.replace(/\/$/, "") } });
    for (const report of reports) {
      if (!report || typeof report.id !== "string" || !states.has(report.state)) continue;
      const version = await db.query.runtimeVersions.findFirst({ where: and(eq(runtimeVersions.id, report.id), eq(runtimeVersions.nodeId, nodeId)) });
      if (!version) continue;
      await db.transaction(async tx => {
        await runtimeLock(tx);
        const service = await tx.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, version.gameId) });
        // Deleted servers can still report until their five-minute control lease expires.
        // Ignore their payload; secrets were erased and can no longer be used for redaction.
        if (!service || service.mode === "deleted") return;
        const secrets = service.encryptedSecrets ? decryptRuntimeSecrets(version.gameId, service.encryptedSecrets) : {};
        await tx.update(runtimeVersions).set({ state: report.state, serving: Boolean(report.serving) && service?.activeVersionId === version.id && version.desired === "running", error: typeof report.error === "string" ? redactRuntimeLog(report.error.slice(0, 1000), secrets) : null, logs: redactRuntimeLog(typeof report.logs === "string" ? report.logs : "", secrets), metrics: report.metrics ?? {}, reportedAt: new Date() }).where(eq(runtimeVersions.id, version.id));
        if (report.idle && service?.activeVersionId === version.id && service.mode === "auto" && Number.isFinite(report.lastActivity)) {
          await tx.update(runtimeVersions).set({ desired: "stopped", serving: false }).where(and(eq(runtimeVersions.id, version.id), sql`${runtimeVersions.wakeRequestedAt} <= ${new Date(report.lastActivity!)}`));
        }
      });
    }
    const versions = await db.query.runtimeVersions.findMany({ where: and(eq(runtimeVersions.nodeId, nodeId), inArray(runtimeVersions.desired, ["running", "stopped", "deleted"])) });
    const objectStorage = new S3Client({ region: "auto", endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: env.r2AccessKeyId, secretAccessKey: env.r2SecretAccessKey } });
    const desired = [];
    for (const version of versions) {
      if (version.desired !== "running" || !version.bundleKey) continue;
      const service = await db.query.runtimeServices.findFirst({ where: eq(runtimeServices.gameId, version.gameId) });
      const game = await db.query.games.findFirst({ where: eq(games.id, version.gameId) });
      if (!game || !service || service.mode === "deleted") continue;
      desired.push({ id: version.id, gameId: version.gameId, sha256: version.bundleSha256, startCommand: version.startCommand, healthPath: version.healthPath,
        bundleUrl: await getSignedUrl(objectStorage as unknown as Parameters<typeof getSignedUrl>[0], new GetObjectCommand({ Bucket: env.uploadBucket, Key: version.bundleKey }) as unknown as Parameters<typeof getSignedUrl>[1], { expiresIn: 300 }),
        secrets: decryptRuntimeSecrets(version.gameId, service.encryptedSecrets), restartNonce: version.restartNonce,
        active: service.activeVersionId === version.id,
        serving: service.activeVersionId === version.id && service.mode === "auto" && game.visibility !== "private", wakeRequestedAt: version.wakeRequestedAt.getTime(),
      });
    }
    return { desired, leaseUntil: Date.now() + 300_000 };
  });
}
