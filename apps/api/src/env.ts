import { optionalEnv } from "@flumen/shared";

export const env = {
  nodeEnv: optionalEnv("NODE_ENV", "development"),
  host: optionalEnv("API_HOST", "0.0.0.0"),
  port: Number(optionalEnv("API_PORT", "3000")),
  databaseUrl: optionalEnv(
    "DATABASE_URL",
    "postgresql://flumen:flumen@localhost:5433/flumen_games",
  ),
  redisUrl: optionalEnv("REDIS_URL", "redis://localhost:6379"),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramBotUsername: optionalEnv("TELEGRAM_BOT_USERNAME", "FlumenGamesBot"),
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  miniAppUrl: optionalEnv(
    "MINIAPP_PUBLIC_URL",
    optionalEnv("MINIAPP_URL", "http://localhost:5174"),
  ),
  corsOrigins: optionalEnv(
    "CORS_ALLOWED_ORIGINS",
    optionalEnv("MINIAPP_PUBLIC_URL", "http://localhost:5174"),
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  telegramPolling: optionalEnv("TELEGRAM_POLLING", "0") === "1",
  r2PublicBase: optionalEnv(
    "R2_PUBLIC_BASE_URL",
    "http://localhost:3000/static/releases",
  ),
  releaseStorage: optionalEnv("RELEASE_STORAGE", "local"),
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  r2Bucket: optionalEnv("R2_BUCKET", "flumen-games-releases"),
  creatorR2Bucket: optionalEnv("CREATOR_R2_BUCKET", "flumen-games-creator"),
  creatorUploadBucket: optionalEnv("CREATOR_UPLOAD_BUCKET", "flumen-games-creator-uploads"),
  creatorDeploymentsEnabled: optionalEnv("CREATOR_DEPLOYMENTS_ENABLED", "false") === "true",
  localCreatorUploadsRoot: optionalEnv(
    "LOCAL_CREATOR_UPLOADS_ROOT",
    new URL("../../../data/creator-uploads", import.meta.url).pathname,
  ),
  creatorMaxArchiveBytes: Number(optionalEnv("CREATOR_MAX_ARCHIVE_BYTES", String(1024 ** 3))),
  llmGatewayJwtSecret: optionalEnv(
    "LLM_GATEWAY_JWT_SECRET",
    "dev-secret-change-me",
  ),
  agentCallbackToken: optionalEnv("AGENT_CALLBACK_TOKEN", "dev-agent-callback-token"),
  rateLimitMax: Number(optionalEnv("RATE_LIMIT_MAX", "100")),
  rateLimitWindowMs: Number(optionalEnv("RATE_LIMIT_WINDOW_MS", "60000")),
  sentryDsn: process.env.SENTRY_DSN ?? "",
  repositoryBackend: optionalEnv("REPOSITORY_BACKEND", "archive"),
  langsmithApiKey: process.env.LANGSMITH_API_KEY?.trim() ?? "",
  langsmithProject: optionalEnv("LANGSMITH_PROJECT", "flumen-games"),
};

export function assertTelegramConfigured() {
  if (!env.telegramBotToken) {
    console.warn("TELEGRAM_BOT_TOKEN not set — bot webhook disabled");
  }
}

export function assertProductionConfigured() {
  if (env.nodeEnv !== "production") return;

  const missing: string[] = [];
  if (!env.telegramBotToken) missing.push("TELEGRAM_BOT_TOKEN");
  if (!env.telegramWebhookSecret) missing.push("TELEGRAM_WEBHOOK_SECRET");
  if (
    !env.llmGatewayJwtSecret ||
    env.llmGatewayJwtSecret === "dev-secret-change-me"
  ) {
    missing.push("LLM_GATEWAY_JWT_SECRET (non-default)");
  }
  if (!env.miniAppUrl.startsWith("https://")) {
    missing.push("MINIAPP_PUBLIC_URL (https)");
  }
  if (env.agentCallbackToken === "dev-agent-callback-token") {
    missing.push("AGENT_CALLBACK_TOKEN (non-default)");
  }
  if (env.creatorDeploymentsEnabled && env.releaseStorage === "r2" && (
    !env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey ||
    env.creatorR2Bucket === env.r2Bucket ||
    env.creatorUploadBucket === env.creatorR2Bucket ||
    env.creatorUploadBucket === env.r2Bucket
  )) {
    missing.push("R2 credentials and dedicated CREATOR_R2_BUCKET");
  }
  if (env.creatorDeploymentsEnabled && (!Number.isSafeInteger(env.creatorMaxArchiveBytes) || env.creatorMaxArchiveBytes <= 0)) {
    missing.push("CREATOR_MAX_ARCHIVE_BYTES (positive integer)");
  }
  if (missing.length > 0) {
    throw new Error(`Missing or unsafe production configuration: ${missing.join(", ")}`);
  }
}
