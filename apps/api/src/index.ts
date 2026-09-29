import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { createDb } from "@flumen/db";
import {
  assertProductionConfigured,
  assertTelegramConfigured,
  env,
} from "./env.js";
import { registerGameRoutes } from "./routes/games.js";
import { registerTelegramRoutes } from "./routes/telegram.js";
import { registerAgentRoutes } from "./routes/agents.js";
import { registerDevRoutes } from "./routes/dev.js";
import { registerPaymentRoutes } from "./routes/payments.js";
import { registerHardeningRoutes } from "./hardening.js";
import { registerStaticReleases } from "./static-releases.js";
import { startTelegramPolling } from "./telegram/polling.js";
import { startPaymentReconciler } from "./payments/reconciler.js";

async function main() {
  assertProductionConfigured();
  assertTelegramConfigured();

  const app = Fastify({
    logger: {
      level: env.sentryDsn ? "info" : "info",
      serializers: {
        req(request) {
          return { method: request.method, url: request.url };
        },
      },
    },
  });

  await app.register(cors, {
    origin: env.nodeEnv === "production" ? env.corsOrigins : true,
  });
  await app.register(rateLimit, {
    max: env.rateLimitMax,
    timeWindow: env.rateLimitWindowMs,
  });

  const db = createDb(env.databaseUrl);

  await registerStaticReleases(app);
  registerGameRoutes(app, db);
  registerTelegramRoutes(app, db);
  registerAgentRoutes(app, db);
  registerDevRoutes(app, db);
  registerPaymentRoutes(app, db);
  registerHardeningRoutes(app);

  await app.listen({ host: env.host, port: env.port });
  app.log.info(`API listening on ${env.host}:${env.port}`);

  if (env.telegramPolling && env.telegramBotToken) {
    startTelegramPolling(db);
  } else if (env.telegramBotToken && !env.telegramPolling) {
    app.log.info(
      "Telegram: set TELEGRAM_POLLING=1 for local dev, or run pnpm telegram:webhook",
    );
  }
  startPaymentReconciler(db, console);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
