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
  paymentsEnabled: optionalEnv("PAYMENTS_ENABLED", "0") === "1",
  paymentsAdminSecret: process.env.PAYMENTS_ADMIN_SECRET?.trim() ?? "",
  paymentsTermsUrl: process.env.PAYMENTS_TERMS_URL?.trim() ?? "",
  paymentsTermsVersion: optionalEnv("PAYMENTS_TERMS_VERSION", "v1"),
  paymentsSupportUrl: process.env.PAYMENTS_SUPPORT_URL?.trim() ?? "",
  paymentOrderTtlMinutes: Number(optionalEnv("PAYMENT_ORDER_TTL_MINUTES", "30")),
  paymentReconcileIntervalSeconds: Number(
    optionalEnv("PAYMENT_RECONCILE_INTERVAL_SECONDS", "600"),
  ),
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
  if (env.paymentsEnabled) {
    if (!env.paymentsTermsUrl.startsWith("https://")) {
      missing.push("PAYMENTS_TERMS_URL (https)");
    }
    if (!env.paymentsSupportUrl.startsWith("https://")) {
      missing.push("PAYMENTS_SUPPORT_URL (https)");
    }
    if (!env.paymentsTermsVersion) missing.push("PAYMENTS_TERMS_VERSION");
    if (
      env.paymentsTermsVersion.length > 20 ||
      !/^[A-Za-z0-9_.-]+$/.test(env.paymentsTermsVersion)
    ) {
      missing.push("PAYMENTS_TERMS_VERSION (safe, at most 20 characters)");
    }
    if (!env.paymentsAdminSecret || env.paymentsAdminSecret.length < 24) {
      missing.push("PAYMENTS_ADMIN_SECRET (at least 24 characters)");
    }
    if (
      !Number.isFinite(env.paymentOrderTtlMinutes) ||
      env.paymentOrderTtlMinutes < 5 ||
      env.paymentOrderTtlMinutes > 1_440
    ) {
      missing.push("PAYMENT_ORDER_TTL_MINUTES (5-1440)");
    }
    if (
      !Number.isFinite(env.paymentReconcileIntervalSeconds) ||
      env.paymentReconcileIntervalSeconds < 30 ||
      env.paymentReconcileIntervalSeconds > 86_400
    ) {
      missing.push("PAYMENT_RECONCILE_INTERVAL_SECONDS (30-86400)");
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing or unsafe production configuration: ${missing.join(", ")}`);
  }
}
