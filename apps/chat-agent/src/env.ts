import { fileURLToPath } from "node:url";
import {
  DEFAULT_LLM_MODEL,
  optionalEnv,
  resolveLlmProviderApiKey,
  resolveLlmProviderBaseUrl,
} from "@flumen/shared";

const nodeEnv = optionalEnv("NODE_ENV", "development");
const dataRoot = optionalEnv(
  "CHAT_AGENT_DATA_ROOT",
  nodeEnv === "production"
    ? "/data/chat-agent"
    : fileURLToPath(new URL("../../../data/chat-agent", import.meta.url)),
);

export const env = {
  nodeEnv,
  databaseUrl: optionalEnv(
    "DATABASE_URL",
    "postgresql://flumen:flumen@localhost:5433/flumen_games",
  ),
  redisUrl: optionalEnv("REDIS_URL", "redis://localhost:6379"),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  opencodeCommand: optionalEnv("OPENCODE_COMMAND", "opencode"),
  opencodePort: Number(optionalEnv("CHAT_OPENCODE_PORT", "4097")),
  workspaceDir: optionalEnv("CHAT_AGENT_WORKSPACE", `${dataRoot}/workspace`),
  opencodeDataDir: optionalEnv("CHAT_OPENCODE_DATA_DIR", `${dataRoot}/data`),
  opencodeConfigDir: optionalEnv("CHAT_OPENCODE_CONFIG_DIR", `${dataRoot}/config`),
  opencodeStateDir: optionalEnv("CHAT_OPENCODE_STATE_DIR", `${dataRoot}/state`),
  opencodeCacheDir: optionalEnv("CHAT_OPENCODE_CACHE_DIR", `${dataRoot}/cache`),
  toolServerPort: Number(optionalEnv("CHAT_TOOL_PORT", "4010")),
  toolToken: optionalEnv("CHAT_TOOL_TOKEN", "dev-chat-tool-token"),
  workerConcurrency: Number(optionalEnv("CHAT_WORKER_CONCURRENCY", "4")),
  leaseMs: Number(optionalEnv("CHAT_AGENT_LEASE_MS", String(15 * 60_000))),
  llmDefaultModel: optionalEnv("LLM_DEFAULT_MODEL", DEFAULT_LLM_MODEL),
  llmProviderApiKey: resolveLlmProviderApiKey(),
  llmProviderBaseUrl: resolveLlmProviderBaseUrl(),
  usdPerAgentCredit: Number(optionalEnv("USD_PER_AGENT_CREDIT", "0.01")),
};

export function assertChatAgentConfigured() {
  if (env.nodeEnv !== "production") return;
  const missing: string[] = [];
  if (!env.telegramBotToken) missing.push("TELEGRAM_BOT_TOKEN");
  if (!env.llmProviderApiKey) missing.push("OPENROUTER_API_KEY or LLM_PROVIDER_API_KEY");
  if (!env.toolToken || env.toolToken === "dev-chat-tool-token") {
    missing.push("CHAT_TOOL_TOKEN (non-default)");
  }
  if (missing.length) throw new Error(`Missing Chat Agent configuration: ${missing.join(", ")}`);
}
