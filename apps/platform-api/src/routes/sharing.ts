import { eq } from "drizzle-orm";
import { games, type PlatformDb } from "@flumen/platform-db";
import type { FastifyInstance } from "fastify";
import { env } from "../env.js";
import { renderGamePlayer, type SharedGame } from "../services/game-player.js";

export function registerSharingRoutes(app: FastifyInstance, db: PlatformDb) {
  registerGamePlayerRoutes(app, {
    loadGame: (id) => db.query.games.findFirst({ where: eq(games.id, id) }),
    webUrl: env.webPublicUrl,
    playBaseUrl: env.playBaseUrl,
    playerCardsEnabled: env.xPlayerCardsEnabled,
  });
}

export function registerGamePlayerRoutes(app: FastifyInstance, options: {
  loadGame: (id: string) => Promise<SharedGame | undefined>;
  webUrl: string;
  playBaseUrl: string;
  playerCardsEnabled: boolean;
}) {
  for (const route of ["/share/:gameId", "/embed/:gameId"]) {
    app.get<{ Params: { gameId: string } }>(route, async (request, reply) => {
      const game = await options.loadGame(request.params.gameId);
      const result = game && renderGamePlayer(game, { ...options, embedded: route.startsWith("/embed/") });
      // Never cache a share page: making a game private must revoke its player immediately.
      reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff").header("Referrer-Policy", "no-referrer");
      if (!result) return reply.code(404).type("text/plain").send("Game not found");
      return reply.type("text/html; charset=utf-8").header("Content-Security-Policy", result.csp).send(result.html);
    });
  }
}
