function optional(name: string, fallback: string) { return process.env[name] ?? fallback; }
function required(name: string) { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; }

export const env = {
  databaseUrl: required("PLATFORM_DATABASE_URL"),
  redisUrl: optional("REDIS_URL", "redis://localhost:6379"),
  releaseStorage: optional("PLATFORM_RELEASE_STORAGE", "local"),
  localUploadsRoot: optional("PLATFORM_LOCAL_UPLOADS_ROOT", new URL("../../../data/platform-uploads", import.meta.url).pathname),
  localReleasesRoot: optional("PLATFORM_LOCAL_RELEASES_ROOT", new URL("../../../data/platform-releases", import.meta.url).pathname),
  playBaseUrl: optional("PLATFORM_PLAY_BASE_URL", "http://localhost:3200/platform-assets"),
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  uploadBucket: optional("PLATFORM_UPLOAD_BUCKET", "flumen-platform-uploads"),
  releaseBucket: optional("PLATFORM_RELEASE_BUCKET", "flumen-platform-releases"),
  maxArchiveBytes: Number(optional("PLATFORM_MAX_ARCHIVE_BYTES", String(1024 ** 3))),
  maxExtractedBytes: Number(optional("PLATFORM_MAX_EXTRACTED_BYTES", String(2 * 1024 ** 3))),
  maxFiles: Number(optional("PLATFORM_MAX_FILES", "10000")),
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(optional("SMTP_PORT", "587")),
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPassword: process.env.SMTP_PASSWORD ?? "",
  smtpFrom: optional("SMTP_FROM", "Flumen <noreply@flumen.games>"),
  e2bApiKey: process.env.E2B_API_KEY ?? "",
  e2bCreatorBuildTemplateId: process.env.E2B_CREATOR_BUILD_TEMPLATE_ID ?? "",
  e2bSandboxTimeoutMs: Number(optional("E2B_SANDBOX_TIMEOUT_MS", String(30 * 60_000))),
  nodeEnv: optional("NODE_ENV", "development"),
};

export function assertPlatformWorkerConfigured() {
  if (env.nodeEnv !== "production") return;
  if (env.releaseStorage !== "r2") {
    throw new Error("Production requires PLATFORM_RELEASE_STORAGE=r2 (game artifacts are not stored on Docker volumes)");
  }
  if (!env.r2AccountId || !env.r2AccessKeyId || !env.r2SecretAccessKey) {
    throw new Error("R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are required in production");
  }
  if (!env.uploadBucket || !env.releaseBucket) {
    throw new Error("PLATFORM_UPLOAD_BUCKET and PLATFORM_RELEASE_BUCKET are required in production");
  }
}
