import { createHmac } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, gt, sql } from "drizzle-orm";
import { authSessions, authUsers, games, users, deletePlatformAccount, type PlatformDb } from "@flumen/platform-db";
import { getAuthSession, type PlatformAuth } from "../auth.js";
import { env } from "../env.js";

export function registerPrivacyRoutes(app: FastifyInstance, db: PlatformDb, auth: PlatformAuth) {
  app.get("/api/service-information", async (_request, reply) => {
    const publisherName = process.env.PLATFORM_PUBLISHER_NAME?.trim() || "ROMAN RESHETNIKOV";
    const hostingLocations = process.env.PLATFORM_HOSTING_LOCATIONS?.trim() ?? "";
    const emailProvider = process.env.PLATFORM_EMAIL_PROVIDER?.trim() ?? "";
    const published = process.env.PLATFORM_LEGAL_PUBLISHED === "true";
    return reply.header("Cache-Control", "no-store").send({ publisherName, hostingLocations, emailProvider,
      supportEmail: "support@flumen.tech", effectiveDate: published ? process.env.PLATFORM_LEGAL_EFFECTIVE_DATE ?? null : null,
      published: published && Boolean(publisherName && hostingLocations && emailProvider),
    });
  });
  app.get("/api/privacy/measurement", async (request, reply) => {
    const choice = request.cookies.flumen_measurement_optout === "1" ? false
      : request.cookies.flumen_measurement === "allow" ? true : request.cookies.flumen_measurement === "deny" ? false : null;
    return reply.header("Cache-Control", "no-store").send({ enabled: choice === true, choice });
  });
  app.post<{ Body: { enabled?: boolean } }>("/api/privacy/measurement", async (request, reply) => {
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    if (typeof request.body?.enabled !== "boolean") return reply.code(400).send({ error: "invalid_preference" });
    reply.setCookie("flumen_measurement", request.body.enabled ? "allow" : "deny", { path: "/", httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax", maxAge: 365 * 86400 });
    reply.clearCookie("flumen_measurement_optout", { path: "/" });
    if (!request.body.enabled) reply.clearCookie("flumen_visitor", { path: "/" });
    return reply.header("Cache-Control", "no-store").send({ enabled: request.body.enabled, choice: request.body.enabled });
  });
  app.post("/api/privacy/clear-visitor", async (request, reply) => {
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    reply.clearCookie("flumen_visitor", { path: "/", httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax" });
    return { cleared: true };
  });

  // A publishing token must never authorize deletion of the human owner's account.
  async function accountSession(request: FastifyRequest) {
    if (request.headers.authorization || !request.headers.cookie) return null;
    const session = await getAuthSession(request, auth, true);
    if (!session?.session?.id || !session.user?.id) return null;
    const [persisted] = await db.select({ id: authUsers.id, createdAt: authSessions.createdAt })
      .from(authSessions).innerJoin(authUsers, eq(authUsers.id, authSessions.userId))
      .where(and(eq(authSessions.id, session.session.id), eq(authSessions.userId, session.user.id),
        gt(authSessions.expiresAt, new Date()), eq(authUsers.emailVerified, true))).limit(1);
    return persisted ?? null;
  }
  const recentlySignedIn = (createdAt: Date) => {
    const age = Date.now() - createdAt.getTime();
    return age >= 0 && age <= 10 * 60 * 1000;
  };
  app.get("/api/privacy/account", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const account = await accountSession(request);
    if (!account) return reply.code(401).send({ error: "unauthorized" });
    const [count] = await db.select({ worlds: sql<number>`count(*)::int` }).from(games)
      .innerJoin(users, eq(users.id, games.ownerId)).where(eq(users.authUserId, account.id));
    return { accountId: account.id, worlds: count?.worlds ?? 0, canDelete: recentlySignedIn(account.createdAt) };
  });
  app.post<{ Body: { confirmation?: string; accountId?: string } }>("/api/privacy/account", {
    config: { rateLimit: { max: 5, timeWindow: "10 minutes" } },
  }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    const account = await accountSession(request);
    if (!account) return reply.code(401).send({ error: "unauthorized" });
    if (!recentlySignedIn(account.createdAt)) return reply.code(403).send({ error: "recent_sign_in_required" });
    if (request.body?.accountId !== account.id) return reply.code(409).send({ error: "account_changed" });
    if (request.body?.confirmation !== "DELETE MY ACCOUNT") return reply.code(400).send({ error: "confirmation_required" });
    const deleted = await deletePlatformAccount(db, account.id,
      email => createHmac("sha256", env.authSecret).update(email.trim().toLowerCase()).digest("hex"));
    if (!deleted) return reply.code(401).send({ error: "unauthorized" });
    // Session rows are deleted transactionally; clear the normal Better Auth browser cookies as well.
    for (const name of ["better-auth.session_token", "__Secure-better-auth.session_token", "better-auth.session_data", "__Secure-better-auth.session_data"]) {
      reply.clearCookie(name, { path: "/", httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax" });
    }
    reply.clearCookie("flumen_visitor", { path: "/" });
    return { deleted: true };
  });

}
