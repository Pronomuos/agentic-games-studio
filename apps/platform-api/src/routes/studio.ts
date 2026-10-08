import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  creatorAuthorizations,
  creatorDeployments,
  creatorDevices,
  gameDailyMetrics,
  gameReleases,
  games,
  profiles,
  type PlatformDb,
} from "@flumen/platform-db";
import type { PlatformAuth } from "../auth.js";
import { productUser } from "../auth.js";
import { digest, id, normalizeTags, slugify } from "../ids.js";
import { gameDto, publishGameRelease } from "../services/games.js";
import { env } from "../env.js";

async function requireUser(request: FastifyRequest, reply: FastifyReply, db: PlatformDb, auth: PlatformAuth) {
  const user = await productUser(request, db, auth);
  if (!user) reply.code(401).send({ error: "unauthorized" });
  return user;
}

export function registerStudioRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  app.get("/api/studio/profile", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    return db.query.profiles.findFirst({ where: eq(profiles.userId, user.id) });
  });

  app.patch<{ Body: { handle?: string; displayName?: string; bio?: string } }>("/api/studio/profile", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const handle = request.body.handle?.trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 30);
    const displayName = request.body.displayName?.trim().slice(0, 80);
    const bio = request.body.bio?.trim().slice(0, 500);
    if (request.body.handle !== undefined && (!handle || handle.length < 3)) return reply.code(400).send({ error: "invalid_handle" });
    try {
      const [updated] = await db.update(profiles).set({
        ...(handle ? { handle } : {}),
        ...(displayName ? { displayName } : {}),
        ...(bio !== undefined ? { bio } : {}),
        updatedAt: new Date(),
      }).where(eq(profiles.userId, user.id)).returning();
      return updated;
    } catch {
      return reply.code(409).send({ error: "handle_unavailable" });
    }
  });

  app.get("/api/studio/games", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const rows = await db.query.games.findMany({ where: and(eq(games.ownerId, user.id), isNull(games.archivedAt)), orderBy: [desc(games.updatedAt)] });
    return Promise.all(rows.map(async (game) => gameDto(game, await db.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.gameId, game.id), orderBy: [desc(creatorDeployments.createdAt)] }))));
  });

  app.get<{ Params: { gameId: string } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id), isNull(games.archivedAt)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const [deployment, releases, metrics] = await Promise.all([
      db.query.creatorDeployments.findFirst({ where: eq(creatorDeployments.gameId, game.id), orderBy: [desc(creatorDeployments.createdAt)] }),
      db.query.gameReleases.findMany({ where: eq(gameReleases.gameId, game.id), orderBy: [desc(gameReleases.createdAt)], limit: 50 }),
      db.query.gameDailyMetrics.findMany({ where: eq(gameDailyMetrics.gameId, game.id), orderBy: [desc(gameDailyMetrics.day)], limit: 30 }),
    ]);
    return { ...gameDto(game, deployment), releases, metrics: metrics.reverse() };
  });

  app.patch<{ Params: { gameId: string }; Body: { title?: string; description?: string; category?: string; tags?: string[]; visibility?: string } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id), isNull(games.archivedAt)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const title = request.body.title?.trim().slice(0, 100);
    const visibility = ["private", "unlisted", "public"].includes(request.body.visibility ?? "") ? request.body.visibility as "private" | "unlisted" | "public" : undefined;
    if (visibility && visibility !== "private" && !game.liveReleaseId) return reply.code(409).send({ error: "release_not_ready" });
    const [updated] = await db.update(games).set({
      ...(title ? { title, slug: slugify(title) } : {}),
      ...(request.body.description !== undefined ? { description: request.body.description.trim().slice(0, 10_000) } : {}),
      ...(request.body.category !== undefined ? { category: request.body.category.trim().slice(0, 40) || "other" } : {}),
      ...(request.body.tags !== undefined ? { tags: normalizeTags(request.body.tags) } : {}),
      ...(visibility ? { visibility } : {}),
      updatedAt: new Date(),
    }).where(eq(games.id, game.id)).returning();
    return gameDto(updated!);
  });

  app.delete<{ Params: { gameId: string } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id), isNull(games.archivedAt)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    await db.update(games).set({ archivedAt: new Date(), visibility: "private", updatedAt: new Date() }).where(eq(games.id, game.id));
    return { deleted: true };
  });

  app.post<{ Params: { gameId: string }; Body: { releaseId?: string; visibility?: string } }>("/api/studio/games/:gameId/releases/restore", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const release = request.body.releaseId ? await db.query.gameReleases.findFirst({ where: and(eq(gameReleases.id, request.body.releaseId), eq(gameReleases.gameId, request.params.gameId)) }) : null;
    if (!release) return reply.code(404).send({ error: "release_not_found" });
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id), isNull(games.archivedAt)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const [updated] = await db.update(games).set({ liveReleaseId: release.id, draftReleaseId: release.id, visibility: request.body.visibility === "unlisted" ? "unlisted" : "public", updatedAt: new Date() }).where(eq(games.id, game.id)).returning();
    return gameDto(updated!);
  });

  app.post<{ Params: { gameId: string }; Body: { deploymentId?: string; visibility?: string } }>("/api/studio/games/:gameId/publish", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    try {
      const game = await publishGameRelease(db, { userId: user.id, gameId: request.params.gameId, deploymentId: request.body.deploymentId, visibility: request.body.visibility === "unlisted" ? "unlisted" : "public" });
      return { game: gameDto(game), publicUrl: `${env.webPublicUrl.replace(/\/$/, "")}/games/${game.id}/${game.slug}` };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "publish_failed" });
    }
  });

  app.get("/api/studio/analytics", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const totals = await db.select({
      plays: sql<number>`coalesce(sum(${games.playCount}), 0)::int`,
      likes: sql<number>`coalesce(sum(${games.likeCount}), 0)::int`,
      comments: sql<number>`coalesce(sum(${games.commentCount}), 0)::int`,
      games: sql<number>`count(*)::int`,
    }).from(games).where(and(eq(games.ownerId, user.id), isNull(games.archivedAt)));
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, user.id) });
    return { ...totals[0], subscribers: profile?.followerCount ?? 0 };
  });

  app.get("/api/studio/devices", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    return db.query.creatorDevices.findMany({ where: eq(creatorDevices.userId, user.id), orderBy: [desc(creatorDevices.createdAt)] });
  });

  app.delete<{ Params: { deviceId: string } }>("/api/studio/devices/:deviceId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const [revoked] = await db.update(creatorDevices).set({ revokedAt: new Date() }).where(and(eq(creatorDevices.id, request.params.deviceId), eq(creatorDevices.userId, user.id))).returning();
    return revoked ? { revoked: true } : reply.code(404).send({ error: "not_found" });
  });

  app.get<{ Params: { code: string } }>("/api/studio/authorizations/:code", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const authorization = await db.query.creatorAuthorizations.findFirst({ where: eq(creatorAuthorizations.codeHash, digest(request.params.code.toUpperCase())) });
    if (!authorization || authorization.expiresAt <= new Date() || authorization.status !== "pending") return reply.code(404).send({ error: "invalid_or_expired_code" });
    return { id: authorization.id, deviceName: authorization.deviceName, scopes: authorization.requestedScopes, expiresAt: authorization.expiresAt };
  });

  app.post<{ Params: { code: string } }>("/api/studio/authorizations/:code/approve", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const result = await db.transaction(async (tx) => {
      const authorization = await tx.query.creatorAuthorizations.findFirst({ where: eq(creatorAuthorizations.codeHash, digest(request.params.code.toUpperCase())) });
      if (!authorization || authorization.expiresAt <= new Date() || authorization.status !== "pending") return null;
      const deviceId = id("dev");
      const [device] = await tx.insert(creatorDevices).values({ id: deviceId, userId: user.id, name: authorization.deviceName, tokenHash: authorization.claimTokenHash, scopes: authorization.requestedScopes }).returning();
      await tx.update(creatorAuthorizations).set({ status: "approved", userId: user.id, deviceId }).where(eq(creatorAuthorizations.id, authorization.id));
      return device!;
    });
    return result ?? reply.code(409).send({ error: "invalid_or_expired_code" });
  });
}
