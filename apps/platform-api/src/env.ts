import { validateGcpCdnConfig } from "./gcp-cdn.js";
import { assertObjectStorageConfigured } from "@flumen/platform-publish";
import { isValidPreviewDomain } from "@flumen/platform-publish";
import { DEFAULT_GAME_ARCHIVE_BYTES, DEFAULT_GAME_EXTRACTED_BYTES, DEFAULT_GAME_FILE_COUNT } from "@flumen/shared";
import { assertLegalConfiguration } from "./legal-configuration.js";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function optional(name: string, fallback: string) {
  return process.env[name] ?? fallback;
}

export const env = {
  trustedProxyCidrs: optional("PLATFORM_TRUSTED_PROXY_CIDRS", "").split(",").map(value => value.trim()).filter(Boolean),
  runtimeEnabled: process.env.PLATFORM_RUNTIME_ENABLED === "true",
  runtimePublicUrl: optional("PLATFORM_RUNTIME_PUBLIC_URL", "http://localhost:3300"),
  runtimeNodeToken: process.env.PLATFORM_RUNTIME_NODE_TOKEN ?? "",
  runtimeSecretsKey: process.env.PLATFORM_RUNTIME_SECRETS_KEY ?? "",
  runtimeNodeCapacity: Number(optional("PLATFORM_RUNTIME_NODE_CAPACITY", "6")),
  nodeEnv: optional("NODE_ENV", "development"),
  host: optional("PLATFORM_API_HOST", "0.0.0.0"),
  port: Number(optional("PLATFORM_API_PORT", "3200")),
  databaseUrl: required("PLATFORM_DATABASE_URL"),
  redisUrl: optional("REDIS_URL", "redis://localhost:6379"),
  webPublicUrl: optional("PLATFORM_WEB_PUBLIC_URL", "http://localhost:5180"),
  apiPublicUrl: optional("PLATFORM_API_PUBLIC_URL", "http://localhost:3200"),
  gamesUploadResourceUrl: optional(
    "FLUMEN_GAMES_UPLOAD_RESOURCE_URL",
    `${optional("PLATFORM_API_PUBLIC_URL", "http://localhost:3200").replace(/\/$/, "")}/api/games-upload`,
  ),
  gcpCdnHosts: optional("PLATFORM_GCP_CDN_HOSTS", "").split(",").map(host => host.trim().toLowerCase()).filter(Boolean),
  gcpCdnKeyName: optional("PLATFORM_GCP_CDN_KEY_NAME", ""),
  gcpCdnKey: optional("PLATFORM_GCP_CDN_KEY", ""),
  gameEdgeToken: process.env.PLATFORM_GAME_EDGE_TOKEN ?? "",
  gamePreviewDomain: optional("PLATFORM_GAME_PREVIEW_DOMAIN", "").toLowerCase(),
  playBaseUrl: optional("PLATFORM_PLAY_BASE_URL", "http://localhost:3200/platform-assets"),
  xPlayerCardsEnabled: optional("PLATFORM_X_PLAYER_CARDS_ENABLED", "true") === "true",
  authSecret: optional("PLATFORM_AUTH_SECRET", "development-only-platform-secret-change-me"),
  visitorSecret: optional("PLATFORM_VISITOR_SECRET", "development-only-visitor-secret-change-me"),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  releaseStorage: optional("PLATFORM_RELEASE_STORAGE", "local"),
  localUploadsRoot: optional("PLATFORM_LOCAL_UPLOADS_ROOT", new URL("../../../data/platform-uploads", import.meta.url).pathname),
  localReleasesRoot: optional("PLATFORM_LOCAL_RELEASES_ROOT", new URL("../../../data/platform-releases", import.meta.url).pathname),
  assetCacheBytes: Number(optional("PLATFORM_ASSET_CACHE_BYTES", "134217728")),
  legacyR2UploadBucket: optional("PLATFORM_LEGACY_R2_UPLOAD_BUCKET", ""),
  gcsAccessKeyId: process.env.GCS_ACCESS_KEY_ID ?? "",
  gcsSecretAccessKey: process.env.GCS_SECRET_ACCESS_KEY ?? "",
  r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  uploadBucket: optional("PLATFORM_UPLOAD_BUCKET", "flumen-platform-uploads"),
  releaseBucket: optional("PLATFORM_RELEASE_BUCKET", "flumen-platform-releases"),
  archiveLimit: Number(optional("PLATFORM_MAX_ARCHIVE_BYTES", String(DEFAULT_GAME_ARCHIVE_BYTES))),
  maxExtractedBytes: Number(optional("PLATFORM_MAX_EXTRACTED_BYTES", String(DEFAULT_GAME_EXTRACTED_BYTES))),
  maxFiles: Number(optional("PLATFORM_MAX_FILES", String(DEFAULT_GAME_FILE_COUNT))),
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(optional("SMTP_PORT", "465")),
  smtpUser: process.env.SMTP_USER ?? process.env.EMAIL_INFO ?? "",
  smtpPassword: process.env.SMTP_PASSWORD ?? process.env.EMAIL_INFO_PASSWORD ?? "",
  smtpFrom: optional("SMTP_FROM", process.env.EMAIL_INFO ?? "Flumen <noreply@flumen.games>"),
  cliOAuthClientId: optional("FLUMEN_CLI_CLIENT_ID", "flumen-cli"),
};

export function assertPlatformConfigured() {
  validateGcpCdnConfig(env, env.gamePreviewDomain);
  if (env.gameEdgeToken && env.gameEdgeToken.length < 32) throw new Error("Invalid PLATFORM_GAME_EDGE_TOKEN");
  if (!Number.isSafeInteger(env.assetCacheBytes) || env.assetCacheBytes < 0 || env.assetCacheBytes > 1073741824) throw new Error("Invalid PLATFORM_ASSET_CACHE_BYTES");
  if (env.gamePreviewDomain && !isValidPreviewDomain(env.gamePreviewDomain)) throw new Error("Invalid PLATFORM_GAME_PREVIEW_DOMAIN");
  assertLegalConfiguration(process.env);
  for (const limit of [env.archiveLimit, env.maxExtractedBytes, env.maxFiles]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid platform upload limits");
  }
  if (!Number.isSafeInteger(env.port) || env.port <= 0) throw new Error("Invalid PLATFORM_API_PORT");
  if (env.runtimeEnabled) {
    if (env.runtimeNodeToken.length < 32 || !/^[a-f0-9]{64}$/i.test(env.runtimeSecretsKey)) throw new Error("Runtime requires a node token and a separate 32-byte hex secrets key");
    if (!Number.isSafeInteger(env.runtimeNodeCapacity) || env.runtimeNodeCapacity < 2 || env.runtimeNodeCapacity > 6) throw new Error("Invalid runtime capacity");
    if (env.nodeEnv === "production" && !env.runtimePublicUrl.startsWith("https://")) throw new Error("Runtime origin must use HTTPS");
  }
  if (env.nodeEnv !== "production") return;
  const unsafe = [env.authSecret, env.visitorSecret].some((value) => value.startsWith("development-") || value.length < 32);
  if (unsafe) throw new Error("Production platform secrets must be at least 32 characters");
  assertObjectStorageConfigured(env);
  if (!env.uploadBucket || !env.releaseBucket) {
    throw new Error("PLATFORM_UPLOAD_BUCKET and PLATFORM_RELEASE_BUCKET are required in production");
  }
  const resource = env.gamesUploadResourceUrl.replace(/\/$/, "");
  if (!resource.startsWith("https://")) {
    throw new Error("FLUMEN_GAMES_UPLOAD_RESOURCE_URL must be an https URL in production");
  }
  if (resource !== "https://games.flumen.tech/api/games-upload") {
    throw new Error("FLUMEN_GAMES_UPLOAD_RESOURCE_URL must be https://games.flumen.tech/api/games-upload in production");
  }
  if (env.cliOAuthClientId !== "flumen-cli") {
    throw new Error("FLUMEN_CLI_CLIENT_ID must be flumen-cli in production");
  }
}
