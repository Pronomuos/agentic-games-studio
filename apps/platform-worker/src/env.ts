import { assertObjectStorageConfigured } from "@flumen/platform-publish";
import { DEFAULT_GAME_ARCHIVE_BYTES, DEFAULT_GAME_EXTRACTED_BYTES, DEFAULT_GAME_FILE_COUNT } from "@flumen/shared";

function optional(name: string, fallback: string) { return process.env[name] ?? fallback; }
function required(name: string) { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; }

export const env = {
  runtimeEnabled: process.env.PLATFORM_RUNTIME_ENABLED === "true",
  runtimePublicUrl: optional("PLATFORM_RUNTIME_PUBLIC_URL", "http://localhost:3300"),
  runtimeNodeToken: process.env.PLATFORM_RUNTIME_NODE_TOKEN ?? "",
  runtimeSecretsKey: process.env.PLATFORM_RUNTIME_SECRETS_KEY ?? "",
  runtimeNodeCapacity: Number(optional("PLATFORM_RUNTIME_NODE_CAPACITY", "6")),
  databaseUrl: required("PLATFORM_DATABASE_URL"),
  redisUrl: optional("REDIS_URL", "redis://localhost:6379"),
  releaseStorage: optional("PLATFORM_RELEASE_STORAGE", "local"),
  localUploadsRoot: optional("PLATFORM_LOCAL_UPLOADS_ROOT", new URL("../../../data/platform-uploads", import.meta.url).pathname),
  localReleasesRoot: optional("PLATFORM_LOCAL_RELEASES_ROOT", new URL("../../../data/platform-releases", import.meta.url).pathname),
  playBaseUrl: optional("PLATFORM_PLAY_BASE_URL", "http://localhost:3200/platform-assets"),
  gamePreviewDomain: optional("PLATFORM_GAME_PREVIEW_DOMAIN", ""),
  legacyR2ReleaseBucket: optional("PLATFORM_LEGACY_R2_RELEASE_BUCKET", ""),
  legacyR2UploadBucket: optional("PLATFORM_LEGACY_R2_UPLOAD_BUCKET", ""),
  gcsAccessKeyId: process.env.GCS_ACCESS_KEY_ID ?? "",
  gcsSecretAccessKey: process.env.GCS_SECRET_ACCESS_KEY ?? "",
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  uploadBucket: optional("PLATFORM_UPLOAD_BUCKET", "flumen-platform-uploads"),
  releaseBucket: optional("PLATFORM_RELEASE_BUCKET", "flumen-platform-releases"),
  archiveDownloadIdleMs: Number(optional("PLATFORM_ARCHIVE_DOWNLOAD_IDLE_MS", "30000")),
  archiveDownloadTimeoutMs: Number(optional("PLATFORM_ARCHIVE_DOWNLOAD_TIMEOUT_MS", "600000")),
  maxArchiveBytes: Number(optional("PLATFORM_MAX_ARCHIVE_BYTES", String(DEFAULT_GAME_ARCHIVE_BYTES))),
  maxExtractedBytes: Number(optional("PLATFORM_MAX_EXTRACTED_BYTES", String(DEFAULT_GAME_EXTRACTED_BYTES))),
  maxFiles: Number(optional("PLATFORM_MAX_FILES", String(DEFAULT_GAME_FILE_COUNT))),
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
  for (const limit of [env.maxArchiveBytes, env.maxExtractedBytes, env.maxFiles, env.archiveDownloadIdleMs, env.archiveDownloadTimeoutMs]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid platform upload limits");
  }
  if (env.runtimeEnabled) {
    if (env.runtimeNodeToken.length < 32 || !/^[a-f0-9]{64}$/i.test(env.runtimeSecretsKey)) throw new Error("Runtime requires a node token and a separate 32-byte hex secrets key");
    if (!Number.isSafeInteger(env.runtimeNodeCapacity) || env.runtimeNodeCapacity < 2 || env.runtimeNodeCapacity > 6) throw new Error("Invalid runtime capacity");
    if (env.nodeEnv === "production" && !env.runtimePublicUrl.startsWith("https://")) throw new Error("Runtime origin must use HTTPS");
  }
  if (env.nodeEnv !== "production") return;
  if ((process.env.PLATFORM_AUTH_SECRET ?? "").length < 32) throw new Error("Production privacy cleanup requires PLATFORM_AUTH_SECRET for email deletion matching");
  if (!env.e2bApiKey || !env.e2bCreatorBuildTemplateId) throw new Error("Production source builds require E2B; local builds are forbidden");
  assertObjectStorageConfigured(env);
  if (!env.uploadBucket || !env.releaseBucket) {
    throw new Error("PLATFORM_UPLOAD_BUCKET and PLATFORM_RELEASE_BUCKET are required in production");
  }
}
