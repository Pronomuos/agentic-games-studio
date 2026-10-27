import type { FastifyInstance } from "fastify";
import { env } from "../env.js";

export function registerPrivacyRoutes(app: FastifyInstance) {
  app.get("/api/service-information", async (_request, reply) => {
    const publisherName = process.env.PLATFORM_PUBLISHER_NAME?.trim() || "ROMAN RESHETNIKOV";
    const publisherAddress = process.env.PLATFORM_PUBLISHER_ADDRESS?.trim() ?? "";
    const hostingLocations = process.env.PLATFORM_HOSTING_LOCATIONS?.trim() ?? "";
    const emailProvider = process.env.PLATFORM_EMAIL_PROVIDER?.trim() ?? "";
    const published = process.env.PLATFORM_LEGAL_PUBLISHED === "true";
    return reply.header("Cache-Control", "no-store").send({ publisherName, publisherAddress, hostingLocations, emailProvider,
      supportEmail: "support@flumen.tech", effectiveDate: published ? process.env.PLATFORM_LEGAL_EFFECTIVE_DATE ?? null : null,
      published: published && Boolean(publisherName && publisherAddress && hostingLocations && emailProvider),
    });
  });
  app.get("/api/privacy/measurement", async request => ({ enabled: request.cookies.flumen_measurement_optout !== "1" }));
  app.post<{ Body: { enabled?: boolean } }>("/api/privacy/measurement", async (request, reply) => {
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    if (typeof request.body?.enabled !== "boolean") return reply.code(400).send({ error: "invalid_preference" });
    if (request.body.enabled) reply.clearCookie("flumen_measurement_optout", { path: "/" });
    else {
      reply.setCookie("flumen_measurement_optout", "1", { path: "/", httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax", maxAge: 365 * 86400 });
      reply.clearCookie("flumen_visitor", { path: "/" });
    }
    return { enabled: request.body.enabled };
  });
  app.post("/api/privacy/clear-visitor", async (request, reply) => {
    if (request.headers.origin !== new URL(env.webPublicUrl).origin) return reply.code(403).send({ error: "origin_not_allowed" });
    reply.clearCookie("flumen_visitor", { path: "/", httpOnly: true, secure: env.nodeEnv === "production", sameSite: "lax" });
    return { cleared: true };
  });
}
