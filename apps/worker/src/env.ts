import {
  DEFAULT_FIREWORKS_BASE_URL,
  DEFAULT_LLM_MODEL,
  optionalEnv,
  resolveOpenCodeModelCost,
} from "@flumen/shared";

export const env = {
  nodeEnv: optionalEnv("NODE_ENV", "development"),
  redisUrl: optionalEnv("REDIS_URL", "redis://localhost:6379"),
  databaseUrl: optionalEnv(
    "DATABASE_URL",
    "postgresql://flumen:flumen@localhost:5432/flumen_games",
  ),
  e2bApiKey: process.env.E2B_API_KEY ?? "",
  e2bTemplateId: optionalEnv("E2B_TEMPLATE_ID", "flumen-game-sandbox"),
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  r2Bucket: optionalEnv("R2_BUCKET", "flumen-games-releases"),
  creatorR2Bucket: optionalEnv("CREATOR_R2_BUCKET", "flumen-games-creator"),
  creatorUploadBucket: optionalEnv("CREATOR_UPLOAD_BUCKET", "flumen-games-creator-uploads"),
  creatorDeploymentsEnabled: optionalEnv("CREATOR_DEPLOYMENTS_ENABLED", "false") === "true",
  releaseStorage: optionalEnv("RELEASE_STORAGE", "local"),
  r2PublicBase: optionalEnv(
    "R2_PUBLIC_BASE_URL",
    "http://localhost:3000/static/releases",
  ),
  creatorPlayBaseUrl: optionalEnv("CREATOR_PLAY_BASE_URL", "http://localhost:3000/static/releases"),
  apiPublicUrl: optionalEnv("API_PUBLIC_URL", "http://localhost:3000"),
  apiInternalUrl: optionalEnv(
    "API_INTERNAL_URL",
    optionalEnv("API_PUBLIC_URL", "http://localhost:3000"),
  ),
  agentCallbackToken: optionalEnv("AGENT_CALLBACK_TOKEN", "dev-agent-callback-token"),
  llmGatewayJwtSecret: optionalEnv(
    "LLM_GATEWAY_JWT_SECRET",
    "dev-secret-change-me",
  ),
  workerConcurrency: Number(optionalEnv("WORKER_CONCURRENCY", "2")),
  sandboxIdleMinutes: Number(optionalEnv("SANDBOX_IDLE_MINUTES", "30")),
  /** E2B VM lifetime (default 45m; hobby plan max ~1h). */
  e2bSandboxTimeoutMs: Number(
    optionalEnv("E2B_SANDBOX_TIMEOUT_MS", String(45 * 60 * 1000)),
  ),
  opencodePort: Number(optionalEnv("OPENCODE_PORT", "4096")),
  /** Max seconds for one blocking OpenCode /message turn (curl --max-time). */
  opencodeMessageMaxSec: Number(
    optionalEnv("OPENCODE_MESSAGE_MAX_SEC", String(42 * 60)),
  ),
  templatesRoot: optionalEnv(
    "TEMPLATES_ROOT",
    new URL("../../../templates", import.meta.url).pathname,
  ),
  localReleasesRoot: optionalEnv(
    "LOCAL_RELEASES_ROOT",
    new URL("../../../data/releases", import.meta.url).pathname,
  ),
  localCreatorUploadsRoot: optionalEnv(
    "LOCAL_CREATOR_UPLOADS_ROOT",
    new URL("../../../data/creator-uploads", import.meta.url).pathname,
  ),
  creatorMaxArchiveBytes: Number(optionalEnv("CREATOR_MAX_ARCHIVE_BYTES", String(1024 ** 3))),
  creatorMaxExtractedBytes: Number(optionalEnv("CREATOR_MAX_EXTRACTED_BYTES", String(2 * 1024 ** 3))),
  creatorMaxFiles: Number(optionalEnv("CREATOR_MAX_FILES", "10000")),
  repositoryBackend: optionalEnv("REPOSITORY_BACKEND", "archive") as
    | "archive"
    | "dual"
    | "forgejo",
  forgejoInternalUrl: optionalEnv("FORGEJO_INTERNAL_URL", "http://localhost:3001"),
  forgejoOwner: optionalEnv("FORGEJO_OWNER", "flumen-games"),
  forgejoWriteToken: process.env.FORGEJO_WRITE_TOKEN ?? "",
  forgejoWriteUser: optionalEnv("FORGEJO_WRITE_USER", "flumen-worker"),
  forgejoReadUser: optionalEnv("FORGEJO_READ_USER", "flumen-chat"),
  repoCacheRoot: optionalEnv("REPO_CACHE_ROOT", "/tmp/flumen-repositories"),
  gitAuthorName: optionalEnv("GIT_AUTHOR_NAME", "Flumen Builder"),
  gitAuthorEmail: optionalEnv("GIT_AUTHOR_EMAIL", "builder@flumen.internal"),
  skipOpenCode: optionalEnv("FLUMEN_SKIP_OPENCODE", "0") === "1",
  llmDefaultModel: optionalEnv("LLM_DEFAULT_MODEL", DEFAULT_LLM_MODEL),
  llmProviderApiKey: process.env.LLM_PROVIDER_API_KEY?.trim() ?? "",
  llmProviderBaseUrl: optionalEnv(
    "LLM_PROVIDER_BASE_URL",
    DEFAULT_FIREWORKS_BASE_URL,
  ),
  llmProviderConfigured: Boolean(process.env.LLM_PROVIDER_API_KEY?.trim()),
  openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() ?? "",
  visualAgentEnabled:
    optionalEnv("VISUAL_AGENT_ENABLED", "false").toLowerCase() === "true" ||
    optionalEnv("VISUAL_AGENT_ENABLED", "0") === "1",
  visualAgentModel: optionalEnv(
    "VISUAL_AGENT_MODEL",
    "openai/gpt-6.1-sol",
  ),
  visualAgentReasoningEffort: optionalEnv(
    "VISUAL_AGENT_REASONING_EFFORT",
    "medium",
  ) as "low" | "medium" | "high",
  usdPerAgentCredit: Number(optionalEnv("USD_PER_AGENT_CREDIT", "0.01")),
  /** E2B `opencode` template layout; legacy Dockerfile used /workspace. */
  sandboxWorkspaceDir: optionalEnv(
    "SANDBOX_WORKSPACE_DIR",
    "/home/user/workspace",
  ),
  sandboxTemplateDir: optionalEnv("SANDBOX_TEMPLATE_DIR", "/home/user/template"),
  langsmithApiKey: process.env.LANGSMITH_API_KEY?.trim() ?? "",
  langsmithProject: optionalEnv(
    "LANGSMITH_BUILDER_PROJECT",
    optionalEnv("LANGSMITH_PROJECT", "flumen-games"),
  ),
  langsmithTracing:
    optionalEnv("TRACE_TO_LANGSMITH", "") === "1" ||
    optionalEnv("TRACE_TO_LANGSMITH", "").toLowerCase() === "true" ||
    Boolean(process.env.LANGSMITH_API_KEY?.trim()),
};

export function assertWorkerProductionConfigured() {
  if (env.nodeEnv !== "production") return;
  const missing: string[] = [];
  if (!env.e2bApiKey) missing.push("E2B_API_KEY");
  if (
    !env.llmGatewayJwtSecret ||
    env.llmGatewayJwtSecret === "dev-secret-change-me"
  ) {
    missing.push("LLM_GATEWAY_JWT_SECRET (non-default)");
  }
  if (!env.llmProviderApiKey) {
    missing.push("LLM_PROVIDER_API_KEY");
  }
  if (!env.llmProviderBaseUrl.includes("fireworks.ai")) {
    missing.push("LLM_PROVIDER_BASE_URL (Fireworks)");
  }
  if (
    env.llmProviderBaseUrl.includes("fireworks.ai") &&
    !resolveOpenCodeModelCost(env.llmDefaultModel, env.llmProviderBaseUrl)
  ) {
    missing.push(`OpenCode pricing for Fireworks model ${env.llmDefaultModel}`);
  }
  if (env.visualAgentEnabled && !env.openRouterApiKey) {
    missing.push("OPENROUTER_API_KEY for the visual agent");
  }
  if (
    !["low", "medium", "high"].includes(env.visualAgentReasoningEffort)
  ) {
    missing.push("VISUAL_AGENT_REASONING_EFFORT (low, medium or high)");
  }
  if (!["archive", "dual", "forgejo"].includes(env.repositoryBackend)) {
    missing.push("REPOSITORY_BACKEND (archive, dual or forgejo)");
  }
  if (env.repositoryBackend !== "archive" && !env.forgejoWriteToken) {
    missing.push("FORGEJO_WRITE_TOKEN");
  }
  if (env.agentCallbackToken === "dev-agent-callback-token") {
    missing.push("AGENT_CALLBACK_TOKEN (non-default)");
  }
  if (!["r2", "local"].includes(env.releaseStorage)) {
    missing.push("RELEASE_STORAGE (r2 or local)");
  }
  const r2Values = [
    env.r2AccountId,
    env.r2AccessKeyId,
    env.r2SecretAccessKey,
  ];
  const configuredR2Values = r2Values.filter(Boolean).length;
  if (configuredR2Values > 0 && configuredR2Values < r2Values.length) {
    missing.push("complete R2 credentials");
  }
  if (env.releaseStorage === "r2" && configuredR2Values !== r2Values.length) {
    missing.push("R2 credentials for RELEASE_STORAGE=r2");
  }
  if (env.creatorDeploymentsEnabled && env.releaseStorage === "r2" && (
    env.creatorR2Bucket === env.r2Bucket ||
    env.creatorUploadBucket === env.creatorR2Bucket ||
    env.creatorUploadBucket === env.r2Bucket
  )) {
    missing.push("CREATOR_R2_BUCKET and CREATOR_UPLOAD_BUCKET (dedicated buckets)");
  }
  if (env.creatorDeploymentsEnabled && !env.creatorPlayBaseUrl.startsWith("https://")) {
    missing.push("CREATOR_PLAY_BASE_URL (isolated HTTPS origin)");
  } else {
    try {
      const creatorOrigin = new URL(env.creatorPlayBaseUrl).origin;
      if ([new URL(env.apiPublicUrl).origin, new URL(env.r2PublicBase).origin].includes(creatorOrigin)) {
        missing.push("CREATOR_PLAY_BASE_URL (must differ from API and Builder release origins)");
      }
    } catch { missing.push("CREATOR_PLAY_BASE_URL (valid URL)"); }
  }
  if (env.creatorDeploymentsEnabled && ![env.creatorMaxArchiveBytes, env.creatorMaxExtractedBytes, env.creatorMaxFiles]
    .every((value) => Number.isSafeInteger(value) && value > 0)) {
    missing.push("CREATOR_MAX_* (positive integers)");
  }
  if (missing.length > 0) {
    throw new Error(`Missing or unsafe worker production configuration: ${missing.join(", ")}`);
  }
}
