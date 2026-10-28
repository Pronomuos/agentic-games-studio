import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { env } from "../env.js";
import { resolveGameEdgeAccess, type PublicVersionCheck } from "../game-edge-access.js";

export function registerGameEdgeRoutes(app: FastifyInstance, canReadPublicVersion: PublicVersionCheck) {
  app.post<{ Body: { url?: string; cookie?: string } }>("/api/internal/game-edge/resolve", {
    bodyLimit: 8192, config: { rateLimit: { max: 10000, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const expected = Buffer.from(`Bearer ${env.gameEdgeToken}`), actual = Buffer.from(request.headers.authorization ?? "");
    if (env.gameEdgeToken.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply.code(404).send({ error: "not_found" });
    const { url, cookie = "" } = request.body ?? {};
    if (typeof url !== "string" || url.length > 4096 || typeof cookie !== "string" || cookie.length > 4096) return reply.code(400).send({ error: "invalid_request" });
    let parsed: URL;
    try { parsed = new URL(url); } catch { return reply.code(400).send({ error: "invalid_request" }); }
    const result = await resolveGameEdgeAccess(parsed, cookie, env.gamePreviewDomain, canReadPublicVersion);
    return result ? reply.send(result) : reply.code(404).send({ error: "not_found" });
  });
}
