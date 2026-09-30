import { fileURLToPath } from "node:url";
import {
  optionalEnv,
  resolveLlmProviderApiKey,
  resolveLlmProviderBaseUrl,
  resolveOpenCodeModelCost,
} from "@flumen/shared";

const nodeEnv = optionalEnv("NODE_ENV", "development");
const sharedProviderApiKey = resolveLlmProviderApiKey();
const sharedProviderBaseUrl = resolveLlmProviderBaseUrl();
const chatProviderApiKey = process.env.CHAT_AGENT_PROVIDER_API_KEY?.trim() ?? "";
const chatProviderBaseUrl = process.env.CHAT_AGENT_PROVIDER_BASE_URL?.trim() ?? "";
const hasDedicatedChatProvider = Boolean(
  chatProviderApiKey && chatProviderBaseUrl,
);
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
  telegramBotUsername: optionalEnv("TELEGRAM_BOT_USERNAME", "FlumenGamesBot"),
  miniAppUrl: optionalEnv(
    "MINIAPP_PUBLIC_URL",
    optionalEnv("MINIAPP_URL", "http://localhost:5174"),
  ),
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
  llmDefaultModel: optionalEnv("CHAT_AGENT_MODEL", "glm-5p3-flash"),
  llmProviderApiKey: hasDedicatedChatProvider
    ? chatProviderApiKey
    : sharedProviderApiKey,
  llmProviderBaseUrl: hasDedicatedChatProvider
    ? chatProviderBaseUrl
    : sharedProviderBaseUrl,
  langsmithApiKey: process.env.LANGSMITH_API_KEY?.trim() ?? "",
  langsmithProject: optionalEnv(
    "LANGSMITH_CHAT_PROJECT",
    optionalEnv("LANGSMITH_PROJECT", "flumen-games"),
  ),
  langsmithTracing:
    optionalEnv("TRACE_TO_LANGSMITH", "").toLowerCase() === "true" ||
    optionalEnv("TRACE_TO_LANGSMITH", "") === "1" ||
    Boolean(process.env.LANGSMITH_API_KEY?.trim()),
  usdPerAgentCredit: Number(optionalEnv("USD_PER_AGENT_CREDIT", "0.01")),
  repositoryBackend: optionalEnv("REPOSITORY_BACKEND", "archive"),
  forgejoInternalUrl: optionalEnv("FORGEJO_INTERNAL_URL", "http://localhost:3001"),
  forgejoOwner: optionalEnv("FORGEJO_OWNER", "flumen-games"),
  forgejoReadToken: process.env.FORGEJO_READ_TOKEN ?? "",
  forgejoReadUser: optionalEnv("FORGEJO_READ_USER", "flumen-chat"),
  gitAuthorName: optionalEnv("GIT_AUTHOR_NAME", "Flumen Builder"),
  gitAuthorEmail: optionalEnv("GIT_AUTHOR_EMAIL", "builder@flumen.internal"),
};

export function assertChatAgentConfigured() {
  if (env.nodeEnv !== "production") return;
  const missing: string[] = [];
  if (Boolean(chatProviderApiKey) !== Boolean(chatProviderBaseUrl)) {
    missing.push(
      "both CHAT_AGENT_PROVIDER_API_KEY and CHAT_AGENT_PROVIDER_BASE_URL",
    );
  }
  if (!env.telegramBotToken) missing.push("TELEGRAM_BOT_TOKEN");
  if (!env.llmProviderApiKey) {
    missing.push(
      "CHAT_AGENT_PROVIDER_API_KEY, LLM_PROVIDER_API_KEY or OPENROUTER_API_KEY",
    );
  }
  if (
    env.llmProviderBaseUrl.includes("fireworks.ai") &&
    !resolveOpenCodeModelCost(env.llmDefaultModel, env.llmProviderBaseUrl)
  ) {
    missing.push(`OpenCode pricing for Fireworks model ${env.llmDefaultModel}`);
  }
  if (!env.toolToken || env.toolToken === "dev-chat-tool-token") {
    missing.push("CHAT_TOOL_TOKEN (non-default)");
  }
  if (!["archive", "dual", "forgejo"].includes(env.repositoryBackend)) {
    missing.push("REPOSITORY_BACKEND (archive, dual or forgejo)");
  }
  if (env.repositoryBackend !== "archive" && !env.forgejoReadToken) {
    missing.push("FORGEJO_READ_TOKEN");
  }
  if (missing.length) throw new Error(`Missing Chat Agent configuration: ${missing.join(", ")}`);
}
