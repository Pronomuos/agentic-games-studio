import type { FastifyInstance } from "fastify";
import { env } from "./env.js";
import { isEmbeddableReleasePath } from "./release-embed.js";

/**
 * Post-MVP hardening hooks: moderation placeholder, cost tracking headers.
 */
export function registerHardeningRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    if (isEmbeddableReleasePath(request.url)) {
      const miniapp = env.miniAppUrl.replace(/\/$/, "");
      const apiPublic = env.r2PublicBase.replace(/\/static\/releases\/?$/, "");
      const ancestors = [miniapp, apiPublic].filter(Boolean).join(" ");
      reply.header(
        "Content-Security-Policy",
        `frame-ancestors 'self' ${ancestors}`,
      );
      return;
    }
    reply.header("X-Frame-Options", "DENY");
  });

  app.post("/internal/moderation/check", async (request, reply) => {
    const body = request.body as { text?: string };
    const blocked = /\b(banned-word)\b/i.test(body.text ?? "");
    if (blocked) {
      return reply.code(422).send({ allowed: false, reason: "moderation" });
    }
    return { allowed: true };
  });
}
