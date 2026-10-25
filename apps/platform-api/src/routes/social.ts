import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  commentLikes,
  comments,
  creatorFollows,
  gameDailyMetrics,
  gameLikes,
  games,
  notifications,
  profiles,
  type PlatformDb,
} from "@flumen/platform-db";
import type { PlatformAuth } from "../auth.js";
import { productUser } from "../auth.js";
import { id } from "../ids.js";
import { notificationPreview } from "../services/notification-preview.js";

async function requireUser(request: FastifyRequest, reply: FastifyReply, db: PlatformDb, auth: PlatformAuth) {
  const user = await productUser(request, db, auth);
  if (!user) reply.code(401).send({ error: "unauthorized" });
  return user;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function visibleComment(db: PlatformDb, commentId: string) {
  const comment = await db.query.comments.findFirst({ where: eq(comments.id, commentId) });
  if (!comment || comment.deletedAt) return null;
  const game = await db.query.games.findFirst({ where: eq(games.id, comment.gameId) });
  return game && game.visibility !== "private" ? comment : null;
}

export function registerSocialRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  app.put<{ Params: { gameId: string } }>("/api/games/:gameId/like", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const game = await db.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
    if (!game || game.visibility === "private") return reply.code(404).send({ error: "not_found" });
    const count = await db.transaction(async (tx) => {
      const [created] = await tx.insert(gameLikes).values({ gameId: game.id, userId: user.id }).onConflictDoNothing().returning();
      if (created) {
        await tx.update(games).set({ likeCount: sql`${games.likeCount} + 1` }).where(eq(games.id, game.id));
        await tx.insert(gameDailyMetrics).values({ gameId: game.id, day: today(), likes: 1 }).onConflictDoUpdate({ target: [gameDailyMetrics.gameId, gameDailyMetrics.day], set: { likes: sql`${gameDailyMetrics.likes} + 1` } });
        if (game.ownerId !== user.id) await tx.insert(notifications).values({
          id: id("ntf"), userId: game.ownerId, actorUserId: user.id, gameId: game.id, type: "game_like",
          dedupeKey: `like:${game.id}:${user.id}`,
        }).onConflictDoNothing();
      }
      const current = await tx.query.games.findFirst({ where: eq(games.id, game.id) });
      return current!.likeCount;
    });
    return { liked: true, likeCount: count };
  });

  app.delete<{ Params: { gameId: string } }>("/api/games/:gameId/like", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const count = await db.transaction(async (tx) => {
      const [deleted] = await tx.delete(gameLikes).where(and(eq(gameLikes.gameId, request.params.gameId), eq(gameLikes.userId, user.id))).returning();
      if (deleted) await tx.update(games).set({ likeCount: sql`greatest(0, ${games.likeCount} - 1)` }).where(eq(games.id, request.params.gameId));
      const current = await tx.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
      return current?.likeCount ?? 0;
    });
    return { liked: false, likeCount: count };
  });

  app.get<{ Params: { creatorId: string } }>("/api/creators/:creatorId/subscription", async (request, reply) => {
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, request.params.creatorId) });
    if (!profile) return reply.code(404).send({ error: "not_found" });
    const viewer = await productUser(request, db, auth);
    const following = viewer ? await db.query.creatorFollows.findFirst({ where: and(eq(creatorFollows.creatorId, profile.userId), eq(creatorFollows.followerId, viewer.id)) }) : null;
    return { following: Boolean(following), subscriberCount: profile.followerCount };
  });

  app.put<{ Params: { creatorId: string } }>("/api/creators/:creatorId/follow", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    if (user.id === request.params.creatorId) return reply.code(400).send({ error: "cannot_follow_self" });
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, request.params.creatorId) });
    if (!profile) return reply.code(404).send({ error: "not_found" });
    const result = await db.transaction(async (tx) => {
      const [created] = await tx.insert(creatorFollows).values({ creatorId: profile.userId, followerId: user.id }).onConflictDoNothing().returning();
      if (created) {
        await tx.update(profiles).set({ followerCount: sql`${profiles.followerCount} + 1` }).where(eq(profiles.userId, profile.userId));
        await tx.insert(notifications).values({ id: id("ntf"), userId: profile.userId, actorUserId: user.id, type: "new_follower", dedupeKey: `follow:${profile.userId}:${user.id}` }).onConflictDoNothing();
      }
      const current = await tx.query.profiles.findFirst({ where: eq(profiles.userId, profile.userId) });
      return { created: Boolean(created), subscriberCount: current!.followerCount };
    });
    return { following: true, ...result };
  });

  app.delete<{ Params: { creatorId: string } }>("/api/creators/:creatorId/follow", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const subscriberCount = await db.transaction(async (tx) => {
      const [deleted] = await tx.delete(creatorFollows).where(and(eq(creatorFollows.creatorId, request.params.creatorId), eq(creatorFollows.followerId, user.id))).returning();
      if (deleted) await tx.update(profiles).set({ followerCount: sql`greatest(0, ${profiles.followerCount} - 1)` }).where(eq(profiles.userId, request.params.creatorId));
      const current = await tx.query.profiles.findFirst({ where: eq(profiles.userId, request.params.creatorId) });
      return current?.followerCount ?? 0;
    });
    return { following: false, subscriberCount };
  });

  app.get<{ Params: { gameId: string }; Querystring: { sort?: string } }>("/api/games/:gameId/comments", async (request, reply) => {
    const game = await db.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
    if (!game || game.visibility === "private") return reply.code(404).send({ error: "not_found" });
    const roots = await db.select({ comment: comments, profile: profiles }).from(comments)
      .innerJoin(profiles, eq(profiles.userId, comments.userId))
      .where(and(eq(comments.gameId, game.id), isNull(comments.parentId)))
      .orderBy(request.query.sort === "new" ? desc(comments.createdAt) : desc(comments.likeCount), desc(comments.createdAt)).limit(50);
    const rootIds = roots.map((row) => row.comment.id);
    const replies = rootIds.length ? await db.select({ comment: comments, profile: profiles }).from(comments)
      .innerJoin(profiles, eq(profiles.userId, comments.userId))
      .where(inArray(comments.parentId, rootIds)).orderBy(asc(comments.createdAt)) : [];
    const current = await productUser(request, db, auth);
    const allIds = [...rootIds, ...replies.map((row) => row.comment.id)];
    const liked = current && allIds.length ? await db.select({ commentId: commentLikes.commentId }).from(commentLikes)
      .where(and(eq(commentLikes.userId, current.id), inArray(commentLikes.commentId, allIds))) : [];
    const likedIds = new Set(liked.map((row) => row.commentId));
    const dto = (row: typeof roots[number]) => ({
      ...row.comment,
      body: row.comment.deletedAt ? null : row.comment.body,
      author: row.profile,
      liked: likedIds.has(row.comment.id),
    });
    return roots.map((root) => ({ ...dto(root), replies: replies.filter((row) => row.comment.parentId === root.comment.id).map(dto) }));
  });

  app.post<{ Params: { gameId: string }; Body: { body?: string; parentId?: string; clientRequestId?: string } }>("/api/games/:gameId/comments", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const body = request.body?.body?.trim();
    if (!body || body.length > 2_000) return reply.code(400).send({ error: "invalid_comment" });
    const clientRequestId = request.body.clientRequestId?.trim();
    if (clientRequestId && clientRequestId.length > 100) return reply.code(400).send({ error: "invalid_request_id" });
    const game = await db.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
    if (!game || game.visibility === "private") return reply.code(404).send({ error: "not_found" });
    const parent = request.body.parentId ? await db.query.comments.findFirst({ where: eq(comments.id, request.body.parentId) }) : null;
    if (request.body.parentId && (!parent || parent.gameId !== game.id || parent.parentId || parent.deletedAt)) {
      return reply.code(400).send({ error: "invalid_parent" });
    }
    const commentId = `cmt_${randomUUID().replaceAll("-", "")}`;
    const result = await db.transaction(async (tx) => {
      const [comment] = await tx.insert(comments).values({
        id: commentId,
        gameId: game.id,
        userId: user.id,
        clientRequestId: clientRequestId || null,
        parentId: parent?.id,
        body,
      }).onConflictDoNothing().returning();
      if (!comment && clientRequestId) {
        const existing = await tx.query.comments.findFirst({
          where: and(eq(comments.userId, user.id), eq(comments.clientRequestId, clientRequestId)),
        });
        if (existing) {
          const sameRequest = existing.gameId === game.id
            && existing.parentId === (parent?.id ?? null)
            && existing.body === body;
          return sameRequest
            ? { comment: existing, created: false, conflict: false }
            : { comment: existing, created: false, conflict: true };
        }
      }
      if (!comment) throw new Error("comment_create_conflict");
      await tx.update(games).set({ commentCount: sql`${games.commentCount} + 1` }).where(eq(games.id, game.id));
      await tx.insert(gameDailyMetrics).values({ gameId: game.id, day: today(), comments: 1 }).onConflictDoUpdate({ target: [gameDailyMetrics.gameId, gameDailyMetrics.day], set: { comments: sql`${gameDailyMetrics.comments} + 1` } });
      if (parent) await tx.update(comments).set({ replyCount: sql`${comments.replyCount} + 1` }).where(eq(comments.id, parent.id));
      const recipient = parent?.userId ?? game.ownerId;
      if (recipient !== user.id) await tx.insert(notifications).values({
        id: id("ntf"), userId: recipient, actorUserId: user.id, gameId: game.id, commentId: comment!.id,
        type: parent ? "comment_reply" : "game_comment",
        dedupeKey: `comment:${comment!.id}:${recipient}`,
      }).onConflictDoNothing();
      return { comment, created: true, conflict: false };
    });
    if (result.conflict) return reply.code(409).send({ error: "idempotency_conflict" });
    return reply.code(result.created ? 201 : 200).send(result.comment);
  });

  app.patch<{ Params: { commentId: string }; Body: { body?: string } }>("/api/comments/:commentId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const body = request.body?.body?.trim();
    if (!body || body.length > 2_000) return reply.code(400).send({ error: "invalid_comment" });
    const target = await visibleComment(db, request.params.commentId);
    if (!target || target.userId !== user.id) return reply.code(404).send({ error: "not_found" });
    const [updated] = await db.update(comments).set({ body, editedAt: new Date() }).where(eq(comments.id, target.id)).returning();
    return updated ?? reply.code(404).send({ error: "not_found" });
  });

  app.delete<{ Params: { commentId: string } }>("/api/comments/:commentId", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const target = await visibleComment(db, request.params.commentId);
    if (!target || target.userId !== user.id) return reply.code(404).send({ error: "not_found" });
    const [deleted] = await db.update(comments).set({ deletedAt: new Date(), body: "" }).where(eq(comments.id, target.id)).returning();
    return deleted ? { deleted: true } : reply.code(404).send({ error: "not_found" });
  });

  app.put<{ Params: { commentId: string } }>("/api/comments/:commentId/like", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const target = await visibleComment(db, request.params.commentId);
    if (!target) return reply.code(404).send({ error: "not_found" });
    const likeCount = await db.transaction(async (tx) => {
      const [created] = await tx.insert(commentLikes).values({ commentId: target.id, userId: user.id }).onConflictDoNothing().returning();
      if (created) await tx.update(comments).set({ likeCount: sql`${comments.likeCount} + 1` }).where(eq(comments.id, target.id));
      const current = await tx.query.comments.findFirst({ where: eq(comments.id, target.id) });
      return current?.likeCount ?? target.likeCount;
    });
    return { liked: true, likeCount };
  });

  app.delete<{ Params: { commentId: string } }>("/api/comments/:commentId/like", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const target = await visibleComment(db, request.params.commentId);
    if (!target) return reply.code(404).send({ error: "not_found" });
    const likeCount = await db.transaction(async (tx) => {
      const [deleted] = await tx.delete(commentLikes).where(and(eq(commentLikes.commentId, target.id), eq(commentLikes.userId, user.id))).returning();
      if (deleted) await tx.update(comments).set({ likeCount: sql`greatest(0, ${comments.likeCount} - 1)` }).where(eq(comments.id, target.id));
      const current = await tx.query.comments.findFirst({ where: eq(comments.id, target.id) });
      return current?.likeCount ?? target.likeCount;
    });
    return { liked: false, likeCount };
  });

  app.get("/api/notifications", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const rows = await db.select({ notification: notifications, actor: profiles, world: games, comment: comments }).from(notifications)
      .leftJoin(profiles, eq(profiles.userId, notifications.actorUserId))
      .leftJoin(games, eq(games.id, notifications.gameId))
      .leftJoin(comments, eq(comments.id, notifications.commentId))
      .where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(51);
    const unread = await db.select({ value: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
    return { items: rows.slice(0, 50).map((row) => notificationPreview(row, user.id)), unread: unread[0]?.value ?? 0, hasMore: rows.length > 50 };
  });

  app.post<{ Body: { ids?: string[]; all?: boolean } }>("/api/notifications", async (request, reply) => {
    const user = await requireUser(request, reply, db, auth);
    if (!user) return;
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.filter((value) => typeof value === "string").slice(0, 100) : [];
    await db.update(notifications).set({ readAt: new Date() }).where(and(
      eq(notifications.userId, user.id),
      isNull(notifications.readAt),
      request.body?.all ? undefined : ids.length ? inArray(notifications.id, ids) : eq(notifications.id, ""),
    ));
    return { ok: true };
  });
}
