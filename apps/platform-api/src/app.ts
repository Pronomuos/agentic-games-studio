import Fastify from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { createPlatformDb } from "@flumen/platform-db";
import { createAuth } from "./auth.js";
import { assertPlatformConfigured, env } from "./env.js";
import { registerAssetRoutes } from "./routes/assets.js";
import { registerCreatorRoutes } from "./routes/creator.js";
import { registerPublicRoutes } from "./routes/public.js";
import { registerSocialRoutes } from "./routes/social.js";
import { registerStudioRoutes } from "./routes/studio.js";
// Legacy email+code auth (flumen_backend-style) — disabled until SMTP flow is ready.
// import { registerLegacyAuthRoutes } from "./routes/auth-legacy.js";

export async function createPlatformApp() {
  assertPlatformConfigured();
  const app = Fastify({ logger: true, bodyLimit: env.archiveLimit });
  await app.register(cors, { origin: [env.webPublicUrl], credentials: true });
  await app.register(cookie, { secret: env.visitorSecret });
  await app.register(rateLimit, { max: 200, timeWindow: "1 minute" });
  app.addContentTypeParser("application/zip", (_request, payload, done) => done(null, payload));
  app.addContentTypeParser(["image/png", "image/jpeg", "image/webp"], { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 }, (_request, body, done) => done(null, body));

  const db = createPlatformDb(env.databaseUrl);
  const auth = createAuth(db);
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const url = new URL(request.url, env.apiPublicUrl);
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
      }
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : JSON.stringify(request.body ?? {});
      const response = await auth.handler(new Request(url, { method: request.method, headers, body }));
      reply.code(response.status);
      response.headers.forEach((value, key) => reply.header(key, value));
      return reply.send(response.body ? await response.text() : null);
    },
  });

  // await registerLegacyAuthRoutes(app, db);
  registerAssetRoutes(app);
  registerPublicRoutes(app, db, auth);
  registerSocialRoutes(app, db, auth);
  registerCreatorRoutes(app, db);
  registerStudioRoutes(app, db, auth);
  return app;
}
