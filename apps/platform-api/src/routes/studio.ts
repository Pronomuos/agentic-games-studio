import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  gamesUploadClients,
  gameDailyMetrics,
  games,
  profiles,
  type PlatformDb,
} from "@flumen/platform-db";
import type { PlatformAuth } from "../auth.js";
import { productUser } from "../auth.js";
import { normalizeTags, slugify } from "../ids.js";
import { deleteGameForOwner } from "../services/delete-game.js";
import { gameDto } from "../services/games.js";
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
    const rows = await db.query.games.findMany({ where: eq(games.ownerId, user.id), orderBy: [desc(games.updatedAt)] });
    return rows.map(gameDto);
  });

  app.get<{ Params: { gameId: string } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const metrics = await db.query.gameDailyMetrics.findMany({ where: eq(gameDailyMetrics.gameId, game.id), orderBy: [desc(gameDailyMetrics.day)], limit: 30 });
    return { ...gameDto(game), metrics: metrics.reverse() };
  });

  app.patch<{ Params: { gameId: string }; Body: { title?: string; description?: string; category?: string; tags?: string[]; visibility?: string } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: and(eq(games.id, request.params.gameId), eq(games.ownerId, user.id)) });
    if (!game) return reply.code(404).send({ error: "not_found" });
    const title = request.body.title?.trim().slice(0, 100);
    const visibility = ["private", "unlisted", "public"].includes(request.body.visibility ?? "") ? request.body.visibility as "private" | "unlisted" | "public" : undefined;
    if (visibility && visibility !== "private" && !game.artifactUrl) return reply.code(409).send({ error: "game_not_ready" });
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

  app.delete<{ Params: { gameId: string }; Body: { confirm?: boolean } }>("/api/studio/games/:gameId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    if (request.body?.confirm !== true) return reply.code(400).send({ error: "confirmation_required" });
    const result = await deleteGameForOwner(db, user.id, request.params.gameId);
    if (!result) return reply.code(404).send({ error: "not_found" });
    return result;
  });

  app.get("/api/studio/analytics", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const totals = await db.select({
      plays: sql<number>`coalesce(sum(${games.playCount}), 0)::int`,
      likes: sql<number>`coalesce(sum(${games.likeCount}), 0)::int`,
      comments: sql<number>`coalesce(sum(${games.commentCount}), 0)::int`,
      games: sql<number>`count(*)::int`,
    }).from(games).where(eq(games.ownerId, user.id));
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, user.id) });
    return { ...totals[0], subscribers: profile?.followerCount ?? 0 };
  });

  app.get("/api/studio/devices", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    return db.query.gamesUploadClients.findMany({ columns: { id: true, name: true, scopes: true, lastUsedAt: true, revokedAt: true, createdAt: true }, where: eq(gamesUploadClients.userId, user.id), orderBy: [desc(gamesUploadClients.createdAt)] });
  });

  app.delete<{ Params: { deviceId: string } }>("/api/studio/devices/:deviceId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    const revoked = await db.transaction(async tx => {
      const [device] = await tx.update(gamesUploadClients).set({ revokedAt: new Date() }).where(and(eq(gamesUploadClients.id, request.params.deviceId), eq(gamesUploadClients.userId, user.id))).returning();
      if (device?.oauthClientId) {
        await tx.execute(sql`delete from platform_oauth_access_tokens where user_id = ${user.authUserId} and client_id in (select id from platform_oauth_clients where client_id = ${device.oauthClientId})`);
        await tx.execute(sql`delete from platform_oauth_refresh_tokens where user_id = ${user.authUserId} and client_id in (select id from platform_oauth_clients where client_id = ${device.oauthClientId})`);
        await tx.execute(sql`delete from platform_oauth_consents where user_id = ${user.authUserId} and client_id in (select id from platform_oauth_clients where client_id = ${device.oauthClientId})`);
      }
      return device;
    });
    return revoked ? { revoked: true } : reply.code(404).send({ error: "not_found" });
  });

}
