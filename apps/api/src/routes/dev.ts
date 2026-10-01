import type { FastifyInstance } from "fastify";
import {
  DEFAULT_LLM_MODEL,
  DRAFT_GAME_TITLE,
  inferEngineFromPrompt,
} from "@flumen/shared";
import { releaseArtifactUrl } from "@flumen/shared";
import {
  createAgentRun,
  createGame,
  findOrCreateUserByTelegram,
  getAgentRunById,
  getGameById,
  listRecentAgentRuns,
} from "@flumen/db";
import type { Db } from "@flumen/db";
import { enqueueAgentRun } from "../queue.js";
import { env } from "../env.js";
import { telegramApi } from "../telegram/client.js";

/** Local testing without Telegram webhook */
export function registerDevRoutes(app: FastifyInstance, db: Db) {
  if (process.env.NODE_ENV === "production") return;

  app.post<{ Body: { prompt: string; telegramId?: string } }>(
    "/dev/agent-run",
    async (request, reply) => {
      const prompt = request.body.prompt?.trim();
      if (!prompt) {
        return reply.code(400).send({ error: "prompt required" });
      }

      const telegramId = request.body.telegramId ?? "dev-local-user";
      const user = await findOrCreateUserByTelegram(db, telegramId, {
        firstName: "Dev",
        username: "dev",
      });

      const engine = inferEngineFromPrompt(prompt);
      const game = await createGame(db, user.id, engine, DRAFT_GAME_TITLE);
      const run = await createAgentRun(db, game.id, user.id, prompt);

      await enqueueAgentRun({
        runId: run.id,
        gameId: game.id,
        userId: user.id,
        prompt,
        isNewGame: true,
        telegramChatId: undefined,
      });

      return {
        gameId: game.id,
        runId: run.id,
        engine,
        status: "queued",
      };
    },
  );

  app.get("/dev/info", async () => ({
    miniAppUrl: env.miniAppUrl,
    apiUrl: `http://${env.host}:${env.port}`,
    e2bConfigured: Boolean(process.env.E2B_API_KEY),
    skipOpenCode: process.env.FLUMEN_SKIP_OPENCODE === "1",
    llmModel: process.env.LLM_DEFAULT_MODEL ?? DEFAULT_LLM_MODEL,
    llmConfigured: Boolean(
      process.env.OPENROUTER_API_KEY?.trim() ||
        process.env.LLM_PROVIDER_API_KEY?.trim(),
    ),
    langsmithTracing: Boolean(process.env.LANGSMITH_API_KEY?.trim()),
    langsmithLiveTracing:
      process.env.LANGSMITH_LIVE_TRACING?.toLowerCase() !== "false" &&
      Boolean(process.env.LANGSMITH_API_KEY?.trim()),
    langsmithProject: process.env.LANGSMITH_PROJECT ?? "flumen-games",
    telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    telegramPolling: process.env.TELEGRAM_POLLING === "1",
  }));

  app.get("/dev/telegram", async (_request, reply) => {
    if (!env.telegramBotToken) {
      return reply.code(400).send({ error: "TELEGRAM_BOT_TOKEN not set" });
    }
    const me = await telegramApi<{ ok: boolean; result: { username: string } }>(
      "getMe",
    );
    const webhook = await telegramApi<{
      ok: boolean;
      result: { url?: string; pending_update_count?: number };
    }>("getWebhookInfo");
    return {
      bot: me.ok ? `@${me.result.username}` : null,
      polling: env.telegramPolling,
      webhookUrl: webhook.result?.url ?? null,
      pendingUpdates: webhook.result?.pending_update_count ?? 0,
      miniAppUrl: env.miniAppUrl,
    };
  });

  app.post("/dev/e2b/kill-all", async (_request, reply) => {
    if (!process.env.E2B_API_KEY) {
      return reply.code(400).send({ error: "E2B_API_KEY not set" });
    }
    const { execFileSync } = await import("node:child_process");
    try {
      execFileSync(
        "npx",
        ["@e2b/cli@latest", "sandbox", "kill", "--all"],
        {
          cwd: process.cwd(),
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(500).send({ error: message });
    }
  });

  app.get("/dev/runs", async () => {
    const rows = await listRecentAgentRuns(db, 15);
    return rows.map((r) => ({
      runId: r.id,
      gameId: r.gameId,
      status: r.status,
      prompt: r.prompt.slice(0, 120),
      error: r.error,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    }));
  });

  app.get<{ Params: { runId: string } }>(
    "/dev/runs/:runId",
    async (request, reply) => {
      const run = await getAgentRunById(db, request.params.runId);
      if (!run) {
        return reply.code(404).send({ error: "not found" });
      }
      const game = run.gameId ? await getGameById(db, run.gameId) : null;
      return {
        runId: run.id,
        gameId: run.gameId,
        status: run.status,
        prompt: run.prompt,
        error: run.error,
        creditsCharged: run.creditsCharged,
        createdAt: run.createdAt,
        finishedAt: run.finishedAt,
        gameTitle: game?.title,
        draftReleaseId: game?.draftReleaseId,
      };
    },
  );

  app.get<{ Params: { gameId: string } }>(
    "/dev/games/:gameId",
    async (request, reply) => {
      const game = await getGameById(db, request.params.gameId);
      if (!game) {
        return reply.code(404).send({ error: "not found" });
      }
      const draftUrl =
        game.draftPreviewUrl ??
        (game.draftReleaseId
          ? releaseArtifactUrl(env.r2PublicBase, game.draftReleaseId)
          : null);
      const liveUrl = game.liveReleaseId
        ? releaseArtifactUrl(env.r2PublicBase, game.liveReleaseId)
        : null;
      return {
        id: game.id,
        title: game.title,
        engine: game.engine,
        draftPlayUrl: draftUrl,
        livePlayUrl: liveUrl,
        miniAppStartApp: game.id,
      };
    },
  );
}
