import { publicGameLink } from "@flumen/platform-publish";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, gte, ilike, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  creatorFollows,
  gameDailyMetrics,
  gameLikes,
  gamePlaySessions,
  games,
  profiles,
  type PlatformDb,
} from "@flumen/platform-db";
import type { PlatformAuth } from "../auth.js";
import { productUser } from "../auth.js";
import { digest, token } from "../ids.js";
import { env } from "../env.js";
import { decodeCursor, encodeCursor, gameCard } from "../presentation.js";

const PAGE_SIZE = 24;
const PLAY_FEED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FEED_EXCLUDE = 500;

function parseFeedExclude(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(ids)].slice(0, MAX_FEED_EXCLUDE);
}

function cardSelection() {
  return {
    id: games.id,
    title: games.title,
    slug: games.slug,
    description: games.description,
    category: games.category,
    tags: games.tags,
    engine: games.engine,
    visibility: games.visibility,
    thumbnailUrl: games.thumbnailUrl,
    previewVideoUrl: games.previewVideoUrl,
    playCount: games.playCount,
    likeCount: games.likeCount,
    commentCount: games.commentCount,
    publishedAt: games.publishedAt,
    updatedAt: games.updatedAt,
    ownerId: games.ownerId,
    handle: profiles.handle,
    displayName: profiles.displayName,
    avatarUrl: profiles.avatarUrl,
    trendingScore: games.trendingScore,
  };
}

export function registerPublicRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  app.get("/health", async () => ({ ok: true, service: "flumen-platform-api" }));

  app.get<{ Querystring: { tab?: string; cursor?: string; exclude?: string } }>("/api/feed", async (request, reply) => {
    const tab = ["trending", "new", "following"].includes(request.query.tab ?? "") ? request.query.tab! : "trending";
    const cursor = decodeCursor(request.query.cursor);
    const exclude = parseFeedExclude(request.query.exclude);
    const current = tab === "following" ? await productUser(request, db, auth) : null;
    if (tab === "following" && !current) return reply.code(401).send({ error: "unauthorized" });
    const base = eq(games.visibility, "public");

    if (tab === "trending") {
      const publishedSince = new Date(Date.now() - PLAY_FEED_WINDOW_MS);
      const playPool = and(base, isNotNull(games.publishedAt), gte(games.publishedAt, publishedSince));
      const excludeCondition = exclude.length ? notInArray(games.id, exclude) : undefined;
      const rows = await db
        .select(cardSelection())
        .from(games)
        .innerJoin(profiles, eq(profiles.userId, games.ownerId))
        .where(and(playPool, excludeCondition))
        .orderBy(sql`random()`)
        .limit(PAGE_SIZE);
      const items = rows.slice(0, PAGE_SIZE);
      return {
        items: items.map(gameCard),
        nextCursor: items.length === PAGE_SIZE ? "more" : null,
      };
    }

    const cursorCondition = cursor
      ? or(lt(games.publishedAt, new Date(cursor[0])), and(eq(games.publishedAt, new Date(cursor[0])), lt(games.id, cursor[1])))
      : undefined;
    const followingCondition = current
      ? inArray(games.ownerId, db.select({ id: creatorFollows.creatorId }).from(creatorFollows).where(eq(creatorFollows.followerId, current.id)))
      : undefined;
    const rows = await db
      .select(cardSelection())
      .from(games)
      .innerJoin(profiles, eq(profiles.userId, games.ownerId))
      .where(and(base, cursorCondition, tab === "following" ? followingCondition : undefined))
      .orderBy(desc(games.publishedAt), desc(games.id))
      .limit(PAGE_SIZE + 1);
    const items = rows.slice(0, PAGE_SIZE);
    const last = items.at(-1);
    return {
      items: items.map(gameCard),
      nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.publishedAt!, last.id) : null,
    };
  });

  app.get<{ Querystring: { q?: string; cursor?: string; peopleCursor?: string } }>("/api/search", async (request) => {
    const query = request.query.q?.trim().slice(0, 100) ?? "";
    if (!query) return { items: [], people: [], nextCursor: null, peopleNextCursor: null };
    const cursor = decodeCursor(request.query.cursor);
    const rank = sql<number>`greatest(similarity(${games.title}, ${query}), similarity(${profiles.handle}, ${query}), similarity(${games.description}, ${query}))`;
    const rows = await db.select({ ...cardSelection(), rank }).from(games)
      .innerJoin(profiles, eq(profiles.userId, games.ownerId))
      .where(and(
        eq(games.visibility, "public"),
        or(ilike(games.title, `%${query}%`), ilike(games.description, `%${query}%`), ilike(profiles.handle, `%${query}%`), sql`jsonb_exists(${games.tags}, ${query.toLowerCase()})`),
        cursor ? or(lt(rank, Number(cursor[0])), and(eq(rank, Number(cursor[0])), lt(games.id, cursor[1]))) : undefined,
      ))
      .orderBy(desc(rank), desc(games.id)).limit(PAGE_SIZE + 1);
    const items = rows.slice(0, PAGE_SIZE);
    const last = items.at(-1);
    const peopleCursor = decodeCursor(request.query.peopleCursor);
    const matchingPeople = await db.select({ id: profiles.userId, handle: profiles.handle, displayName: profiles.displayName, avatarUrl: profiles.avatarUrl, bio: profiles.bio }).from(profiles)
      .where(and(
        or(ilike(profiles.handle, `%${query}%`), ilike(profiles.displayName, `%${query}%`), ilike(profiles.bio, `%${query}%`)),
        peopleCursor ? or(gt(profiles.handle, peopleCursor[0]), and(eq(profiles.handle, peopleCursor[0]), gt(profiles.userId, peopleCursor[1]))) : undefined,
      )).orderBy(asc(profiles.handle), asc(profiles.userId)).limit(PAGE_SIZE + 1);
    const people = matchingPeople.slice(0, PAGE_SIZE);
    const lastPerson = people.at(-1);
    return { items: items.map(gameCard), people, nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.rank, last.id) : null, peopleNextCursor: matchingPeople.length > PAGE_SIZE && lastPerson ? encodeCursor(lastPerson.handle, lastPerson.id) : null };
  });

  app.get<{ Params: { gameId: string } }>("/api/games/:gameId", async (request, reply) => {
    const current = await productUser(request, db, auth);
    const [row] = await db.select({ ...cardSelection(), artifactUrl: games.artifactUrl, artifactPrefix: games.artifactPrefix })
      .from(games).innerJoin(profiles, eq(profiles.userId, games.ownerId))
      .where(eq(games.id, request.params.gameId)).limit(1);
    if (!row || row.visibility === "private" && row.ownerId !== current?.id || !row.artifactUrl) {
      return reply.code(404).send({ error: "not_found" });
    }
    const [liked, following] = current ? await Promise.all([
      db.query.gameLikes.findFirst({ where: and(eq(gameLikes.gameId, row.id), eq(gameLikes.userId, current.id)) }),
      db.query.creatorFollows.findFirst({ where: and(eq(creatorFollows.creatorId, row.ownerId), eq(creatorFollows.followerId, current.id)) }),
    ]) : [null, null];
    const related = await db.select(cardSelection()).from(games).innerJoin(profiles, eq(profiles.userId, games.ownerId))
      .where(and(eq(games.visibility, "public"), lt(games.id, row.id), eq(games.category, row.category)))
      .orderBy(desc(games.trendingScore)).limit(8);
    const isolatedPlayUrl = row.visibility === "private" ? "" : publicGameLink(row.artifactPrefix, "", env.gamePreviewDomain);
    return { ...gameCard(row), playUrl: isolatedPlayUrl || row.artifactUrl, playIsolated: Boolean(isolatedPlayUrl), liked: Boolean(liked), followingCreator: Boolean(following), related: related.map(gameCard) };
  });

  app.get<{ Params: { handle: string } }>("/api/creators/:handle", async (request, reply) => {
    const profile = await db.query.profiles.findFirst({ where: eq(profiles.handle, request.params.handle.toLowerCase()) });
    if (!profile) return reply.code(404).send({ error: "not_found" });
    const current = await productUser(request, db, auth);
    const following = current ? await db.query.creatorFollows.findFirst({ where: and(eq(creatorFollows.creatorId, profile.userId), eq(creatorFollows.followerId, current.id)) }) : null;
    const rows = await db.select(cardSelection()).from(games).innerJoin(profiles, eq(profiles.userId, games.ownerId))
      .where(and(eq(games.ownerId, profile.userId), inArray(games.visibility, ["public", "unlisted"]), isNotNull(games.publishedAt), isNotNull(games.artifactUrl)))
      .orderBy(desc(games.publishedAt)).limit(50);
    return { ...profile, following: Boolean(following), games: rows.map(gameCard) };
  });

  app.post<{ Params: { gameId: string } }>("/api/games/:gameId/plays", async (request, reply) => {
    if (request.cookies.flumen_measurement !== "allow" || request.cookies.flumen_measurement_optout === "1") return { counted: false };
    const game = await db.query.games.findFirst({ where: eq(games.id, request.params.gameId) });
    if (!game || game.visibility === "private" || !game.artifactUrl) return reply.code(404).send({ error: "not_found" });
    const current = await productUser(request, db, auth);
    let visitor = request.cookies.flumen_visitor;
    if (!current && !visitor) {
      visitor = token(24);
      reply.setCookie("flumen_visitor", visitor, { httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
    }
    const viewerKeyHash = digest(`${env.visitorSecret}:${current ? `user:${current.id}` : `visitor:${visitor}`}`);
    const windowMs = 30 * 60 * 1000;
    const windowStartedAt = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const day = new Date().toISOString().slice(0, 10);
    const counted = await db.transaction(async (tx) => {
      const [inserted] = await tx.insert(gamePlaySessions).values({ id: `play_${randomUUID().replaceAll("-", "")}`, gameId: game.id, userId: current?.id, viewerKeyHash, windowStartedAt }).onConflictDoNothing().returning();
      if (!inserted) return false;
      await tx.update(games).set({ playCount: sql`${games.playCount} + 1` }).where(eq(games.id, game.id));
      await tx.insert(gameDailyMetrics).values({ gameId: game.id, day, plays: 1 }).onConflictDoUpdate({ target: [gameDailyMetrics.gameId, gameDailyMetrics.day], set: { plays: sql`${gameDailyMetrics.plays} + 1` } });
      return true;
    });
    return { counted };
  });
}
