import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerRuntimeRoutes } from "./routes/runtime.js";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import rateLimit from "@fastify/rate-limit";
import { games, createPlatformDb } from "@flumen/platform-db";
import { createAuth } from "./auth.js";
import { authIssuer, forwardAuthHandler } from "./auth-forward.js";
import { assertPlatformConfigured, env } from "./env.js";
import { registerWorldDraftRoutes } from "./routes/world-drafts.js";
import { registerGameEdgeRoutes } from "./routes/game-edge.js";
import { registerAssetRoutes } from "./routes/assets.js";
import { registerGamesUploadRoutes } from "./routes/games-upload.js";
import { registerPublicRoutes } from "./routes/public.js";
import { registerSocialRoutes } from "./routes/social.js";
import { registerStudioRoutes } from "./routes/studio.js";
import { registerSharingRoutes } from "./routes/sharing.js";
import { ensureFlumenCliOAuthClient } from "./ensure-flumen-cli-client.js";
import { trustedProxy } from "./proxy-trust.js";
import { installPrivacyErrorHandler, privacyLogger } from "./privacy-logger.js";
import { registerPrivacyRoutes } from "./routes/privacy.js";
// Legacy JWT auth stays disabled; email codes use the Better Auth session endpoints.
// import { registerLegacyAuthRoutes } from "./routes/auth-legacy.js";

function registerAuthProxy(
  app: ReturnType<typeof Fastify>,
  auth: ReturnType<typeof createAuth>,
) {
  const issuer = authIssuer();

  app.route({
    method: ["GET", "POST", "DELETE", "PUT", "PATCH"],
    url: "/api/auth/*",
    handler: async (request: FastifyRequest, reply: FastifyReply) => forwardAuthHandler(request, reply, auth, new URL(request.url, env.apiPublicUrl).toString()),
  });

  for (const url of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/api/auth"]) app.route({
    method: ["GET", "HEAD"],
    url,
    handler: async (request: FastifyRequest, reply: FastifyReply) =>
      forwardAuthHandler(request, reply, auth, `${issuer}/.well-known/oauth-authorization-server`),
  });
}

export async function createPlatformApp() {
  assertPlatformConfigured();
  const app = Fastify({ logger: privacyLogger, trustProxy: trustedProxy(env.trustedProxyCidrs), bodyLimit: env.archiveLimit, routerOptions: { maxParamLength: 512 } });
  installPrivacyErrorHandler(app);
  const corsOrigins = [env.webPublicUrl, new URL(env.gamesUploadResourceUrl).origin].filter(Boolean);
  await app.register(cors, { origin: corsOrigins.length ? corsOrigins : true, credentials: true });
  await app.register(formbody);
  await app.register(cookie, { secret: env.visitorSecret });
  await app.register(rateLimit, {
    max: 200,
    timeWindow: "1 minute",
    allowList: (request) => {
      const path = request.url.split("?", 1)[0] ?? "";
      return path.startsWith("/api/auth/device");
    },
  });
  app.addContentTypeParser(["video/mp4", "video/webm"], (_request, payload, done) => done(null, payload));
  app.addContentTypeParser("application/zip", (_request, payload, done) => done(null, payload));
  app.addContentTypeParser(["image/png", "image/jpeg", "image/webp"], { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 }, (_request, body, done) => done(null, body));

  const db = createPlatformDb(env.databaseUrl);
  app.addHook("onClose", async () => { await db.$client.end(); });
  await ensureFlumenCliOAuthClient(db);
  const auth = createAuth(db);
  registerAuthProxy(app, auth);
  // await registerLegacyAuthRoutes(app, db);

  const canReadPublicVersion = async (gameId: string, prefix: string) => {
    const [game] = await db.select({ id: games.id }).from(games).where(and(eq(games.id, gameId), eq(games.artifactPrefix, prefix), inArray(games.visibility, ["public", "unlisted"]), isNotNull(games.publishedAt))).limit(1);
    return Boolean(game);
  };
  registerAssetRoutes(app, canReadPublicVersion, db);
  registerGameEdgeRoutes(app, canReadPublicVersion);
  registerPublicRoutes(app, db, auth);
  registerSharingRoutes(app, db);
  registerSocialRoutes(app, db, auth);
  registerGamesUploadRoutes(app, db, auth);
  registerStudioRoutes(app, db, auth);
  registerWorldDraftRoutes(app, db, auth);
  registerRuntimeRoutes(app, db, auth);
  registerMcpRoutes(app, db);
  registerPrivacyRoutes(app, db, auth);
  return app;
}
